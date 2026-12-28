//! The overlay window: borderless, always on top, never takes focus. Taking focus away from a
//! game in borderless windowed mode makes it drop to its background frame rate, so neither a
//! click on the overlay nor showing it may activate it.
//!
//! During a match the overlay is only visible while Deadlock is the window in front: tabbing
//! out hides it, tabbing back shows it again. Which window is in front comes from Windows
//! (title and class of the foreground window); Deadlock Stats does not touch the game process.
//!
//! The browser arguments in `tauri.conf.json` keep the WebView from handing its picture to the
//! graphics card on its own (`--disable-direct-composition`). On some PCs the game's picture still
//! freezes for 100 to 200 ms while a window is above it: Windows switches how it shows the game
//! (multiplane overlay, MPO). Only turning MPO off in Windows ended that in tests.
//!
//! With the setting on, the overlay also opens by itself once a match has loaded (never while the
//! game still connects) and goes away when it ends, unless the player had opened it by hand: then it stays.
//!
//! A hotkey (`hotkeys`) folds the overlay in and out; the page does that. Another one closes it and
//! opens it again.
//!
//! The overlay first opens at the top left, below the game's top bar, and from then on where
//! the player left it.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

use crate::launchoptions::DEADLOCK_APP_ID;
use crate::log::hitches::{HitchTally, PerfNote, View};
use foreground::Front;

const LABEL: &str = "overlay";
const WIDTH: f64 = 440.0;
/// How often the foreground window is checked during a match.
const FOLLOW_EVERY: Duration = Duration::from_millis(300);
/// Gap to the left screen edge, and how far down the screen the overlay starts, so it sits
/// below the top bar (which grows when Tab shows the scoreboard).
const EDGE_GAP: f64 = 16.0;
const TOP_SHARE: f64 = 0.2;

/// Whether Deadlock is set to exclusive full screen. Windows then shows nothing but the game, and
/// only a hook inside the game could draw over it, which Deadlock Stats never does.
pub fn game_fullscreen(game: &Path) -> bool {
    cfg!(windows) && video_settings(crate::steam::steam_root().as_deref(), game).is_some_and(|text| is_fullscreen(&text))
}

/// Deadlock's display settings. It keeps them per Steam account; up to spring 2026 they were in the
/// game folder, where the old file stays behind. The one written last is the one that counts.
fn video_settings(steam_root: Option<&Path>, game: &Path) -> Option<String> {
    let accounts = steam_root.and_then(|root| std::fs::read_dir(root.join("userdata")).ok());
    let per_account = accounts.into_iter().flatten().flatten().map(|account| account.path().join(DEADLOCK_APP_ID).join("local"));
    per_account
        .chain([crate::steam::citadel_dir(game)])
        .map(|dir| dir.join("cfg").join("video.txt"))
        .filter_map(|file| Some((file.metadata().ok()?.modified().ok()?, file)))
        .max()
        .and_then(|(_, file)| std::fs::read_to_string(file).ok())
}

fn is_fullscreen(video: &str) -> bool {
    video.lines().any(|line| {
        let mut words = line.split_whitespace().map(|word| word.trim_matches('"'));
        words.next() == Some("setting.fullscreen") && words.next() == Some("1")
    })
}

/// Top left of the primary screen, below the top bar, in logical pixels.
fn default_position(app: &AppHandle) -> Option<(f64, f64)> {
    let monitor = app.primary_monitor().ok().flatten()?;
    let scale = monitor.scale_factor();
    let (x, y) = (f64::from(monitor.position().x) / scale, f64::from(monitor.position().y) / scale);
    let h = f64::from(monitor.size().height) / scale;
    Some((x + EDGE_GAP, y + (h * TOP_SHARE).round()))
}

