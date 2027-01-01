pub mod api;
pub mod apikey;
pub mod autoload;
pub mod autostart;
pub mod background;
pub mod board;
pub mod buildlog;
pub mod buildmod;
pub mod hotkeys;
pub mod instance;
pub mod clipboard;
pub mod gameinfo;
pub mod github;
pub mod heronames;
pub mod launchoptions;
pub mod overlay;
pub mod log;
pub mod logfile;
pub mod matchcache;
pub mod matchend;
pub mod matches;
pub mod mpo;
pub mod recording;
pub mod roster;
pub mod salts;
pub mod settings;
pub mod souls;
pub mod statcache;
pub mod steam;
mod uninstall;

use api::{ApiClient, ApiError};
use autoload::AutoLoad;
use buildmod::{ModState, ModStatus};
use log::state::GameState;
use log::watcher::EndedMatch;
use buildlog::{BuildLog, RecommendedBuild};
use matches::{LocalMatch, LocalMatches};
use roster::{LiveRoster, RosterService};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::{Mutex, RwLock};

/// Writes a diagnostic line with the time to stderr and to the app's log file (`logfile`).
/// Unlike `eprintln!` it never panics, which matters when stderr is a closed pipe (app
/// outliving the terminal that started it).
pub fn log_line(args: std::fmt::Arguments<'_>) {
    use std::io::Write;
    let line = args.to_string();
    let stamp = logfile::now_stamp();
    let _ = writeln!(std::io::stderr(), "{stamp} {line}");
    logfile::write(&line, &stamp);
}

/// `force_refetch` is limited to 1 request per hour per IP (10 per hour for everyone).
const FORCE_REFETCH_EVERY: Duration = Duration::from_secs(3600);
/// Steam profile refreshes are limited to 3 per minute and 15 per hour per IP.
const PROFILE_REFRESH_EVERY: Duration = Duration::from_secs(300);

pub struct AppState {
    api: Arc<ApiClient>,
    roster: Arc<RosterService>,
    local_matches: Arc<LocalMatches>,
    build_log: Arc<BuildLog>,
    report_matches: Arc<AtomicBool>,
    show_live: Arc<AtomicBool>,
    last_force_refetch: Mutex<Option<Instant>>,
    last_profile_refresh: Mutex<Option<Instant>>,
    game_path: Arc<RwLock<Option<PathBuf>>>,
    game_state: Arc<RwLock<GameState>>,
    config_dir: PathBuf,
    autoload: Arc<AutoLoad>,
    board: Arc<board::BoardStore>,
    auto_overlay: Arc<overlay::AutoOverlay>,
    github: github::Github,
    /// Last known state of the build loader mod; scanning the addons folder takes a moment.
    build_mod: Arc<std::sync::Mutex<ModStatus>>,
    recorder: Arc<recording::Recorder>,
    hotkeys: hotkeys::Hotkeys,
    /// How the hotkeys went when they were last registered.
    hotkey_status: std::sync::Mutex<Vec<hotkeys::HotkeyStatus>>,
}

#[tauri::command]
async fn api_get(app: AppHandle, state: State<'_, AppState>, path: String) -> Result<tauri::ipc::Response, ApiError> {
    let text = state.api.get_for_page(&path).await?;
    // The match list then does not wait for the next report to show the match as processed.
    if let Some(id) = matchcache::match_id_of(&path) && state.local_matches.has_arrived(id).await {
        emit_local_matches(app, state.local_matches.clone());
    }
    Ok(tauri::ipc::Response::new(text.to_string()))
}

#[tauri::command]
async fn preload(state: State<'_, AppState>, paths: Vec<String>) -> Result<(), ()> {
    state.api.preload(&paths).await;
    Ok(())
}

#[tauri::command]
async fn kept_board(state: State<'_, AppState>, path: String) -> Result<Option<statcache::KeptBoard>, ()> {
    Ok(state.api.kept_board(path).await)
}

#[tauri::command]
async fn get_game_state(state: State<'_, AppState>) -> Result<GameState, ()> {
    Ok(state.game_state.read().await.clone())
}

#[tauri::command]
async fn get_live_roster(state: State<'_, AppState>) -> Result<LiveRoster, ()> {
    Ok(state.roster.live().await)
}

/// The enemy team as the build loader mod read it from the game's top bar.
#[tauri::command]
fn get_mod_team(state: State<'_, AppState>) -> autoload::ModTeam {
    state.autoload.team()
}

/// How far the last build of this match is on its way into the game.
#[tauri::command]
fn get_build_load(state: State<'_, AppState>) -> autoload::LoadStatus {
    state.autoload.status()
}

/// "Load in game": the build loader mod puts this build into the shop, now or once the shop opens.
#[tauri::command]
fn load_build(state: State<'_, AppState>, id: String, text: String) -> Result<(), String> {
    check_clipboard_text(&text)?;
    if state.build_mod.lock().expect("lock").state != ModState::Installed {
        return Err("The in-game mod is missing or outdated.".into());
    }
    if !state.autoload.in_match() {
        return Err("Builds are loaded during a match.".into());
    }
    state.autoload.order(id, text);
    Ok(())
}

/// Everyone's souls, level and K/D/A in the running match, from the build loader mod.
#[tauri::command]
fn get_live_board(state: State<'_, AppState>) -> Option<board::LiveBoard> {
    state.board.get()
}

#[tauri::command]
async fn refresh_live_roster(state: State<'_, AppState>) -> Result<(), ()> {
    state.roster.request_refresh().await;
    Ok(())
}

#[tauri::command]
async fn local_matches(state: State<'_, AppState>) -> Result<Vec<LocalMatch>, ()> {
    Ok(state.local_matches.list().await)
}

