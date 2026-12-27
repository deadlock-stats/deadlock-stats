//! Match recording (docs/recording.md). Off until the user turns it on. It starts by itself when a
//! match runs and Deadlock is in front, and ends with the match. Everything stays on this PC.
//!
//! - `capture` and `sound`: picture and sound on Windows. `linux`: the same through a program.
//! - `mp4`: finishes a recording and cuts clips without re-encoding.
//! - `library`: what is known about each video, and automatic deletion.
//! - `media`: hands the videos to the page. `pick`: the system's dialogs for files and folders.

#[cfg(windows)]
mod capture;
#[cfg(any(target_os = "linux", test))]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
mod linux;
pub mod library;
pub mod media;
pub mod mp4;
pub mod pick;
#[cfg(windows)]
mod sound;

#[cfg(windows)]
use capture::record;
use library::{Kind, Library, Limits, Marker, MarkerKind, Video, now_ms};
#[cfg(target_os = "linux")]
use linux::record;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

use crate::log::state::{GameState, MatchMode};

pub const DEFAULT_MARK_HOTKEY: &str = "Ctrl+Shift+M";
/// The end of the match is worth seeing.
const TAIL: Duration = Duration::from_secs(5);
/// How long to wait after a recording could not start.
const TRY_AGAIN: Duration = Duration::from_secs(60);
/// No recording starts with less free space than this, and a running one ends.
const SPACE_TO_START: u64 = 5_000_000_000;
const SPACE_TO_GO_ON: u64 = 1_000_000_000;
/// The mod's clock counts whole seconds; anything beyond that is a pause of the match.
const CLOCK_JUMP_S: f64 = 1.6;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Sound {
    #[default]
    Game,
    Everything,
    Off,
}

#[derive(Clone, Debug)]
pub struct Options {
    /// None: as large as the game.
    pub max_height: Option<u32>,
    pub fps: u32,
    pub mbit: u32,
    pub sound: Sound,
    pub microphone: bool,
}

/// What a finished recording was like, for the log.
#[derive(Debug, Default, Clone)]
pub struct Summary {
    pub seconds: f64,
    pub pictures: u64,
    pub dropped: u64,
    pub late: u64,
    /// Seconds in which Deadlock was not in front.
    pub paused_s: f64,
    pub sound: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct RecordingSettings {
    pub enabled: bool,
    pub max_height: Option<u32>,
    pub fps: u32,
    pub mbit: u32,
    pub sound: Sound,
    pub microphone: bool,
    pub overlay_in_video: bool,
    /// Sets a marker. "" = off.
    pub hotkey_mark: String,
    /// None: "Deadlock Stats" in the user's videos.
    pub folder: Option<String>,
    pub limits: Limits,
}

impl Default for RecordingSettings {
    fn default() -> Self {
        Self {
            enabled: false,
            max_height: None,
            fps: 60,
            mbit: 12,
            sound: Sound::Game,
            microphone: false,
            overlay_in_video: true,
            hotkey_mark: DEFAULT_MARK_HOTKEY.into(),
            folder: None,
            limits: Limits::default(),
        }
    }
}

impl RecordingSettings {
    /// Values the recorder can work with, whatever the settings file says.
    pub fn checked(mut self) -> Self {
        self.fps = if self.fps <= 30 { 30 } else { 60 };
        self.mbit = self.mbit.clamp(4, 50);
        self.max_height = self.max_height.map(|h| h.clamp(480, 2160));
        let positive = |v: Option<u32>| v.filter(|v| *v > 0);
        self.limits = Limits { count: positive(self.limits.count), days: positive(self.limits.days), gigabytes: positive(self.limits.gigabytes) };
        self.folder = self.folder.map(|f| f.trim().to_string()).filter(|f| !f.is_empty());
        self
    }