/// A saved position is used only while its top left corner is on a screen.
fn on_a_screen(app: &AppHandle, (x, y): (f64, f64)) -> bool {
    app.available_monitors().unwrap_or_default().iter().any(|m| {
        let scale = m.scale_factor();
        let (mx, my) = (f64::from(m.position().x) / scale, f64::from(m.position().y) / scale);
        let (mw, mh) = (f64::from(m.size().width) / scale, f64::from(m.size().height) / scale);
        x >= mx && y >= my && x < mx + mw - 40.0 && y < my + mh - 40.0
    })
}

fn set_visible(app: &AppHandle, visible: bool, overlay: &AutoOverlay) -> Result<(), String> {
    match app.get_webview_window(LABEL) {
        Some(window) if visible => window.show().map_err(|e| e.to_string()),
        Some(window) => window.hide().map_err(|e| e.to_string()),
        None if visible => overlay.create(app),
        None => Ok(()),
    }
}

/// Opens, follows and hides the overlay.
#[derive(Default)]
pub struct AutoOverlay {
    enabled: AtomicBool,
    in_match: AtomicBool,
    loaded: AtomicBool,
    /// Wanted because the match started (setting on).
    by_match: AtomicBool,
    /// Wanted because the player opened it; stays after the match.
    by_hand: AtomicBool,
    /// Whether the player closed it in this match.
    closed: Mutex<ClosedInMatch>,
    /// The window exists as far as we know; if it is gone, the player closed it.
    open: AtomicBool,
    /// What we last set. Kept here so the follow loop never has to ask the main thread.
    shown: AtomicBool,
    /// Held while the window is created, shown or hidden. The match start and the follow loop
    /// both do that; at the same time, both saw no window and each created one.
    gate: Mutex<()>,
    /// Settings folder, for the position the player left the overlay at.
    config_dir: PathBuf,
    position: Arc<Mutex<Option<(f64, f64)>>>,
    /// Counts moves, so only the last one of a drag is saved.
    moves: Arc<AtomicU64>,
    /// Keeps the overlay out of what programs capture, for the match recording.
    hidden_from_video: AtomicBool,
    /// The game's long frames in this match, with and without the overlay.
    hitches: Mutex<HitchTally>,
}

/// Remembers that the player closed the overlay, until another match begins. Joining the same match
/// again after a lost connection does not open it.
#[derive(Default)]
struct ClosedInMatch {
    by_player: bool,
    match_id: Option<u64>,
}

impl ClosedInMatch {
    /// `began`: the game state just went into a match.
    fn on_match(&mut self, began: bool, match_id: Option<u64>) {
        if began && (match_id.is_none() || match_id != self.match_id) {
            *self = Self::default();
        }
        self.match_id = match_id.or(self.match_id);
    }
}

impl AutoOverlay {
    pub fn new(enabled: bool, config_dir: PathBuf, position: Option<(f64, f64)>) -> Self {
        let auto = Self { config_dir, position: Arc::new(Mutex::new(position)), ..Self::default() };
        auto.enabled.store(enabled, Ordering::Relaxed);
        auto
    }