/// The build recommended in a match of the user's, if the app was running then (`buildlog`).
#[tauri::command]
fn recommended_build(state: State<'_, AppState>, match_id: u64) -> Option<RecommendedBuild> {
    state.build_log.get(match_id)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileRefresh {
    /// False when the history was synced with Steam less than an hour ago.
    history_synced: bool,
    /// Minutes until the history can be synced with Steam again.
    history_wait_min: Option<u64>,
}

/// Loads a player's profile again past every cache: Steam name and avatar (deadlock-api.com
/// asks Steam), rank, hero stats, mates and the match history, which deadlock-api.com
/// fetches from Steam again at most once an hour. The answers are stored under the paths
/// the Profile page requests, so its next requests see them.
#[tauri::command]
async fn refresh_profile(state: State<'_, AppState>, account_id: u32) -> Result<ProfileRefresh, ApiError> {
    {
        let mut last = state.last_profile_refresh.lock().await;
        if let Some(at) = *last
            && at.elapsed() < PROFILE_REFRESH_EVERY
        {
            let wait = PROFILE_REFRESH_EVERY.saturating_sub(at.elapsed());
            return Err(ApiError {
                status: Some(429),
                message: format!("Refreshed a moment ago. Try again in {} min.", wait.as_secs().div_ceil(60)),
                retry_after_s: Some(wait.as_secs()),
            });
        }
        *last = Some(Instant::now());
    }

    let api = &state.api;
    let steam = format!("/v1/players/steam?account_ids={account_id}");
    let rank = format!("/v1/players/{account_id}/rank");
    let heroes = format!("/v1/players/hero-stats?account_ids={account_id}");
    let mates = format!("/v1/players/{account_id}/mate-stats");
    let steam_refresh = format!("{steam}&refresh=true");
    let (a, b, c, d) = tokio::join!(
        api.get_fresh(&steam_refresh, &steam),
        api.get_fresh(&rank, &rank),
        api.get_fresh(&heroes, &heroes),
        api.get_fresh(&mates, &mates),
    );
    if let Some(error) = [&a, &b, &c, &d].into_iter().find_map(|r| r.as_ref().err()) {
        // Offline: nothing was asked of Steam, so the next try need not wait.
        if [&a, &b, &c, &d].into_iter().all(|r| r.as_ref().is_err_and(|e| e.status.is_none())) {
            *state.last_profile_refresh.lock().await = None;
        }
        return Err(error.clone());
    }

    let history = format!("/v1/players/{account_id}/match-history");
    let wait = {
        let mut last = state.last_force_refetch.lock().await;
        match *last {
            Some(at) if at.elapsed() < FORCE_REFETCH_EVERY => Some(FORCE_REFETCH_EVERY.saturating_sub(at.elapsed())),
            _ => {
                *last = Some(Instant::now());
                None
            }
        }
    };
    let synced = wait.is_none();
    let fetch = if synced { format!("{history}?force_refetch=true") } else { history.clone() };
    if let Err(error) = state.api.get_fresh(&fetch, &history).await {
        if synced && error.status.is_none() {
            *state.last_force_refetch.lock().await = None;
        }
        return Err(error);
    }
    Ok(ProfileRefresh {
        history_synced: synced,
        history_wait_min: wait.map(|w| w.as_secs().div_ceil(60)),
    })
}

/// Opens the player's Steam community page in the default browser. The URL is built
/// here from the numeric id, so no caller-supplied URL is ever opened.
#[tauri::command]
fn open_steam_profile(account_id: u32) -> Result<(), String> {
    let url = format!("https://steamcommunity.com/profiles/{}", u64::from(account_id) + steam::STEAM_ID64_BASE);
    open_url(&url).map_err(|e| e.to_string())
}

/// Opens a GitHub profile. Only GitHub user names pass, so no caller-supplied URL is
/// ever opened.
#[tauri::command]
fn open_github(login: String) -> Result<(), String> {
    if !is_github_login(&login) {
        return Err("not a GitHub user name".into());
    }
    open_url(&format!("https://github.com/{login}")).map_err(|e| e.to_string())
}

/// Opens a team member's Ko-fi page. Only a plain name passes, so no caller-supplied URL is ever opened.
#[tauri::command]
fn open_kofi(name: String) -> Result<(), String> {
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return Err("not a Ko-fi name".into());
    }
    open_url(&format!("https://ko-fi.com/{name}")).map_err(|e| e.to_string())
}

