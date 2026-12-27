//! The main window while the player does not need it (Windows only). With "Keep running when closed"
//! on, closing hides it, and a tray icon opens it again or quits. When a match starts, it comes up
//! on the Live page without taking focus, so the game keeps its frame rate and keyboard, and only
//! where it does not cover Deadlock: with a single screen it stays behind the game.
//!
//! A hidden window costs as much memory as an open one. So `KEEP_PAGE` after closing it goes away
//! completely, and with it every process of the WebView. It comes back when the player opens the app,
//! and unseen when Deadlock starts, because the page works out the build for the game.

#[cfg(windows)]
pub use platform::{follow, game_window, hide, hold, is_on, is_unloaded, match_started, open, set};

#[cfg(windows)]
mod platform {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
    use tauri::{AppHandle, Manager, WebviewWindowBuilder};
    use tokio::sync::RwLock;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Gdi::{MONITOR_DEFAULTTONEAREST, MonitorFromWindow};
    use windows::Win32::UI::WindowsAndMessaging::{
        FindWindowExW, GetClassNameW, GetForegroundWindow, GetWindowPlacement, HWND_BOTTOM, HWND_NOTOPMOST, HWND_TOPMOST, IsIconic, IsWindowVisible,
        SW_HIDE, SW_SHOWMAXIMIZED, SW_SHOWNA, SW_SHOWNOACTIVATE, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW, SetWindowPlacement, SetWindowPos, ShowWindow,
        WINDOWPLACEMENT,
    };
    use windows::core::{PCWSTR, w};

    use crate::log::state::{GamePhase, GameState};
    use crate::log_line;
    use crate::overlay::AutoOverlay;

    const TRAY: &str = "main";
    /// Opened again within this time, the window is where the player left it.
    const KEEP_PAGE: Duration = Duration::from_secs(120);
    const LOOK_EVERY: Duration = Duration::from_secs(3);

    /// The window is gone on purpose: that must not end the app.
    static UNLOADED: AtomicBool = AtomicBool::new(false);
    /// The page is busy with something that must not be cut off (`hold`).
    static HELD: AtomicBool = AtomicBool::new(false);
    /// Held while the window goes away or comes back. Never taken on the main thread, which has to
    /// create and destroy the window meanwhile.
    static GATE: Mutex<()> = Mutex::new(());
    /// Where the window was, for the next one.
    static PLACEMENT: Mutex<Option<WINDOWPLACEMENT>> = Mutex::new(None);

    /// Whether closing only hides the window. The tray icon decides: without it there would be no way back.
    pub fn is_on(app: &AppHandle) -> bool {
        app.tray_by_id(TRAY).is_some()
    }

    /// Adds or removes the tray icon.
    pub fn set(app: &AppHandle, on: bool) -> Result<(), String> {
        if on == is_on(app) {
            return Ok(());
        }
        if !on {
            app.remove_tray_by_id(TRAY);
            return Ok(());
        }
        add_tray(app).map_err(|e| e.to_string())
    }