    fn create(&self, app: &AppHandle) -> Result<(), String> {
        let saved = *self.position.lock().unwrap_or_else(|e| e.into_inner());
        let (x, y) = saved
            .filter(|p| on_a_screen(app, *p))
            .or_else(|| default_position(app))
            .unwrap_or((100.0, 100.0));
        // Both windows share one browser, which takes one set of arguments: the main window's.
        let args = app.config().app.windows.first().and_then(|w| w.additional_browser_args.clone());
        let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("index.html".into()));
        #[cfg(windows)]
        let window = match owner::window(app) {
            Some(owner) => window.owner_raw(owner),
            None => window,
        };
        let window = window
            .additional_browser_args(args.as_deref().unwrap_or_default())
            .title("Deadlock Stats – Overlay")
            .inner_size(WIDTH, 520.0)
            .min_inner_size(320.0, 24.0)
            .position(x, y)
            .decorations(false)
            .shadow(true)
            .skip_taskbar(true)
            .always_on_top(true)
            .focused(false)
            .focusable(false)
            .content_protected(self.hidden_from_video.load(Ordering::Relaxed))
            .build()
            .map_err(|e| e.to_string())?;
        self.remember_moves(&window);
        Ok(())
    }

    /// Saves where the player drags the overlay, a second after the last move.
    fn remember_moves(&self, window: &WebviewWindow) {
        let moves = self.moves.clone();
        let config_dir = self.config_dir.clone();
        let remembered = self.position.clone();
        let handle = window.clone();
        window.on_window_event(move |event| {
            let WindowEvent::Moved(physical) = event else { return };
            let Ok(scale) = handle.scale_factor() else { return };
            let logical = physical.to_logical::<f64>(scale);
            let position = (logical.x.round(), logical.y.round());
            *remembered.lock().unwrap_or_else(|e| e.into_inner()) = Some(position);
            let this_move = moves.fetch_add(1, Ordering::Relaxed) + 1;
            let moves = moves.clone();
            let config_dir = config_dir.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(1)).await;
                if moves.load(Ordering::Relaxed) == this_move
                    && let Err(error) = crate::settings::update(&config_dir, |s| s.overlay_position = Some(position))
                {
                    crate::log_line(format_args!("[overlay] could not save the position: {error}"));
                }
            });
        });
    }

    /// Whether recordings leave the overlay out. Windows then keeps it out of every capture.
    pub fn set_hidden_from_video(&self, app: &AppHandle, hidden: bool) {
        if self.hidden_from_video.swap(hidden, Ordering::Relaxed) != hidden
            && let Some(window) = app.get_webview_window(LABEL)
        {
            let _ = window.set_content_protected(hidden);
        }
    }

    pub fn set_enabled(&self, enabled: bool) {
        self.enabled.store(enabled, Ordering::Relaxed);
    }

    /// Lets go of the hidden window. False while the player wants the overlay.
    #[cfg(windows)]
    pub fn unload(&self, app: &AppHandle) -> bool {
        let _gate = self.gate.lock().unwrap_or_else(|e| e.into_inner());
        if self.wanted() {
            return false;
        }
        // Before the window goes, or `follow` takes it for closed by the player.
        self.open.store(false, Ordering::Relaxed);
        self.shown.store(false, Ordering::Relaxed);
        app.get_webview_window(LABEL).is_none_or(|window| window.destroy().is_ok())
    }

    fn set_closed(&self, by_player: bool) {
        self.closed.lock().unwrap_or_else(|e| e.into_inner()).by_player = by_player;
    }

    fn wanted(&self) -> bool {
        self.by_match.load(Ordering::Relaxed) || self.by_hand.load(Ordering::Relaxed)
    }

    /// Visible now: during a match only while Deadlock is in front.
    fn should_show(&self) -> bool {
        if !self.wanted() {
            return false;
        }
        if !self.in_match.load(Ordering::Relaxed) {
            return true;
        }
        matches!(foreground::front(), None | Some(Front::Game))
    }

    /// What the player has on screen; None outside a match.
    fn view(&self) -> Option<View> {
        if !self.in_match.load(Ordering::Relaxed) {
            return None;
        }
        Some(match foreground::front() {
            None | Some(Front::Game) if self.shown.load(Ordering::Relaxed) => View::WithOverlay,
            None | Some(Front::Game) => View::WithoutOverlay,
            Some(_) => View::OtherWindow,
        })
    }

    /// Keeps the game's performance notes in the log file, with what was on screen.
    pub fn on_perf_note(&self, note: PerfNote) {
        match note {
            PerfNote::Hitch { ms, part, part_ms } => {
                let line = self.hitches.lock().unwrap_or_else(|e| e.into_inner()).add_hitch(ms, &part, part_ms, self.view());
                crate::log_line(format_args!("[game] {line}"));
            }
            PerfNote::Fps(fps) => crate::log_line(format_args!("[game] FPS {fps}")),
        }
    }

    fn apply(&self, app: &AppHandle) {
        let _gate = self.gate.lock().unwrap_or_else(|e| e.into_inner());
        let show = self.should_show();
        match set_visible(app, show, self) {
            Ok(()) => {
                self.shown.store(show, Ordering::Relaxed);
                if show {
                    self.open.store(true, Ordering::Relaxed);
                }
            }
            Err(error) => crate::log_line(format_args!("[overlay] could not show: {error}")),
        }
    }

    /// The player opened the overlay on Live: it stays after the match. During a match it
    /// then shows as soon as Deadlock is in front again.
    pub fn open_by_hand(&self, app: &AppHandle) -> Result<(), String> {
        self.by_hand.store(true, Ordering::Relaxed);
        self.set_closed(false);
        let _gate = self.gate.lock().unwrap_or_else(|e| e.into_inner());
        set_visible(app, true, self)?;
        self.shown.store(true, Ordering::Relaxed);
        self.open.store(true, Ordering::Relaxed);
        Ok(())
    }

    /// Called on every game state change.
    pub fn on_game_state(&self, app: &AppHandle, in_match: bool, loaded: bool, match_id: Option<u64>) {
        let was_in_match = self.in_match.swap(in_match, Ordering::Relaxed);
        let was_loaded = self.loaded.swap(loaded, Ordering::Relaxed);
        let closed = {
            let mut closed = self.closed.lock().unwrap_or_else(|e| e.into_inner());
            if in_match {
                closed.on_match(!was_in_match, match_id);
            }
            closed.by_player
        };
        if loaded && !was_loaded && !closed && self.enabled.load(Ordering::Relaxed) {
            self.by_match.store(true, Ordering::Relaxed);
            crate::log_line(format_args!(
                "[overlay] on for the match (in front: {:?})",
                foreground::front()
            ));
            self.apply(app);
        } else if !in_match && was_in_match && self.by_match.swap(false, Ordering::Relaxed) {
            crate::log_line(format_args!("[overlay] off after the match"));
            self.apply(app);
        }
        if !in_match
            && was_in_match
            && let Some(summary) = self.hitches.lock().unwrap_or_else(|e| e.into_inner()).finish()
        {
            crate::log_line(format_args!("[game] {summary}"));
        }
    }

    /// Opened with a hotkey: during a match it still goes away afterwards.
    fn open_by_hotkey(&self, app: &AppHandle) {
        let wish = if self.in_match.load(Ordering::Relaxed) { &self.by_match } else { &self.by_hand };
        wish.store(true, Ordering::Relaxed);
        self.set_closed(false);
        self.apply(app);
    }

    /// The fold hotkey: folds a visible overlay in or out; opens it when it is closed, or when it
    /// went away after a match.
    pub fn on_fold_hotkey(&self, app: &AppHandle) {
        if !self.wanted() || app.get_webview_window(LABEL).is_none() {
            self.open_by_hotkey(app);
        } else if self.shown.load(Ordering::Relaxed) {
            let _ = app.emit_to(LABEL, "overlay-fold", ());
        }
    }

    /// The close hotkey: closes the overlay, and opens it when it is closed.
    pub fn on_close_hotkey(&self, app: &AppHandle) {
        if self.wanted() && app.get_webview_window(LABEL).is_some() {
            self.by_match.store(false, Ordering::Relaxed);
            self.by_hand.store(false, Ordering::Relaxed);
            self.set_closed(true);
            self.apply(app);
        } else {
            self.open_by_hotkey(app);
        }
    }

    /// Runs for the whole session: during a match, follows the window in front.
    pub async fn follow(self: Arc<Self>, app: AppHandle) {
        let mut last = Instant::now();
        loop {
            tokio::time::sleep(FOLLOW_EVERY).await;
            let elapsed = last.elapsed();
            last = Instant::now();
            if let Some(view) = self.view() {
                self.hitches.lock().unwrap_or_else(|e| e.into_inner()).add_time(view, elapsed);
            }
            if self.open.load(Ordering::Relaxed) && app.get_webview_window(LABEL).is_none() {
                // Closed with its own button: not wanted again until the next match.
                self.open.store(false, Ordering::Relaxed);
                self.shown.store(false, Ordering::Relaxed);
                self.by_match.store(false, Ordering::Relaxed);
                self.by_hand.store(false, Ordering::Relaxed);
                self.set_closed(true);
                continue;
            }
            if !self.in_match.load(Ordering::Relaxed) || !self.wanted() {
                continue;
            }
            if self.should_show() != self.shown.load(Ordering::Relaxed) {
                self.apply(&app);
            }
        }
    }
}