/// Opens the project's website, Discord server or GitHub organization. The page only names one of them, so no
/// caller-supplied URL is ever opened.
#[tauri::command]
fn open_project_page(page: ProjectPage) -> Result<(), String> {
    let url = match page {
        ProjectPage::Website => "https://deadlockstats.app",
        ProjectPage::Discord => "https://discord.gg/Wf2VBpGdZR",
        ProjectPage::Github => "https://github.com/deadlock-stats",
    };
    open_url(url).map_err(|e| e.to_string())
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
enum ProjectPage {
    Website,
    Discord,
    Github,
}

/// A public GitHub profile (name, avatar, bio) for the team dialog.
#[tauri::command]
async fn github_user(state: State<'_, AppState>, login: String) -> Result<github::GithubUser, String> {
    if !is_github_login(&login) {
        return Err("not a GitHub user name".into());
    }
    state.github.user(&state.api.http, &login).await
}

/// GitHub user names: 1 to 39 letters, digits or single hyphens, not at either end.
fn is_github_login(login: &str) -> bool {
    !login.is_empty()
        && login.len() <= 39
        && login.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        && !login.starts_with('-')
        && !login.ends_with('-')
        && !login.contains("--")
}

/// Starts a program without waiting for it. On Linux and macOS a finished program stays in the process
/// list until its parent asks for the result, and a leftover "steam" would look like Steam still runs.
pub(crate) fn start(command: &mut std::process::Command) -> std::io::Result<()> {
    let child = command.spawn()?;
    #[cfg(unix)]
    std::thread::spawn(move || {
        let mut child = child;
        let _ = child.wait();
    });
    #[cfg(not(unix))]
    drop(child);
    Ok(())
}

#[cfg(windows)]
fn open_url(url: &str) -> std::io::Result<()> {
    // explorer.exe hands URLs to the default browser; its exit code is always 1.
    start(std::process::Command::new("explorer").arg(url))
}

#[cfg(target_os = "macos")]
fn open_url(url: &str) -> std::io::Result<()> {
    start(std::process::Command::new("open").arg(url))
}

#[cfg(all(unix, not(target_os = "macos")))]
fn open_url(url: &str) -> std::io::Result<()> {
    start(std::process::Command::new("xdg-open").arg(url))
}

/// Puts text on the clipboard. Done here, not in the page: the overlay never takes focus,
/// and the browser clipboard API refuses to write from an unfocused page.
#[tauri::command]
async fn copy_text(text: String) -> Result<(), String> {
    check_clipboard_text(&text)?;
    clipboard::write(&text).map_err(|e| {
        log_line(format_args!("[clipboard] copying: {e}"));
        e.to_string()
    })
}

/// Build codes and IDs only: plain ASCII keeps every clipboard tool happy.
fn check_clipboard_text(text: &str) -> Result<(), String> {
    if text.len() > 64 * 1024 || !text.is_ascii() {
        return Err("Only short ASCII text can be copied".into());
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SettingsView {
    game_path: Option<String>,
    detected_game_path: Option<String>,
    effective_game_path: Option<String>,
    console_log_path: Option<String>,
    console_log_exists: bool,
    /// Where the API key comes from; the key itself stays in the backend.
    api_key: Option<apikey::KeySource>,
    report_matches: bool,
    build_mod: ModStatus,
    auto_load: bool,
    auto_overlay: bool,
    /// Deadlock runs in exclusive full screen, which hides the overlay.
    game_fullscreen: bool,
    /// Whether Windows' multiplane overlays are off; None outside Windows.
    mpo: Option<mpo::MpoView>,
    autostart: bool,
    auto_update: bool,
    setup_done: bool,
    /// Closing the window leaves the app running in the tray.
    background: bool,
    show_live: bool,
    hotkey_overlay: String,
    hotkey_overlay_close: String,
    hotkeys: Vec<hotkeys::HotkeyStatus>,
    recording: recording::RecordingSettings,
    /// Where recordings go right now.
    recording_folder: String,
    /// The app was installed and can remove itself.
    can_uninstall: bool,
}

fn console_log(stored: &settings::Settings) -> Option<PathBuf> {
    settings::effective_game_path(stored).as_deref().map(log::watcher::console_log_path)
}

fn settings_view(state: &AppState) -> SettingsView {
    let stored = settings::load(&state.config_dir);
    let effective = settings::effective_game_path(&stored);
    let log_path = console_log(&stored);
    let game_fullscreen = effective.as_deref().is_some_and(overlay::game_fullscreen);
    SettingsView {
        game_path: stored.game_path.clone(),
        detected_game_path: steam::detect_game_path().map(|p| p.display().to_string()),
        effective_game_path: effective.map(|p| p.display().to_string()),
        console_log_exists: log_path.as_deref().is_some_and(|p| p.is_file()),
        console_log_path: log_path.map(|p| p.display().to_string()),
        api_key: apikey::load(&state.config_dir).map(|(_, source)| source),
        report_matches: stored.report_matches(),
        build_mod: state.build_mod.lock().expect("lock").clone(),
        auto_load: stored.auto_load(),
        auto_overlay: stored.auto_overlay(),
        game_fullscreen,
        mpo: mpo::view(stored.mpo),
        autostart: autostart::is_enabled(),
        auto_update: stored.auto_update,
        setup_done: stored.setup_done,
        background: stored.background,
        show_live: stored.show_live(),
        hotkey_overlay: stored.hotkey_overlay.unwrap_or_else(|| hotkeys::DEFAULT_OVERLAY_TOGGLE.into()),
        hotkey_overlay_close: stored.hotkey_overlay_close.unwrap_or_else(|| hotkeys::DEFAULT_OVERLAY_CLOSE.into()),
        hotkeys: state.hotkey_status.lock().expect("lock").clone(),
        recording: state.recorder.settings(),
        recording_folder: state.recorder.folder().display().to_string(),
        can_uninstall: uninstall::uninstaller().is_some(),
    }
}

/// Registers the hotkeys from the settings, replacing the ones registered before.
fn register_hotkeys(
    app: &AppHandle,
    keys: &hotkeys::Hotkeys,
    overlay: Arc<overlay::AutoOverlay>,
    recorder: Arc<recording::Recorder>,
    stored: &settings::Settings,
) -> Vec<hotkeys::HotkeyStatus> {
    let handle = app.clone();
    let status = keys.set(&stored.hotkeys(), move |id| {
        if id == hotkeys::OVERLAY_TOGGLE {
            overlay.on_fold_hotkey(&handle);
        } else if id == hotkeys::OVERLAY_CLOSE {
            overlay.on_close_hotkey(&handle);
        } else if id == hotkeys::RECORDING_MARK {
            recorder.mark();
        }
    });
    for failed in status.iter().filter(|s| s.error.is_some()) {
        crate::log_line(format_args!("[hotkeys] {}: {}", failed.combo, failed.error.as_deref().unwrap_or("")));
    }
    status
}

/// Changes one of the overlay's hotkeys (`id` as in `hotkeys`); an empty `combo` turns it off.
#[tauri::command]
async fn set_hotkey(app: AppHandle, state: State<'_, AppState>, id: u32, combo: String) -> Result<SettingsView, String> {
    let combo = combo.trim().to_string();
    if !combo.is_empty() {
        hotkeys::parse(&combo)?;
    }
    let stored = settings::update(&state.config_dir, |s| match id {
        hotkeys::OVERLAY_CLOSE => s.hotkey_overlay_close = Some(combo.clone()),
        _ => s.hotkey_overlay = Some(combo.clone()),
    })?;
    let status = register_hotkeys(&app, &state.hotkeys, state.auto_overlay.clone(), state.recorder.clone(), &stored);
    *state.hotkey_status.lock().expect("lock") = status;
    // An open overlay shows the hotkey in its title bar.
    let _ = app.emit("settings-changed", ());
    Ok(settings_view(&state))
}

#[tauri::command]
async fn get_settings(state: State<'_, AppState>) -> Result<SettingsView, ()> {
    refresh_build_mod(&state).await;
    Ok(settings_view(&state))
}

async fn refresh_build_mod(state: &AppState) -> ModStatus {
    let game = state.game_path.read().await.clone();
    let status = buildmod::status(game.as_deref());
    *state.build_mod.lock().expect("lock") = status.clone();
    status
}

/// Installs or updates the build loader mod in game/citadel/addons.
#[tauri::command]
async fn install_build_mod(state: State<'_, AppState>) -> Result<SettingsView, String> {
    let game = state.game_path.read().await.clone().ok_or("Deadlock was not found. Set the game folder first.")?;
    let status = buildmod::install(&game, state.autoload.auto())?;
    *state.build_mod.lock().expect("lock") = status;
    Ok(settings_view(&state))
}

#[tauri::command]
async fn remove_build_mod(state: State<'_, AppState>) -> Result<SettingsView, String> {
    let game = state.game_path.read().await.clone().ok_or("Deadlock was not found.")?;
    let status = buildmod::remove(&game)?;
    *state.build_mod.lock().expect("lock") = status;
    Ok(settings_view(&state))
}

/// Removes the in-game mod and the app (the player's confirmed click); `delete_data` takes the settings along.
#[tauri::command]
async fn uninstall_app(app: AppHandle, state: State<'_, AppState>, delete_data: bool) -> Result<(), String> {
    let uninstaller = uninstall::uninstaller().ok_or("The uninstaller was not found. Use Windows' list of installed apps.")?;
    if tauri::async_runtime::spawn_blocking(launchoptions::game_running).await.map_err(|e| e.to_string())? {
        return Err("Close Deadlock first.".into());
    }
    if let Some(game) = state.game_path.read().await.clone() {
        *state.build_mod.lock().expect("lock") = buildmod::remove(&game)?;
    }
    uninstall::start(&uninstaller, delete_data).map_err(|e| format!("The uninstaller did not start: {e}"))?;
    log_line(format_args!("[app] uninstalling, settings {}", if delete_data { "deleted" } else { "kept" }));
    app.exit(0);
    Ok(())
}

/// Adds `Game citadel/addons` to gameinfo.gi so Deadlock loads mods again (the player's click).
#[tauri::command]
async fn enable_addons(state: State<'_, AppState>) -> Result<SettingsView, String> {
    let game = state.game_path.read().await.clone().ok_or("Deadlock was not found. Set the game folder first.")?;
    let backups = state.config_dir.join("backups");
    tauri::async_runtime::spawn_blocking(move || gameinfo::enable_addons(&game, &backups))
        .await
        .map_err(|e| e.to_string())??;
    refresh_build_mod(&state).await;
    Ok(settings_view(&state))
}

#[tauri::command]
async fn set_auto_load(app: AppHandle, state: State<'_, AppState>, enabled: bool) -> Result<SettingsView, String> {
    settings::update(&state.config_dir, |s| s.auto_load = Some(enabled))?;
    state.autoload.set_auto(enabled);
    let _ = app.emit("settings-changed", ());
    // It works at once with the mod the game has loaded. The mod's shop button is only there while
    // this is off, so the installed copy changes too: now, or once Deadlock is closed (`buildmod::keep_current`).
    if let Some(game) = state.game_path.read().await.clone() {
        let result = tauri::async_runtime::spawn_blocking(move || buildmod::update_while_closed(&game, enabled))
            .await
            .map_err(|e| e.to_string())?;
        match result {
            Ok((status, _)) => *state.build_mod.lock().expect("lock") = status,
            Err(error) => crate::log_line(format_args!("[buildmod] update after the setting changed: {error}")),
        }
    }
    Ok(settings_view(&state))
}

#[tauri::command]
async fn set_auto_overlay(state: State<'_, AppState>, enabled: bool) -> Result<SettingsView, String> {
    settings::update(&state.config_dir, |s| s.auto_overlay = Some(enabled))?;
    state.auto_overlay.set_enabled(enabled);
    Ok(settings_view(&state))
}

/// Deadlock's Steam launch options for the account that plays it (`launchoptions`).
#[tauri::command]
async fn get_launch_options(state: State<'_, AppState>) -> Result<launchoptions::LaunchStatus, String> {
    let played = state.game_state.read().await.local_account_id;
    let log = console_log(&settings::load(&state.config_dir));
    tauri::async_runtime::spawn_blocking(move || launchoptions::status(played, log.as_deref())).await.map_err(|e| e.to_string())
}

/// Adds `-condebug` to Deadlock's Steam launch options: closes Deadlock (only with
/// `close_game`, which the player confirmed) and Steam, backs up and changes the file, starts
/// Steam again.
#[tauri::command]
async fn add_condebug(state: State<'_, AppState>, close_game: bool) -> Result<launchoptions::LaunchStatus, String> {
    let played = state.game_state.read().await.local_account_id;
    let log = console_log(&settings::load(&state.config_dir));
    let backups = state.config_dir.join("backups");
    tauri::async_runtime::spawn_blocking(move || launchoptions::add_condebug(played, log.as_deref(), close_game, &backups))
        .await
        .map_err(|e| e.to_string())?
}

/// The live build: `text` for the build loader mod, kept only while the mod is installed (it goes
/// on the clipboard when the mod asks for it, see `autoload`), and `build` for the match details
/// afterwards, with or without the mod.
#[tauri::command]
async fn offer_live_build(state: State<'_, AppState>, id: String, text: String, build: RecommendedBuild) -> Result<bool, String> {
    let account_id = state.game_state.read().await.local_account_id;
    let enemies = build.enemy_ids.len();
    state.build_log.recommend(RecommendedBuild { account_id, loaded: false, ..build });
    let installed = matches!(state.build_mod.lock().expect("lock").state, ModState::Installed | ModState::Outdated);
    if !installed {
        crate::log_line(format_args!("[autoload] build not kept: the build loader mod is not installed"));
        return Ok(false);
    }
    check_clipboard_text(&text)?;
    state.autoload.offer(id, text, enemies);
    Ok(true)
}

#[tauri::command]
async fn set_game_path(state: State<'_, AppState>, path: Option<String>) -> Result<SettingsView, String> {
    let path = path
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .map(|p| steam::game_dir_near(std::path::Path::new(&p)).map(|dir| dir.display().to_string()).ok_or_else(|| format!("Deadlock is not in this folder: {p}")))
        .transpose()?;
    let new_settings = settings::update(&state.config_dir, |s| s.game_path = path)?;
    *state.game_path.write().await = settings::effective_game_path(&new_settings);
    refresh_build_mod(&state).await;
    Ok(settings_view(&state))
}

/// Starts Deadlock Stats at sign-in (minimized), or stops doing so.
#[tauri::command]
async fn set_autostart(state: State<'_, AppState>, enabled: bool) -> Result<SettingsView, String> {
    autostart::set_enabled(enabled).map_err(|e| format!("Could not change the autostart entry: {e}"))?;
    Ok(settings_view(&state))
}

/// Saves the user's deadlock-api.com key once the API accepts it, or removes it with `None`.
#[tauri::command]
async fn set_api_key(state: State<'_, AppState>, key: Option<String>) -> Result<SettingsView, String> {
    match key {
        Some(input) => {
            let key = apikey::clean(&input)?;
            state.api.check_api_key(&key).await?;
            apikey::save(&state.config_dir, &key).map_err(|e| format!("Could not save the key: {e}"))?;
        }
        None => apikey::remove(&state.config_dir).map_err(|e| format!("Could not remove the key: {e}"))?,
    }
    state.api.set_api_key(apikey::load(&state.config_dir).map(|(key, _)| key).as_deref());
    Ok(settings_view(&state))
}

#[tauri::command]
async fn set_auto_update(state: State<'_, AppState>, enabled: bool) -> Result<SettingsView, String> {
    settings::update(&state.config_dir, |s| s.auto_update = enabled)?;
    Ok(settings_view(&state))
}

/// Whether closing the window leaves the app running in the tray (Windows only).
#[tauri::command]
async fn set_background(app: AppHandle, state: State<'_, AppState>, enabled: bool) -> Result<SettingsView, String> {
    #[cfg(windows)]
    {
        let (report, done) = std::sync::mpsc::channel();
        let handle = app.clone();
        // The tray icon belongs to the thread that handles its clicks.
        app.run_on_main_thread(move || drop(report.send(background::set(&handle, enabled)))).map_err(|e| e.to_string())?;
        tauri::async_runtime::spawn_blocking(move || done.recv()).await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())??;
        settings::update(&state.config_dir, |s| s.background = enabled)?;
    }
    #[cfg(not(windows))]
    let _ = (app, enabled);
    Ok(settings_view(&state))
}

/// The page asks to stay loaded, also behind a closed window, while it downloads an update.
#[tauri::command]
fn hold_page(on: bool) {
    #[cfg(windows)]
    background::hold(on);
    #[cfg(not(windows))]
    let _ = on;
}

#[tauri::command]
async fn set_show_live(state: State<'_, AppState>, enabled: bool) -> Result<SettingsView, String> {
    settings::update(&state.config_dir, |s| s.show_live = Some(enabled))?;
    state.show_live.store(enabled, Ordering::Relaxed);
    Ok(settings_view(&state))
}

/// Whether the new `version` found at the start is to be installed without a click. A yes is
/// noted, so each version gets one try.
#[tauri::command]
async fn begin_auto_update(state: State<'_, AppState>, version: String) -> Result<bool, String> {
    let stored = settings::load(&state.config_dir);
    if !stored.auto_update {
        return Ok(false);
    }
    let game_running = tauri::async_runtime::spawn_blocking(launchoptions::game_running).await.map_err(|e| e.to_string())?;
    let install = stored.may_auto_update(&version, game_running);
    if install {
        settings::update(&state.config_dir, |s| s.auto_update_tried = Some(version.clone()))?;
    }
    let result = if install { "installing" } else if game_running { "left for later, Deadlock runs" } else { "left to the user, tried before" };
    crate::log_line(format_args!("[update] {version} at the start -> {result}"));
    Ok(install)
}

/// The first-start setup is done (or skipped) and is not shown again.
#[tauri::command]
async fn finish_setup(state: State<'_, AppState>) -> Result<SettingsView, String> {
    settings::update(&state.config_dir, |s| s.setup_done = true)?;
    Ok(settings_view(&state))
}

#[tauri::command]
async fn set_report_matches(state: State<'_, AppState>, enabled: bool) -> Result<SettingsView, String> {
    settings::update(&state.config_dir, |s| s.report_matches = Some(enabled))?;
    state.report_matches.store(enabled, Ordering::Relaxed);
    Ok(settings_view(&state))
}

/// Opens the overlay by hand (see `overlay`); it then stays after the match.
#[tauri::command]
async fn open_overlay(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    state.auto_overlay.open_by_hand(&app)
}

#[tauri::command]
fn get_recorder_state(state: State<'_, AppState>) -> recording::RecorderState {
    state.recorder.state()
}

#[tauri::command]
async fn list_recordings(state: State<'_, AppState>) -> Result<Vec<recording::library::Listed>, ()> {
    Ok(state.recorder.library.list(state.recorder.settings().limits))
}

/// Keeps the picture the page took of a video, for the list.
#[tauri::command]
async fn save_recording_picture(state: State<'_, AppState>, id: String, jpeg: Vec<u8>) -> Result<(), String> {
    state.recorder.library.set_picture(&id, &jpeg)
}

/// What these limits would delete right now.
#[tauri::command]
async fn recording_cleanup(state: State<'_, AppState>, limits: recording::library::Limits) -> Result<recording::library::Cleanup, ()> {
    Ok(state.recorder.library.preview(limits))
}

/// Saves the recording settings and applies them, the limits included: the page asks first when they
/// would delete something.
#[tauri::command]
async fn set_recording_settings(app: AppHandle, state: State<'_, AppState>, settings: recording::RecordingSettings) -> Result<SettingsView, String> {
    let settings = settings.checked();
    if !settings.hotkey_mark.is_empty() {
        hotkeys::parse(&settings.hotkey_mark)?;
    }
    if let Some(folder) = &settings.folder
        && !std::path::Path::new(folder).is_dir()
    {
        return Err("This folder does not exist.".into());
    }
    let old = state.recorder.settings();
    let settings = if settings.enabled && !old.enabled { settings.with_first_limit(state.recorder.library.has_recordings()) } else { settings };
    let stored = settings::update(&state.config_dir, |s| s.recording = settings.clone())?;
    if (old.enabled, &old.hotkey_mark) != (settings.enabled, &settings.hotkey_mark) {
        let status = register_hotkeys(&app, &state.hotkeys, state.auto_overlay.clone(), state.recorder.clone(), &stored);
        *state.hotkey_status.lock().expect("lock") = status;
    }
    let limits = settings.limits;
    state.recorder.set_settings(settings);
    if limits != old.limits {
        state.recorder.library.clean_up(limits);
        let _ = app.emit("recorder-state", state.recorder.state());
    }
    Ok(settings_view(&state))
}

fn main_window(app: &AppHandle) -> isize {
    #[cfg(windows)]
    if let Some(Ok(window)) = app.get_webview_window("main").map(|w| w.hwnd()) {
        return window.0 as isize;
    }
    let _ = app;
    0
}

/// Turns Windows' multiplane overlays off or on again (the user's click; Windows asks for permission).
#[tauri::command]
async fn set_mpo_off(app: AppHandle, state: State<'_, AppState>, enabled: bool) -> Result<SettingsView, String> {
    let owner = main_window(&app);
    let last = settings::load(&state.config_dir).mpo;
    let change = tauri::async_runtime::spawn_blocking(move || mpo::set(owner, last, enabled))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("Could not change the Windows setting: {e}"))?;
    if change.is_some() {
        log_line(format_args!("[mpo] turned {} from Settings", if enabled { "off" } else { "on" }));
        settings::update(&state.config_dir, |s| s.mpo = change)?;
    }
    Ok(settings_view(&state))
}

/// Lets the user choose a folder; None when they cancelled.
#[tauri::command]
async fn pick_folder(app: AppHandle) -> Result<Option<String>, String> {
    Ok(recording::pick::ask(main_window(&app), true)?.map(|p| p.display().to_string()))
}

/// Lets the user choose a video of their own and adds it; None when they cancelled.
#[tauri::command]
async fn add_recording(app: AppHandle, state: State<'_, AppState>) -> Result<Option<recording::library::Video>, String> {
    recording::pick::ask(main_window(&app), false)?.map(|file| state.recorder.add_file(file)).transpose()
}

/// What the page may change about a video.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecordingChange {
    keep: Option<bool>,
    match_id: Option<u64>,
    shift_s: Option<f64>,
    markers: Option<Vec<recording::library::Marker>>,
    hidden: Option<Vec<f64>>,
}