    fn options(&self) -> Options {
        Options { max_height: self.max_height, fps: self.fps, mbit: self.mbit, sound: self.sound, microphone: self.microphone }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Off,
    /// On, no match or Deadlock is not in front.
    Waiting,
    Recording,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecorderState {
    pub phase: Phase,
    /// Unix time in milliseconds.
    pub since: Option<u64>,
    /// Why the last recording did not work.
    pub problem: Option<String>,
}

struct Running {
    id: String,
    folder: PathBuf,
    stop: Arc<AtomicBool>,
    /// The moment of the first picture, once there is one.
    began: Arc<OnceLock<Instant>>,
    thread: Option<std::thread::JoinHandle<()>>,
}

pub struct Recorder {
    pub library: Arc<Library>,
    settings: Mutex<RecordingSettings>,
    default_folder: PathBuf,
    /// The match that runs, with what the log knows about it so far.
    current: Mutex<Option<GameState>>,
    ended: Mutex<Option<Instant>>,
    running: Mutex<Option<Running>>,
    problem: Mutex<Option<String>>,
    blocked_until: Mutex<Option<Instant>>,
    /// Kills, deaths and assists as last read from the top bar.
    score: Mutex<Option<[u32; 3]>>,
    /// Told whenever the state or the list of videos changed.
    changed: Box<dyn Fn() + Send + Sync>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// "[DeadlockStats] kda 754 7/3/12": the match clock, then kills, deaths and assists.
fn parse_score(line: &str) -> Option<[u32; 3]> {
    let (_, score) = line.split("[DeadlockStats] kda ").nth(1)?.trim().split_once(' ')?;
    let mut parts = score.split('/').map(|n| n.trim().parse::<u32>().ok());
    Some([parts.next()??, parts.next()??, parts.next()??])
}

/// Which markers a new score means. A score that went down belongs to another match.
fn score_markers(before: Option<[u32; 3]>, now: [u32; 3]) -> Vec<MarkerKind> {
    let Some(before) = before else { return Vec::new() };
    [MarkerKind::Kill, MarkerKind::Death, MarkerKind::Assist]
        .into_iter()
        .zip(before.iter().zip(now))
        .filter(|(_, (before, now))| now > *before && now - *before <= 6)
        .map(|(kind, _)| kind)
        .collect()
}

/// A file name in `folder` that is still free.
fn free_name(folder: &Path, name: &str) -> PathBuf {
    let first = folder.join(format!("{name}.mp4"));
    if !first.exists() {
        return first;
    }
    (2..).map(|n| folder.join(format!("{name} ({n}).mp4"))).find(|p| !p.exists()).unwrap_or(first)
}

impl Recorder {
    pub fn new(config_dir: &Path, videos: PathBuf, settings: RecordingSettings, changed: impl Fn() + Send + Sync + 'static) -> Self {
        Self {
            library: Arc::new(Library::new(config_dir)),
            settings: Mutex::new(settings.checked()),
            default_folder: videos.join("Deadlock Stats"),
            current: Mutex::default(),
            ended: Mutex::default(),
            running: Mutex::default(),
            problem: Mutex::default(),
            blocked_until: Mutex::default(),
            score: Mutex::default(),
            changed: Box::new(changed),
        }
    }

    pub fn settings(&self) -> RecordingSettings {
        lock(&self.settings).clone()
    }

    /// Takes new settings. A running recording keeps the ones it started with, but ends when
    /// recording is turned off.
    pub fn set_settings(&self, settings: RecordingSettings) {
        let enabled = settings.enabled;
        *lock(&self.settings) = settings;
        *lock(&self.blocked_until) = None;
        *lock(&self.problem) = None;
        if !enabled {
            self.stop();
        }
        (self.changed)();
    }

    pub fn folder(&self) -> PathBuf {
        lock(&self.settings).folder.as_ref().map_or_else(|| self.default_folder.clone(), PathBuf::from)
    }

    pub fn state(&self) -> RecorderState {
        let since = lock(&self.running).as_ref().and_then(|r| r.began.get().copied()).map(|began| now_ms() - began.elapsed().as_millis() as u64);
        let phase = match (since, lock(&self.settings).enabled) {
            (Some(_), _) => Phase::Recording,
            (None, true) => Phase::Waiting,
            (None, false) => Phase::Off,
        };
        RecorderState { phase, since, problem: lock(&self.problem).clone() }
    }

    /// Called on every change of the game state.
    pub fn on_game_state(&self, state: &GameState) {
        // Not while the game still connects and loads: starting then would only get in its way.
        let counts = state.loaded && state.in_match() && !matches!(state.match_mode, MatchMode::Tutorial | MatchMode::Sandbox);
        let mut current = lock(&self.current);
        if counts {
            let other_match = current.as_ref().is_none_or(|c| c.match_id.is_some() && state.match_id.is_some() && c.match_id != state.match_id);
            if other_match {
                *lock(&self.score) = None;
            }
            *current = Some(state.clone());
            *lock(&self.ended) = None;
        } else if current.is_some() && lock(&self.ended).is_none() {
            *lock(&self.ended) = Some(Instant::now());
        }
    }

    /// Takes a line of the build loader mod: the match clock and the player's score.
    pub fn on_mod_line(&self, line: &str) {
        let clock = crate::souls::parse(line).map(|s| f64::from(s.clock_s));
        // The score is followed from the start of the match: the mod only logs changes.
        let new = parse_score(line).filter(|_| lock(&self.current).is_some()).map(|now| score_markers(lock(&self.score).replace(now), now)).unwrap_or_default();
        if clock.is_none() && new.is_empty() {
            return;
        }
        let Some((id, at)) = self.now_in_video() else { return };
        if let Some(clock) = clock {
            let known = self.library.get(&id).map(|v| v.clock.last().copied()).unwrap_or_default();
            if known.is_none_or(|(video, was)| ((at - video) - (clock - was)).abs() > CLOCK_JUMP_S) {
                let _ = self.library.update(&id, |v| v.clock.push((at, clock)));
            }
        }
        if !new.is_empty() {
            let _ = self.library.update(&id, |v| v.markers.extend(new.iter().map(|kind| Marker { at, kind: *kind })));
        }
    }

    /// The running recording and the second it is at.
    fn now_in_video(&self) -> Option<(String, f64)> {
        let running = lock(&self.running);
        let running = running.as_ref()?;
        Some((running.id.clone(), running.began.get()?.elapsed().as_secs_f64()))
    }

    /// The hotkey: marks this moment.
    pub fn mark(&self) {
        let Some((id, at)) = self.now_in_video() else { return };
        match self.library.update(&id, |v| v.markers.push(Marker { at, kind: MarkerKind::Mark })) {
            Ok(_) => crate::log_line(format_args!("[recording] marker at {at:.0} s")),
            Err(e) => crate::log_line(format_args!("[recording] marker not saved: {e}")),
        }
    }

    fn stop(&self) {
        if let Some(running) = lock(&self.running).as_ref() {
            running.stop.store(true, Ordering::Relaxed);
        }
    }

    /// Ends a running recording and waits until its file is complete. For when the app closes.
    pub fn finish(&self) {
        self.stop();
        let thread = lock(&self.running).as_mut().and_then(|r| r.thread.take());
        if let Some(thread) = thread {
            let _ = thread.join();
        }
    }

    fn fail(&self, problem: String) {
        crate::log_line(format_args!("[recording] {problem}"));
        *lock(&self.problem) = Some(problem);
        *lock(&self.blocked_until) = Some(Instant::now() + TRY_AGAIN);
        (self.changed)();
    }

    /// Runs for the whole session: starts and ends recordings, and first completes what a crash
    /// left behind.
    pub fn run(self: Arc<Self>) {
        self.repair();
        self.library.clean_up(self.settings().limits);
        (self.changed)();
        let mut space_checked = Instant::now();
        loop {
            std::thread::sleep(Duration::from_millis(500));
            let over = lock(&self.ended).is_some_and(|at| at.elapsed() > TAIL);
            if over {
                self.stop();
            }
            let folder = lock(&self.running).as_ref().map(|r| r.folder.clone());
            let running = folder.is_some();
            // What the log knows about the match is still needed while its file is completed.
            if over && !running {
                *lock(&self.current) = None;
                *lock(&self.ended) = None;
            }
            if let Some(folder) = folder
                && space_checked.elapsed() > Duration::from_secs(15)
            {
                space_checked = Instant::now();
                if free_space(&folder).is_some_and(|free| free < SPACE_TO_GO_ON) {
                    self.stop();
                    self.fail("The recording ended: the drive is full.".into());
                }
            }
            let wanted = lock(&self.settings).enabled && lock(&self.current).is_some() && lock(&self.ended).is_none();
            if !wanted || running || lock(&self.blocked_until).is_some_and(|until| Instant::now() < until) {
                continue;
            }
            if let Some((window, process_id)) = crate::overlay::game_window()
                && let Err(e) = self.clone().start(window, process_id)
            {
                self.fail(e);
            }
        }
    }

    fn start(self: Arc<Self>, window: isize, process_id: u32) -> Result<(), String> {
        let folder = self.folder();
        std::fs::create_dir_all(&folder).map_err(|e| format!("The folder for recordings cannot be used: {e}"))?;
        if free_space(&folder).is_some_and(|free| free < SPACE_TO_START) {
            return Err("Not recording: less than 5 GB are free on the drive.".into());
        }
        let settings = self.settings();
        let game = lock(&self.current).clone().ok_or("no match")?;
        let name = format!("Match {}", game.match_id.unwrap_or_else(|| now_ms() / 1000));
        let file = free_name(&folder, &name);
        let video = self.library.add(Video {
            id: String::new(),
            kind: Kind::Recording,
            file: file.clone(),
            match_id: game.match_id,
            hero_key: game.hero_key.clone(),
            match_mode: Some(format!("{:?}", game.match_mode)),
            started_at: now_ms(),
            duration_s: None,
            clock: Vec::new(),
            shift_s: None,
            markers: Vec::new(),
            keep: false,
            hidden: Vec::new(),
        })?;
        let stop = Arc::new(AtomicBool::new(false));
        let began = Arc::new(OnceLock::new());
        let me = self.clone();
        let (id, thread_stop, thread_began) = (video.id.clone(), stop.clone(), began.clone());
        // Held until the thread is in place, so it cannot clear the entry before it exists.
        let mut running = lock(&self.running);
        let thread = std::thread::Builder::new()
            .name("recording".into())
            .spawn(move || me.record_one(&id, &file, &settings, (window, process_id), &thread_stop, &thread_began))
            .map_err(|e| e.to_string())?;
        *running = Some(Running { id: video.id, folder, stop, began, thread: Some(thread) });
        Ok(())
    }

    /// One recording from the first picture to the finished file.
    fn record_one(&self, id: &str, file: &Path, settings: &RecordingSettings, (window, process_id): (isize, u32), stop: &AtomicBool, began: &OnceLock<Instant>) {
        let result = record(file, &settings.options(), window, process_id, stop, |at| {
            let _ = began.set(at);
            let _ = self.library.update(id, |v| v.started_at = now_ms() - at.elapsed().as_millis() as u64);
            crate::log_line(format_args!("[recording] started, {} fps, {} Mbit/s, sound: {:?}", settings.fps, settings.mbit, settings.sound));
            (self.changed)();
        });
        let finished = mp4::finalize(file);
        match (&result, &finished) {
            (Ok(s), Ok(seconds)) => {
                let megabytes = std::fs::metadata(file).map_or(0, |m| m.len() / 1_000_000);
                crate::log_line(format_args!(
                    "[recording] done: {seconds:.0} s, {megabytes} MB, {} pictures ({} dropped, {} late), {:.0} s not in front, sound: {}",
                    s.pictures, s.dropped, s.late, s.paused_s, s.sound
                ));
            }
            (Err(e), _) => self.fail(format!("The recording stopped: {e}.")),
            (_, Err(e)) => self.fail(format!("The recording could not be finished: {e}.")),
        }
        match finished {
            Ok(seconds) => {
                // The hero is often known only after the recording started.
                let game = lock(&self.current).clone();
                let _ = self.library.update(id, |v| {
                    v.duration_s = Some(seconds);
                    if let Some(game) = game.filter(|g| v.match_id.is_none() || g.match_id == v.match_id) {
                        v.match_id = v.match_id.or(game.match_id);
                        v.hero_key = game.hero_key.or(v.hero_key.take());
                        v.match_mode = Some(format!("{:?}", game.match_mode));
                    }
                });
            }
            Err(_) => self.drop_empty(id, file),
        }
        *lock(&self.running) = None;
        self.library.clean_up(self.settings().limits);
        (self.changed)();
    }

    /// Nothing usable was written: neither the entry nor the stub of a file stays. A larger file
    /// that cannot be read is left where it is.
    fn drop_empty(&self, id: &str, file: &Path) {
        if std::fs::metadata(file).map_or(true, |m| m.len() < 1_000_000)
            && let Err(e) = self.library.delete(id)
        {
            crate::log_line(format_args!("[recording] {e}"));
        }
    }

    /// Completes recordings that were running when the app or the PC went down. One whose folder is
    /// not there now (a drive that is not plugged in) waits for the next start.
    fn repair(&self) {
        for l in self.library.list(Limits::default()) {
            if l.video.duration_s.is_some() || l.video.kind != Kind::Recording || !l.video.file.parent().is_some_and(Path::is_dir) {
                continue;
            }
            match mp4::finalize(&l.video.file) {
                Ok(seconds) => {
                    crate::log_line(format_args!("[recording] completed one that was cut short, {seconds:.0} s"));
                    let _ = self.library.update(&l.video.id, |v| v.duration_s = Some(seconds));
                }
                Err(e) => {
                    crate::log_line(format_args!("[recording] one that was cut short cannot be used: {e}"));
                    self.drop_empty(&l.video.id, &l.video.file);
                }
            }
        }
    }

    /// Cuts a clip into "Clips" beside the recordings. Its markers and its place in the match come along.
    pub fn cut(&self, id: &str, from: f64, to: f64) -> Result<Video, String> {
        let source = self.library.get(id)?;
        let folder = self.folder().join("Clips");
        std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
        let name = source.file.file_stem().map_or_else(|| "Clip".into(), |s| s.to_string_lossy().into_owned());
        let file = free_name(&folder, &format!("{name} clip"));
        let (start, end) = mp4::cut(&source.file, &file, from, to)?;
        let clip = self.library.add(Video {
            id: String::new(),
            kind: Kind::Clip,
            file,
            started_at: source.started_at + (start * 1000.0) as u64,
            duration_s: Some(end - start),
            clock: source.clock.iter().map(|(video, clock)| (video - start, *clock)).collect(),
            markers: source.markers.iter().filter(|m| (start..=end).contains(&m.at)).map(|m| Marker { at: m.at - start, ..*m }).collect(),
            keep: false,
            hidden: Vec::new(),
            ..source
        })?;
        (self.changed)();
        Ok(clip)
    }

    /// Adds a video of the user's own. Programs write the file until the end of the recording, so its
    /// date minus its length is when it began.
    pub fn add_file(&self, file: PathBuf) -> Result<Video, String> {
        if let Some(known) = self.library.list(Limits::default()).into_iter().find(|l| l.video.file == file) {
            return Ok(known.video);
        }
        let duration = mp4::info(&file).map_err(|e| format!("This video cannot be added: {e}."))?;
        let written = std::fs::metadata(&file).and_then(|m| m.modified()).map_err(|e| e.to_string())?;
        let written = written.duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_millis() as u64;
        let video = self.library.add(Video {
            id: String::new(),
            kind: Kind::Added,
            file,
            match_id: None,
            hero_key: None,
            match_mode: None,
            started_at: written.saturating_sub((duration * 1000.0) as u64),
            duration_s: Some(duration),
            clock: Vec::new(),
            shift_s: None,
            markers: Vec::new(),
            keep: false,
            hidden: Vec::new(),
        })?;
        (self.changed)();
        Ok(video)
    }
}

/// Bytes free on the drive of `folder`.
#[cfg(windows)]
fn free_space(folder: &Path) -> Option<u64> {
    use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let mut free = 0;
    // SAFETY: the path is read during the call, the result written to a local.
    unsafe { GetDiskFreeSpaceExW(&windows::core::HSTRING::from(folder), Some(&mut free), None, None) }.ok()?;
    Some(free)
}

#[cfg(not(windows))]
fn free_space(folder: &Path) -> Option<u64> {
    let out = std::process::Command::new("df").args(["-Pk", "--"]).arg(folder).output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    text.lines().nth(1)?.split_whitespace().nth(3)?.parse::<u64>().ok().map(|kb| kb * 1024)
}

#[cfg(not(any(windows, target_os = "linux")))]
fn record(_: &Path, _: &Options, _: isize, _: u32, _: &AtomicBool, _: impl FnOnce(Instant)) -> Result<Summary, String> {
    Err("recording is not available on this system".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn score_lines_become_markers() {
        assert_eq!(parse_score("12/23 [PanoramaScript] [DeadlockStats] kda 754 7/3/12"), Some([7, 3, 12]));
        assert_eq!(parse_score("[DeadlockStats] kda 754 7/3"), None);
        assert_eq!(parse_score("[DeadlockStats] souls 754 7/3/12"), None);
        // The first score only says where the match stands.
        assert!(score_markers(None, [7, 3, 12]).is_empty());
        assert_eq!(score_markers(Some([7, 3, 12]), [8, 3, 13]), [MarkerKind::Kill, MarkerKind::Assist]);
        assert_eq!(score_markers(Some([7, 3, 12]), [7, 4, 12]), [MarkerKind::Death]);
        assert!(score_markers(Some([7, 3, 12]), [0, 0, 0]).is_empty());
    }

    #[test]
    fn a_cut_short_recording_on_a_missing_drive_stays_listed() {
        let dir = std::env::temp_dir().join(format!("deadlock-stats-repair-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("here")).unwrap();
        let recorder = Recorder::new(&dir, dir.clone(), RecordingSettings::default(), || {});
        for file in [dir.join("here/gone.mp4"), dir.join("unplugged/match.mp4")] {
            recorder.library.add(Video {
                id: String::new(),
                kind: Kind::Recording,
                file,
                match_id: None,
                hero_key: None,
                match_mode: None,
                started_at: now_ms(),
                duration_s: None,
                clock: Vec::new(),
                shift_s: None,
                markers: Vec::new(),
                keep: false,
                hidden: Vec::new(),
            }).unwrap();
        }
        recorder.repair();
        let left: Vec<_> = recorder.library.list(Limits::default()).into_iter().map(|l| l.video.file).collect();
        assert_eq!(left, [dir.join("unplugged/match.mp4")]);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn settings_from_a_file_are_made_usable() {
        let s: RecordingSettings = serde_json::from_str(r#"{"enabled":true,"fps":144,"mbit":900,"limits":{"count":0,"days":14},"folder":" "}"#).unwrap();
        let s = s.checked();
        assert_eq!((s.fps, s.mbit, s.folder), (60, 50, None));
        assert_eq!(s.limits, Limits { count: None, days: Some(14), gigabytes: None });
        assert_eq!(s.hotkey_mark, DEFAULT_MARK_HOTKEY);
        assert!(!RecordingSettings::default().enabled);
    }
}