/// Deadlock's window and process id while it is in front. On other systems it is not known; the
/// recorder there finds the window its own way.
pub fn game_window() -> Option<(isize, u32)> {
    foreground::game_window()
}

/// Alt+Tab leaves out windows that belong to another one; `skip_taskbar` only covers the taskbar. The
/// main window cannot be that other one: minimized, it would take the overlay along.
#[cfg(windows)]
mod owner {
    use std::sync::{OnceLock, mpsc};
    use tauri::AppHandle;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{CreateWindowExW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_POPUP};
    use windows::core::w;

    static WINDOW: OnceLock<isize> = OnceLock::new();

    /// An empty window that is never shown and stays until the app ends.
    pub fn window(app: &AppHandle) -> Option<HWND> {
        if WINDOW.get().is_none() {
            let (created, done) = mpsc::channel();
            // Both windows have to be on the thread that handles their messages.
            let asked = app.run_on_main_thread(move || {
                // SAFETY: a system class and constant text; no data is passed along.
                let window = unsafe { CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, w!("STATIC"), w!(""), WS_POPUP, 0, 0, 0, 0, None, None, None, None) };
                let _ = created.send(window.map(|w| w.0 as isize));
            });
            match asked.map(|()| done.recv()) {
                Ok(Ok(Ok(window))) => _ = WINDOW.set(window),
                other => crate::log_line(format_args!("[overlay] stays in Alt+Tab -> {other:?}")),
            }
        }
        WINDOW.get().map(|&window| HWND(window as *mut _))
    }
}