#[tauri::command]
async fn change_recording(state: State<'_, AppState>, id: String, change: RecordingChange) -> Result<recording::library::Video, String> {
    state.recorder.library.update(&id, |v| {
        v.keep = change.keep.unwrap_or(v.keep);
        v.match_id = change.match_id.or(v.match_id);
        v.shift_s = change.shift_s.or(v.shift_s);
        if let Some(markers) = change.markers {
            v.markers = markers;
        }
        if let Some(hidden) = change.hidden {
            v.hidden = hidden;
        }
    })
}

#[tauri::command]
async fn delete_recording(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.recorder.library.delete(&id)
}

#[tauri::command]
async fn cut_clip(state: State<'_, AppState>, id: String, from: f64, to: f64) -> Result<recording::library::Video, String> {
    state.recorder.cut(&id, from, to)
}

#[tauri::command]
async fn show_recording(state: State<'_, AppState>, id: String) -> Result<(), String> {
    recording::pick::reveal(&state.recorder.library.get(&id)?.file)
}

/// Opens a video of the library in the system's own player.
#[tauri::command]
async fn open_recording(state: State<'_, AppState>, id: String) -> Result<(), String> {
    recording::pick::open(&state.recorder.library.get(&id)?.file)
}

fn emit_local_matches(handle: AppHandle, store: Arc<LocalMatches>) {
    tauri::async_runtime::spawn(async move {
        let _ = handle.emit("local-matches", store.list().await);
    });
}