    fn add_tray(app: &AppHandle) -> tauri::Result<()> {
        let menu = Menu::with_items(
            app,
            &[&MenuItem::with_id(app, "open", "Open", true, None::<&str>)?, &MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?],
        )?;
        let mut tray = TrayIconBuilder::with_id(TRAY)
            .tooltip("Deadlock Stats")
            .menu(&menu)
            .show_menu_on_left_click(false)
            .on_menu_event(|app, event| match event.id().as_ref() {
                "open" => open_from_tray(app),
                "quit" => app.exit(0),
                _ => {}
            })
            .on_tray_icon_event(|tray, event| {
                if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                    open_from_tray(tray.app_handle());
                }
            });
        if let Some(icon) = app.default_window_icon() {
            tray = tray.icon(icon.clone());
        }
        tray.build(app)?;
        Ok(())
    }

    fn main_window(app: &AppHandle) -> Option<HWND> {
        app.get_webview_window("main")?.hwnd().ok()
    }

    fn open_from_tray(app: &AppHandle) {
        let app = app.clone();
        std::thread::spawn(move || open(&app));
    }

    /// Brings the window to the front, and back first when it is gone. Not for the main thread.
    pub fn open(app: &AppHandle) {
        let _gate = GATE.lock().unwrap_or_else(|e| e.into_inner());
        if main_window(app).is_none() {
            load(app, "opened");
        }
        let Some(window) = main_window(app) else { return };
        let maximized = PLACEMENT.lock().unwrap_or_else(|e| e.into_inner()).take().is_some_and(|p| p.showCmd == SW_SHOWMAXIMIZED.0 as u32);
        if maximized {
            // SAFETY: a plain call; a window that is gone makes it fail.
            let _ = unsafe { ShowWindow(window, SW_SHOWMAXIMIZED) };
        }
        crate::instance::to_front(window);
    }

    pub fn is_unloaded() -> bool {
        UNLOADED.load(Ordering::Acquire)
    }

    /// Keeps the page while an update downloads.
    pub fn hold(on: bool) {
        HELD.store(on, Ordering::Relaxed);
    }

    /// Creates the window again, unseen and at its old place.
    fn load(app: &AppHandle, why: &str) {
        let started = Instant::now();
        let Some(config) = app.config().app.windows.first() else { return };
        let built = WebviewWindowBuilder::from_config(app, config).and_then(|window| window.visible(false).focused(false).build());
        let window = match built.and_then(|window| window.hwnd()) {
            Ok(window) => window,
            Err(error) => return log_line(format_args!("[app] window back -> {error}")),
        };
        UNLOADED.store(false, Ordering::Release);
        if let Some(mut placement) = *PLACEMENT.lock().unwrap_or_else(|e| e.into_inner()) {
            placement.showCmd = SW_HIDE.0 as u32;
            // SAFETY: the placement came from GetWindowPlacement.
            let _ = unsafe { SetWindowPlacement(window, &placement) };
        }
        log_line(format_args!("[app] window back, {why} ({} ms)", started.elapsed().as_millis()));
    }

    fn unload(app: &AppHandle, overlay: &AutoOverlay) {
        let _gate = GATE.lock().unwrap_or_else(|e| e.into_inner());
        let (Some(window), Some(handle)) = (app.get_webview_window("main"), main_window(app)) else { return };
        let mut placement = WINDOWPLACEMENT { length: size_of::<WINDOWPLACEMENT>() as u32, ..Default::default() };
        // SAFETY: the length is set; a window that is gone makes the calls fail.
        let known = unsafe {
            if IsWindowVisible(handle).as_bool() {
                return;
            }
            GetWindowPlacement(handle, &mut placement).is_ok()
        };
        if !overlay.unload(app) {
            return;
        }
        *PLACEMENT.lock().unwrap_or_else(|e| e.into_inner()) = known.then_some(placement);
        UNLOADED.store(true, Ordering::Release);
        let result = window.destroy();
        // It goes away on the main thread; until then it could still be found and brought to the front.
        let since = Instant::now();
        while result.is_ok() && app.get_webview_window("main").is_some() && since.elapsed() < Duration::from_secs(5) {
            std::thread::sleep(Duration::from_millis(20));
        }
        let gone = app.get_webview_window("main").is_none();
        UNLOADED.store(gone, Ordering::Release);
        log_line(format_args!("[app] window unloaded in the tray -> {}", if gone { "ok" } else { "still there" }));
    }

    /// Runs for the whole session: unloads the window once it is not needed, and has it ready while
    /// Deadlock runs.
    pub async fn follow(app: AppHandle, game: Arc<RwLock<GameState>>, overlay: Arc<AutoOverlay>) {
        let mut idle_since: Option<Instant> = None;
        loop {
            tokio::time::sleep(LOOK_EVERY).await;
            let game_runs = game.read().await.phase != GamePhase::NotRunning;
            // SAFETY: a plain call; a window that is gone makes it fail.
            let visible = main_window(&app).map(|window| unsafe { IsWindowVisible(window) }.as_bool());
            let idle = visible == Some(false) && !game_runs && is_on(&app) && !HELD.load(Ordering::Relaxed);
            if !idle {
                idle_since = None;
            }
            let (app, overlay) = (app.clone(), overlay.clone());
            let work = if visible.is_none() && is_unloaded() && game_runs {
                tauri::async_runtime::spawn_blocking(move || {
                    let _gate = GATE.lock().unwrap_or_else(|e| e.into_inner());
                    if main_window(&app).is_none() {
                        load(&app, "Deadlock runs");
                    }
                })
            } else if idle && idle_since.get_or_insert_with(Instant::now).elapsed() >= KEEP_PAGE {
                idle_since = None;
                tauri::async_runtime::spawn_blocking(move || unload(&app, &overlay))
            } else {
                continue;
            };
            let _ = work.await;
        }
    }

    // Shown and hidden past Tauri, which remembers what it did last and would skip a second time.
    pub fn hide(app: &AppHandle) {
        if let Some(window) = main_window(app) {
            // SAFETY: a plain call; a window that is gone makes it fail.
            let _ = unsafe { ShowWindow(window, SW_HIDE) };
        }
    }

    /// Deadlock's window, also while another one is in front. A folder of that name does not count.
    pub fn game_window() -> Option<HWND> {
        let mut last = None;
        loop {
            // SAFETY: the title is a constant; the buffer is valid for its length.
            let window = unsafe { FindWindowExW(None, last, PCWSTR::null(), w!("Deadlock")) }.ok()?;
            let mut class = [0u16; 32];
            let len = unsafe { GetClassNameW(window, &mut class) };
            if String::from_utf16_lossy(&class[..len.max(0) as usize]) != "CabinetWClass" {
                return Some(window);
            }
            last = Some(window);
        }
    }

    /// Brings the window up for a match that starts.
    pub fn match_started(app: &AppHandle) {
        let Some(window) = main_window(app) else { return };
        let stay = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE;
        // SAFETY: plain calls on our own window and on Deadlock's position; none reaches into the game.
        let result = unsafe {
            let monitor = |w| MonitorFromWindow(w, MONITOR_DEFAULTTONEAREST);
            let hidden = !IsWindowVisible(window).as_bool();
            if GetForegroundWindow() == window {
                "already in front"
            } else if game_window().is_none_or(|game| monitor(game) == monitor(window)) {
                if hidden {
                    let _ = SetWindowPos(window, Some(HWND_BOTTOM), 0, 0, 0, 0, stay | SWP_SHOWWINDOW);
                }
                "behind Deadlock"
            } else {
                if IsIconic(window).as_bool() {
                    let _ = ShowWindow(window, SW_SHOWNOACTIVATE);
                } else if hidden {
                    let _ = ShowWindow(window, SW_SHOWNA);
                }
                // Above the other windows once, without staying there.
                let _ = SetWindowPos(window, Some(HWND_TOPMOST), 0, 0, 0, 0, stay);
                let _ = SetWindowPos(window, Some(HWND_NOTOPMOST), 0, 0, 0, 0, stay);
                "up on the other screen"
            }
        };
        log_line(format_args!("[app] window at the match start -> {result}"));
    }
}