#[cfg(windows)]
mod foreground {
    use std::ffi::c_void;

    type ReadText = unsafe extern "system" fn(*mut c_void, *mut u16, i32) -> i32;

    /// The window in front.
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub enum Front {
        /// Deadlock's game window.
        Game,
        /// One of Deadlock Stats' own windows.
        Own,
        Other,
    }

    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetForegroundWindow() -> *mut c_void;
        fn GetWindowThreadProcessId(window: *mut c_void, process_id: *mut u32) -> u32;
        fn GetWindowTextW(window: *mut c_void, text: *mut u16, max: i32) -> i32;
        fn GetClassNameW(window: *mut c_void, name: *mut u16, max: i32) -> i32;
    }

    fn read(window: *mut c_void, f: ReadText) -> String {
        let mut buffer = [0u16; 256];
        // SAFETY: the buffer is valid for its length; the call writes at most `max` units.
        let len = unsafe { f(window, buffer.as_mut_ptr(), buffer.len() as i32) };
        String::from_utf16_lossy(&buffer[..len.clamp(0, buffer.len() as i32) as usize])
    }

    pub fn game_window() -> Option<(isize, u32)> {
        if front() != Some(Front::Game) {
            return None;
        }
        let mut process_id = 0u32;
        // SAFETY: as in `front`; the window may have changed since, then its id does not fit and
        // the recorder ends at once.
        let window = unsafe { GetForegroundWindow() };
        unsafe { GetWindowThreadProcessId(window, &mut process_id) };
        (process_id != 0 && process_id != std::process::id()).then_some((window as isize, process_id))
    }

    /// Which window is in front. Deadlock's has the title "Deadlock"; a folder of the same
    /// name in Explorer (class CabinetWClass) does not count.
    pub fn front() -> Option<Front> {
        // SAFETY: no arguments; returns null when no window is in front.
        let window = unsafe { GetForegroundWindow() };
        if window.is_null() {
            return Some(Front::Other);
        }
        let mut process_id = 0u32;
        // SAFETY: the window handle came from Windows; the id is written to a local.
        unsafe { GetWindowThreadProcessId(window, &mut process_id) };
        // Deadlock Stats' own windows: reading their title would send a message to our own UI
        // thread and wait for it, so they are recognised by the process id alone.
        if process_id == std::process::id() {
            return Some(Front::Own);
        }
        if read(window, GetWindowTextW) != "Deadlock" || read(window, GetClassNameW) == "CabinetWClass" {
            return Some(Front::Other);
        }
        Some(Front::Game)
    }
}