pub fn run() {
    #[cfg(windows)]
    let Some(instance) = instance::claim(autostart::started_by_system()) else { return };
    #[cfg(windows)]
    let running = instance.clone();
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .register_asynchronous_uri_scheme_protocol("recording", |context, request, responder| {
            let recorder = context.app_handle().try_state::<AppState>().map(|s| s.recorder.clone());
            // Reading from the disk must not hold up the window.
            tauri::async_runtime::spawn_blocking(move || {
                if let Some(recorder) = recorder {
                    responder.respond(recording::media::serve(&recorder.library, &request));
                }
            });
        })
        .setup(move |app| {
            #[cfg(windows)]
            {
                let handle = app.handle().clone();
                running.listen(move || background::open(&handle))?;
            }
            let config_dir = app.path().app_config_dir()?;
            // Before anything else creates the folder.
            let taken_over = settings::take_over_old_dir(&config_dir);
            if let Err(e) = logfile::open(&config_dir) {
                log_line(format_args!("[log] no log file -> {e}"));
            }
            log_line(format_args!("[app] Deadlock Stats {} started", app.package_info().version));
            match taken_over {
                Ok(true) => log_line(format_args!("[app] settings and matches taken over from the old folder")),
                Ok(false) => {}
                Err(e) => log_line(format_args!("[app] could not take over the old folder -> {e}")),
            }
            let stored = settings::load(&config_dir);
            #[cfg(windows)]
            if stored.background
                && let Err(error) = background::set(app.handle(), true)
            {
                log_line(format_args!("[app] no tray icon, closing ends the app -> {error}"));
            }
            #[cfg(windows)]
            let in_tray = background::is_on(app.handle());
            #[cfg(not(windows))]
            let in_tray = false;
            if autostart::started_by_system() {
                if in_tray {
                    #[cfg(windows)]
                    background::hide(app.handle());
                } else if let Some(window) = app.get_webview_window("main") {
                    let _ = window.minimize();
                }
            }
            let game_path = Arc::new(RwLock::new(settings::effective_game_path(&stored)));
            let game_state = Arc::new(RwLock::new(GameState::new()));
            let api = Arc::new(ApiClient::from_env().with_match_cache(config_dir.join("matches")).with_stat_cache(config_dir.join("stats")));
            api.set_api_key(apikey::load(&config_dir).map(|(key, _)| key).as_deref());
            let roster = Arc::new(RosterService::default());
            let local_matches = Arc::new(LocalMatches::load(&config_dir));
            let build_log = Arc::new(BuildLog::load(&config_dir));
            let report_matches = Arc::new(AtomicBool::new(stored.report_matches()));

            let show_live = Arc::new(AtomicBool::new(stored.show_live()));
            let state_show_live = show_live.clone();
            let was_in_match = AtomicBool::new(false);

            let auto_overlay = Arc::new(overlay::AutoOverlay::new(stored.auto_overlay(), config_dir.clone(), stored.overlay_position));
            let recorder_handle = app.handle().clone();
            let recorder_overlay = auto_overlay.clone();
            let videos = app.path().video_dir().or_else(|_| app.path().home_dir())?;
            let recorder = Arc::new_cyclic(|me: &std::sync::Weak<recording::Recorder>| {
                let me = me.clone();
                recording::Recorder::new(&config_dir, videos, stored.recording.clone(), move || {
                    let Some(recorder) = me.upgrade() else { return };
                    let state = recorder.state();
                    let hide = state.phase == recording::Phase::Recording && !recorder.settings().overlay_in_video;
                    recorder_overlay.set_hidden_from_video(&recorder_handle, hide);
                    let _ = recorder_handle.emit("recorder-state", state);
                })
            });
            let run_recorder = recorder.clone();
            std::thread::Builder::new().name("recorder".into()).spawn(move || run_recorder.run())?;
            let state_recorder = recorder.clone();
            let line_recorder = recorder.clone();
            let keys = hotkeys::Hotkeys::default();
            let hotkey_status = register_hotkeys(app.handle(), &keys, auto_overlay.clone(), recorder.clone(), &stored);
            let state_overlay = auto_overlay.clone();
            let perf_overlay = auto_overlay.clone();
            let autoload = Arc::new(AutoLoad::default());
            autoload.set_auto(stored.auto_load());
            let load_handle = app.handle().clone();
            autoload.on_status(move |status| {
                let _ = load_handle.emit("build-load", status);
            });
            let build_mod = Arc::new(std::sync::Mutex::new(buildmod::status(
                game_path.try_read().ok().and_then(|p| p.clone()).as_deref(),
            )));
            let mod_autoload = autoload.clone();
            tauri::async_runtime::spawn(buildmod::keep_current(game_path.clone(), build_mod.clone(), move || mod_autoload.auto()));
            let handle = app.handle().clone();
            let match_handle = app.handle().clone();
            let state_autoload = autoload.clone();
            let line_autoload = autoload.clone();
            let team_handle = app.handle().clone();
            let team_game = game_path.clone();
            let souls = Arc::new(souls::SoulsTracker::default());
            let state_souls = souls.clone();
            let board = Arc::new(board::BoardStore::default());
            let state_board = board.clone();
            let line_board = board.clone();
            let match_end = Arc::new(matchend::MatchEndTracker::default());
            let state_end = match_end.clone();
            let line_end = match_end.clone();
            let line_store = local_matches.clone();
            let line_roster = roster.clone();
            let match_store = local_matches.clone();
            let line_builds = build_log.clone();
            tauri::async_runtime::spawn(log::watcher::run(
                game_path.clone(),
                game_state.clone(),
                move |state| {
                    let _ = handle.emit("game-state", state);
                    let in_match = state.in_match();
                    if in_match && !was_in_match.swap(in_match, Ordering::Relaxed) && state_show_live.load(Ordering::Relaxed) {
                        let _ = handle.emit_to("main", "show-live", ());
                        #[cfg(windows)]
                        background::match_started(&handle);
                    }
                    was_in_match.store(in_match, Ordering::Relaxed);
                    state_autoload.set_in_match(in_match, state.match_id);
                    state_end.on_game_state(state);
                    state_overlay.on_game_state(&handle, in_match, state.loaded, state.match_id);
                    state_recorder.on_game_state(state);
                    if !in_match {
                        state_souls.reset();
                    }
                    if (!in_match || state_souls.on_match(state.match_id)) && state_board.set(None) {
                        let _ = handle.emit("live-board", None::<board::LiveBoard>);
                    }
                    if !in_match && state_autoload.on_match_over() {
                        let _ = handle.emit("mod-team", autoload::ModTeam::default());
                    }
                },
                move |ended: EndedMatch| {
                    let end = match_end.close(ended.match_id);
                    let store = match_store.clone();
                    let handle = match_handle.clone();
                    tauri::async_runtime::spawn(async move {
                        let entry = LocalMatch {
                            match_id: ended.match_id,
                            account_id: ended.account_id,
                            hero_key: ended.hero_key,
                            match_mode: ended.match_mode,
                            started_at: ended.started_at,
                            ended_at: ended.ended_at.unwrap_or_else(matches::now_s),
                            known: false,
                            reports: 0,
                            last_report_at: None,
                            salts_sent: false,
                            end,
                        };
                        if store.record(entry).await {
                            emit_local_matches(handle, store);
                        }
                    });
                },
                move |line: &str| {
                    line_roster.on_mod_line(line);
                    line_recorder.on_mod_line(line);
                    let in_match = line_autoload.in_match();
                    let board_now = board::parse(line);
                    if in_match && board_now.as_ref().is_some_and(|now| souls.is_hideout(now.clock_s)) {
                        return;
                    }
                    if let Some((match_id, end)) = line_end.on_mod_line(line, board_now.as_ref(), in_match) {
                        let store = line_store.clone();
                        let handle = team_handle.clone();
                        tauri::async_runtime::spawn(async move {
                            if store.set_end(match_id, end).await {
                                emit_local_matches(handle, store);
                            }
                        });
                    }
                    if !in_match {
                        souls.on_hideout_line(line);
                    } else if let Some(now) = souls.on_mod_line(line) {
                        let _ = team_handle.emit("live-souls", now);
                        return;
                    } else if let Some(now) = board_now {
                        if line_board.set(Some(now.clone())) {
                            let _ = team_handle.emit("live-board", now);
                        }
                        return;
                    }
                    if line.contains("[DeadlockStats] done ok") && !line_autoload.loads_other() {
                        line_builds.loaded();
                    }
                    let game = team_game.try_read().ok().and_then(|p| p.clone());
                    if let Some(team) = line_autoload.on_mod_line(line, game.as_deref()) {
                        let _ = team_handle.emit("mod-team", team);
                    }
                },
                move |note| perf_overlay.on_perf_note(note),
            ));

            let reporter_handle = app.handle().clone();
            let reporter_store = local_matches.clone();
            let reporter_flag = report_matches.clone();
            tauri::async_runtime::spawn(matches::run_reporter(
                api.clone(),
                local_matches.clone(),
                move || reporter_flag.load(Ordering::Relaxed),
                move || emit_local_matches(reporter_handle.clone(), reporter_store.clone()),
            ));

            #[cfg(windows)]
            tauri::async_runtime::spawn(matches::run_salts(
                api.clone(),
                local_matches.clone(),
                game_state.clone(),
                report_matches.clone(),
            ));

            tauri::async_runtime::spawn(auto_overlay.clone().follow(app.handle().clone()));
            #[cfg(windows)]
            tauri::async_runtime::spawn(background::follow(app.handle().clone(), game_state.clone(), auto_overlay.clone()));

            let roster_handle = app.handle().clone();
            tauri::async_runtime::spawn(roster::track(roster.clone(), api.clone(), game_state.clone(), move |live| {
                let _ = roster_handle.emit("live-roster", live);
            }));

            app.manage(AppState {
                api,
                roster,
                local_matches,
                build_log,
                report_matches,
                show_live,
                last_force_refetch: Mutex::new(None),
                last_profile_refresh: Mutex::new(None),
                game_path,
                game_state,
                config_dir,
                autoload,
                board,
                auto_overlay,
                github: github::Github::default(),
                build_mod,
                recorder,
                hotkeys: keys,
                hotkey_status: std::sync::Mutex::new(hotkey_status),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            api_get,
            kept_board,
            preload,
            get_game_state,
            get_live_roster,
            get_mod_team,
            get_live_board,
            get_launch_options,
            add_condebug,
            refresh_live_roster,
            local_matches,
            recommended_build,
            refresh_profile,
            open_steam_profile,
            open_github,
            open_kofi,
            open_project_page,
            github_user,
            copy_text,
            get_settings,
            set_game_path,
            set_report_matches,
            set_auto_update,
            set_background,
            hold_page,
            set_show_live,
            begin_auto_update,
            set_autostart,
            finish_setup,
            set_api_key,
            set_auto_load,
            set_auto_overlay,
            set_mpo_off,
            install_build_mod,
            set_hotkey,
            remove_build_mod,
            uninstall_app,
            enable_addons,
            offer_live_build,
            load_build,
            get_build_load,
            open_overlay,
            get_recorder_state,
            list_recordings,
            save_recording_picture,
            recording_cleanup,
            set_recording_settings,
            pick_folder,
            add_recording,
            change_recording,
            delete_recording,
            cut_clip,
            show_recording,
            open_recording
        ])
        .build(tauri::generate_context!())
        .expect("error while running the app")
        .run(move |app, event| match event {
            #[cfg(windows)]
            tauri::RunEvent::WindowEvent { label, event: tauri::WindowEvent::CloseRequested { api, .. }, .. }
                if label == "main" && background::is_on(app) =>
            {
                api.prevent_close();
                background::hide(app);
            }
            #[cfg(windows)]
            tauri::RunEvent::WindowEvent { label, event: tauri::WindowEvent::Destroyed, .. } if label == "main" && background::is_unloaded() => {}
            // The last window is gone, but the app goes on in the tray. Quit comes with a code.
            #[cfg(windows)]
            tauri::RunEvent::ExitRequested { code: None, api, .. } if background::is_unloaded() => api.prevent_exit(),
            // The overlay's window would keep the app running unseen, and recording.
            tauri::RunEvent::WindowEvent { label, event: tauri::WindowEvent::Destroyed, .. } if label == "main" => app.exit(0),
            tauri::RunEvent::Exit => {
                #[cfg(windows)]
                instance.close();
                if let Some(state) = app.try_state::<AppState>() {
                    state.autoload.take_back();
                    state.recorder.finish();
                }
            }
            _ => {}
        });
}

#[cfg(test)]
mod tests {
    use super::is_github_login;

    #[test]
    fn github_logins() {
        assert!(is_github_login("PharellJay"));
        assert!(is_github_login("zenbiscuitslol"));
        assert!(is_github_login("a-b"));
        assert!(!is_github_login(""));
        assert!(!is_github_login("-a"));
        assert!(!is_github_login("a--b"));
        assert!(!is_github_login("a/b"));
        assert!(!is_github_login("evil.com"));
    }
}