#[cfg(not(windows))]
mod foreground {
    // Nothing here can tell the window in front, so no value is ever made.
    #[allow(dead_code)]
    #[derive(Debug, Clone, Copy, PartialEq, Eq)]
    pub enum Front {
        Game,
        Own,
        Other,
    }

    pub fn game_window() -> Option<(isize, u32)> {
        Some((0, 0))
    }

    /// Not known on this system: the overlay simply stays visible.
    pub fn front() -> Option<Front> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::{ClosedInMatch, DEADLOCK_APP_ID, is_fullscreen, video_settings};
    use std::time::{Duration, SystemTime};

    #[test]
    fn a_closed_overlay_stays_closed_until_another_match() {
        let mut closed = ClosedInMatch::default();
        closed.on_match(true, None);
        closed.on_match(false, Some(7));
        closed.by_player = true;
        closed.on_match(true, Some(7));
        assert!(closed.by_player, "joined the same match again");
        closed.on_match(true, None);
        assert!(!closed.by_player, "a new match without its id yet");
        closed.by_player = true;
        closed.on_match(false, Some(8));
        assert!(closed.by_player, "the id came after closing");
        closed.on_match(true, Some(9));
        assert!(!closed.by_player);
    }

    #[test]
    fn only_exclusive_full_screen_counts() {
        let video = |fullscreen: u8| {
            format!("\"video.cfg\"\n{{\n\t\"setting.fullscreen\"\t\t\"{fullscreen}\"\n\t\"setting.coop_fullscreen\"\t\t\"1\"\n\t\"setting.fullscreen_min_on_focus_loss\"\t\t\"1\"\n}}")
        };
        assert!(is_fullscreen(&video(1)));
        assert!(!is_fullscreen(&video(0)));
        assert!(!is_fullscreen(""));
    }

    #[test]
    fn the_display_settings_written_last_count() {
        let dir = std::env::temp_dir().join(format!("deadlock-stats-video-{}", std::process::id()));
        let (steam, game) = (dir.join("steam"), dir.join("game"));
        let write = |folder: std::path::PathBuf, text: &str, age_s: u64| {
            std::fs::create_dir_all(folder.join("cfg")).unwrap();
            let file = std::fs::File::create(folder.join("cfg").join("video.txt")).unwrap();
            std::io::Write::write_all(&mut &file, text.as_bytes()).unwrap();
            file.set_modified(SystemTime::now() - Duration::from_secs(age_s)).unwrap();
        };
        let account = |id: &str| steam.join("userdata").join(id).join(DEADLOCK_APP_ID).join("local");
        assert_eq!(video_settings(Some(&steam), &game), None);
        write(crate::steam::citadel_dir(&game), "old place", 9000);
        assert_eq!(video_settings(Some(&steam), &game).as_deref(), Some("old place"));
        write(account("1"), "played last", 10);
        write(account("2"), "other account", 500);
        assert_eq!(video_settings(Some(&steam), &game).as_deref(), Some("played last"));
        assert_eq!(video_settings(None, &game).as_deref(), Some("old place"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
