//! Deadlock's Steam launch options. The game only writes console.log with `-condebug`.
//!
//! Steam keeps launch options per account in `userdata/<account>/config/localconfig.vdf`
//! (`UserLocalConfigStore › Software › Valve › Steam › apps › 1422450 › LaunchOptions`) and
//! writes that file again when it exits, so a change made while Steam runs is lost. Deadlock Stats
//! therefore only writes it while Steam is closed: on the player's click it closes Deadlock
//! (only after the player agreed), closes Steam with Steam's own `-shutdown`, backs the file up
//! to Deadlock Stats' folder, adds `-condebug` to whatever options are there and starts Steam again.
//! Only that one value is changed; every other byte of the file stays as it was.
//!
//! The Deadlock Mod Manager adds `-condebug` itself when it starts the game and never writes this
//! file, so both can be used side by side; a doubled `-condebug` does no harm.

use crate::log::watcher::written_within;
use crate::steam;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const DEADLOCK_APP_ID: &str = "1422450";
const FLAG: &str = "-condebug";
const STEAM_EXIT_TIMEOUT: Duration = Duration::from_secs(60);
const GAME_EXIT_TIMEOUT: Duration = Duration::from_secs(15);
/// Long enough for a game that idles in its menu without a new line.
const LOGGING: Duration = Duration::from_secs(2 * 60 * 60);

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LaunchStatus {
    /// The Steam account whose options are shown; None when no Steam config was found.
    pub account_id: Option<u32>,
    /// Deadlock's launch options for that account ("" when none are set).
    pub options: Option<String>,
    /// `-condebug` is among them.
    pub condebug: bool,
    pub steam_running: bool,
    pub game_running: bool,
    /// `console.log` was written to not long ago, so a running game logs.
    pub logging: bool,
}

// ------------------------------------------------------------------ VDF (text KeyValues)

#[derive(Debug, Clone, PartialEq)]
enum Tok {
    /// A key or value; `start..end` is the text between the quotes (or the bare word).
    Str { raw: String, start: usize, end: usize },
    Open,
    /// Byte offset of the `}`.
    Close(usize),
}

fn tokens(text: &str) -> Vec<Tok> {
    let bytes = text.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'"' => {
                let start = i + 1;
                let mut j = start;
                while j < bytes.len() && bytes[j] != b'"' {
                    j += if bytes[j] == b'\\' { 2 } else { 1 };
                }
                let end = j.min(bytes.len());
                out.push(Tok::Str { raw: text[start..end].to_string(), start, end });
                i = end + 1;
            }
            b'{' => {
                out.push(Tok::Open);
                i += 1;
            }
            b'}' => {
                out.push(Tok::Close(i));
                i += 1;
            }
            b'/' if bytes.get(i + 1) == Some(&b'/') => {
                while i < bytes.len() && bytes[i] != b'\n' {
                    i += 1;
                }
            }
            // Platform conditions such as [$WIN32] belong to the token before them.
            b'[' => {
                while i < bytes.len() && bytes[i] != b']' {
                    i += 1;
                }
                i += 1;
            }
            c if c.is_ascii_whitespace() => i += 1,
            _ => {
                let start = i;
                while i < bytes.len() && !bytes[i].is_ascii_whitespace() && !b"{}\"".contains(&bytes[i]) {
                    i += 1;
                }
                out.push(Tok::Str { raw: text[start..i].to_string(), start, end: i });
            }
        }
    }
    out
}

fn unescape(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n') => out.push('\n'),
                Some('t') => out.push('\t'),
                Some(other) => out.push(other),
                None => {}
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn escape(value: &str) -> String {
    value.replace('\\', "\\\\").replace('"', "\\\"")
}

/// Deadlock's block in localconfig.vdf.
#[derive(Debug, PartialEq)]
struct AppBlock {
    /// Byte offset of the block's closing `}`.
    close: usize,
    /// Blocks around the app's key (its indentation in tabs).
    depth: usize,
    /// The LaunchOptions value: byte range between the quotes and its raw text.
    value: Option<(usize, usize, String)>,
}

const APP_PATH: [&str; 5] = ["userlocalconfigstore", "software", "valve", "steam", "apps"];

fn find_app(text: &str, app_id: &str) -> Option<AppBlock> {
    let toks = tokens(text);
    let mut path: Vec<String> = Vec::new();
    let mut found: Option<AppBlock> = None;
    let mut inside_app: Option<usize> = None;
    let mut i = 0;
    while i < toks.len() {
        match &toks[i] {
            Tok::Str { raw: key, .. } => match toks.get(i + 1) {
                Some(Tok::Open) => {
                    path.push(key.to_lowercase());
                    if path.len() == APP_PATH.len() + 1 && path[..APP_PATH.len()] == APP_PATH && key == app_id {
                        inside_app = Some(path.len());
                        found = Some(AppBlock { close: 0, depth: path.len() - 1, value: None });
                    }
                    i += 2;
                }
                Some(Tok::Str { raw, start, end }) => {
                    if inside_app == Some(path.len())
                        && key.eq_ignore_ascii_case("LaunchOptions")
                        && let Some(block) = found.as_mut()
                    {
                        block.value = Some((*start, *end, raw.clone()));
                    }
                    i += 2;
                }
                _ => i += 1,
            },
            Tok::Close(at) => {
                if inside_app == Some(path.len()) {
                    if let Some(block) = found.as_mut() {
                        block.close = *at;
                    }
                    return found;
                }
                path.pop();
                i += 1;
            }
            Tok::Open => i += 1,
        }
    }
    None
}

/// Deadlock's launch options in a localconfig.vdf; Some("") when the game has none.
pub fn launch_options(text: &str) -> Option<String> {
    let block = find_app(text, DEADLOCK_APP_ID)?;
    Some(block.value.map(|(_, _, raw)| unescape(&raw)).unwrap_or_default())
}

pub fn has_condebug(options: &str) -> bool {
    options.split_whitespace().any(|o| o.eq_ignore_ascii_case(FLAG))
}

/// The file with `-condebug` added to Deadlock's launch options; None when the file has no
/// Deadlock entry (the game was never started from this account).
pub fn with_condebug(text: &str) -> Option<String> {
    let block = find_app(text, DEADLOCK_APP_ID)?;
    match block.value {
        Some((start, end, raw)) => {
            let current = unescape(&raw);
            if has_condebug(&current) {
                return Some(text.to_string());
            }
            let value = if current.trim().is_empty() { FLAG.to_string() } else { format!("{} {FLAG}", current.trim_end()) };
            Some(format!("{}{}{}", &text[..start], escape(&value), &text[end..]))
        }
        None => {
            let newline = if text.contains("\r\n") { "\r\n" } else { "\n" };
            let line_start = text[..block.close].rfind('\n').map_or(0, |n| n + 1);
            let indent = "\t".repeat(block.depth + 1);
            let line = format!("{indent}\"LaunchOptions\"\t\t\"{FLAG}\"{newline}");
            // The closing brace normally starts its own line; otherwise the entry goes right before it.
            let at = if text[line_start..block.close].trim().is_empty() { line_start } else { block.close };
            let line = if at == line_start { line } else { format!("{newline}{line}") };
            Some(format!("{}{}{}", &text[..at], line, &text[at..]))
        }
    }
}

// ------------------------------------------------------------------ accounts

fn localconfig(steam_root: &Path, account: u32) -> PathBuf {
    steam_root.join("userdata").join(account.to_string()).join("config").join("localconfig.vdf")
}

/// The account Steam signed in last, from `config/loginusers.vdf`: the one marked "MostRecent",
/// else (newer Steam versions drop that key) the one with the latest "timestamp".
fn most_recent_account(steam_root: &Path) -> Option<u32> {
    let text = std::fs::read_to_string(steam_root.join("config").join("loginusers.vdf")).ok()?;
    let toks = tokens(&text);
    // (steam id, marked most recent, timestamp)
    let mut users: Vec<(u64, bool, u64)> = Vec::new();
    let mut i = 0;
    while i + 1 < toks.len() {
        if let (Tok::Str { raw: key, .. }, next) = (&toks[i], &toks[i + 1]) {
            match next {
                Tok::Open => {
                    if let Ok(id) = key.parse::<u64>() {
                        users.push((id, false, 0));
                    }
                }
                Tok::Str { raw: value, .. } => {
                    if let Some(user) = users.last_mut() {
                        if key.eq_ignore_ascii_case("MostRecent") && value == "1" {
                            user.1 = true;
                        } else if key.eq_ignore_ascii_case("Timestamp") {
                            user.2 = value.parse().unwrap_or(0);
                        }
                    }
                    i += 1;
                }
                Tok::Close(_) => {}
            }
        }
        i += 1;
    }
    let (id, _, _) = users.iter().max_by_key(|(_, recent, at)| (*recent, *at))?;
    crate::steam::account_id_from_steam_id64(*id).and_then(|id| u32::try_from(id).ok())
}

/// Whose launch options to use: the account Deadlock last ran with (from console.log), else the
/// account Steam last signed in, else the only account on this computer.
fn pick_account(steam_root: &Path, played: Option<u64>) -> Option<u32> {
    let has = |id: u32| localconfig(steam_root, id).is_file();
    if let Some(id) = played.and_then(|id| u32::try_from(id).ok()).filter(|id| has(*id)) {
        return Some(id);
    }
    if let Some(id) = most_recent_account(steam_root).filter(|id| has(*id)) {
        return Some(id);
    }
    let accounts: Vec<u32> = std::fs::read_dir(steam_root.join("userdata"))
        .ok()?
        .filter_map(|e| e.ok()?.file_name().to_str()?.parse().ok())
        .filter(|id| has(*id))
        .collect();
    if accounts.len() == 1 { accounts.first().copied() } else { None }
}

// ------------------------------------------------------------------ processes

#[cfg(windows)]
const STEAM_PROCESS: &str = "steam.exe";
#[cfg(not(windows))]
const STEAM_PROCESS: &str = "steam";
const GAME_PROCESS: &str = "deadlock.exe";

#[cfg(windows)]
fn quiet(command: &mut Command) -> &mut Command {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW)
}
#[cfg(not(windows))]
fn quiet(command: &mut Command) -> &mut Command {
    command
}

/// Lower-case names of the running programs; empty when the system did not say.
#[cfg(windows)]
fn processes() -> Vec<String> {
    let Ok(out) = quiet(Command::new("tasklist").args(["/FO", "CSV", "/NH"])).output() else {
        return Vec::new();
    };
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|l| l.strip_prefix('"')?.split('"').next().map(str::to_lowercase))
        .collect()
}

#[cfg(not(windows))]
fn processes() -> Vec<String> {
    let Ok(dir) = std::fs::read_dir("/proc") else { return Vec::new() };
    dir.filter_map(|e| std::fs::read_to_string(e.ok()?.path().join("comm")).ok())
        .map(|name| name.trim().to_lowercase())
        .collect()
}

/// Whether `name` is in `processes`. Without a list it counts as running, so nothing is written
/// under a running Steam or Deadlock.
fn is_listed(processes: &[String], name: &str) -> bool {
    processes.is_empty() || processes.iter().any(|p| p == name)
}

/// Deadlock is running (by process name from the process list; the game is never opened).
pub fn game_running() -> bool {
    running(GAME_PROCESS)
}

fn running(name: &str) -> bool {
    is_listed(&processes(), name)
}

fn wait_until_closed(name: &str, timeout: Duration) -> bool {
    let start = Instant::now();
    while start.elapsed() < timeout {
        if !running(name) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    !running(name)
}

/// Asks Deadlock to quit, and ends it when it does not within GAME_EXIT_TIMEOUT.
fn close_game() -> Result<(), String> {
    #[cfg(windows)]
    let (soft, hard) = (vec!["/IM", GAME_PROCESS], vec!["/F", "/IM", GAME_PROCESS]);
    #[cfg(windows)]
    let tool = "taskkill";
    #[cfg(not(windows))]
    let (soft, hard) = (vec!["-x", GAME_PROCESS], vec!["-KILL", "-x", GAME_PROCESS]);
    #[cfg(not(windows))]
    let tool = "pkill";

    crate::log_line(format_args!("[launch] closing Deadlock"));
    let _ = quiet(Command::new(tool).args(&soft)).stdout(Stdio::null()).stderr(Stdio::null()).status();
    if wait_until_closed(GAME_PROCESS, GAME_EXIT_TIMEOUT) {
        return Ok(());
    }
    let _ = quiet(Command::new(tool).args(&hard)).stdout(Stdio::null()).stderr(Stdio::null()).status();
    if wait_until_closed(GAME_PROCESS, GAME_EXIT_TIMEOUT) {
        Ok(())
    } else {
        Err("Deadlock did not close. Close it and try again.".into())
    }
}

/// Steam's own program; `args` such as `-shutdown`.
fn steam_command(steam_root: &Path, args: &[&str]) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        crate::start(quiet(Command::new(steam_root.join("steam.exe")).args(args)).stdout(Stdio::null()).stderr(Stdio::null()))
    }
    #[cfg(not(windows))]
    {
        let flatpak = steam_root.to_string_lossy().contains("com.valvesoftware.Steam");
        let mut command = if flatpak {
            let mut c = Command::new("flatpak");
            c.args(["run", "com.valvesoftware.Steam"]);
            c
        } else {
            Command::new("steam")
        };
        crate::start(command.args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()))
    }
}

fn close_steam(steam_root: &Path) -> Result<(), String> {
    crate::log_line(format_args!("[launch] closing Steam"));
    steam_command(steam_root, &["-shutdown"]).map_err(|e| format!("Could not ask Steam to close: {e}"))?;
    if wait_until_closed(STEAM_PROCESS, STEAM_EXIT_TIMEOUT) {
        // Steam writes its files while it shuts down; give the last write a moment.
        std::thread::sleep(Duration::from_secs(2));
        Ok(())
    } else {
        Err("Steam did not close within a minute. Close Steam yourself and try again.".into())
    }
}

// ------------------------------------------------------------------ status and change

pub fn status(played: Option<u64>, log: Option<&Path>) -> LaunchStatus {
    let running_now = processes();
    let steam_running = is_listed(&running_now, STEAM_PROCESS);
    let game_running = is_listed(&running_now, GAME_PROCESS);
    let root = steam::steam_root();
    let account = root.as_deref().and_then(|r| pick_account(r, played));
    let options = match (&root, account) {
        (Some(root), Some(id)) => std::fs::read_to_string(localconfig(root, id)).ok().and_then(|t| launch_options(&t)),
        _ => None,
    };
    LaunchStatus {
        account_id: account,
        condebug: options.as_deref().is_some_and(has_condebug),
        options,
        steam_running,
        game_running,
        logging: log.is_some_and(|path| written_within(path, LOGGING)),
    }
}

/// Adds `-condebug` to Deadlock's launch options. Blocks for up to about a minute and a half
/// while Deadlock and Steam close. `close_game`: the player agreed to close a running Deadlock.
pub fn add_condebug(played: Option<u64>, log: Option<&Path>, close_game_ok: bool, backup_dir: &Path) -> Result<LaunchStatus, String> {
    let before = status(played, log);
    if before.condebug {
        return Ok(before);
    }
    let root = steam::steam_root().ok_or("Steam was not found.")?;
    let account = before.account_id.ok_or("No Steam account with a Deadlock entry was found.")?;
    let file = localconfig(&root, account);
    if before.options.is_none() {
        return Err("Deadlock has no entry in Steam's settings yet. Start it once from Steam, then try again.".into());
    }

    if before.game_running {
        if !close_game_ok {
            return Err("Deadlock is running.".into());
        }
        close_game()?;
    }
    let steam_was_running = running(STEAM_PROCESS);
    if steam_was_running {
        close_steam(&root)?;
    }

    // Read only now: Steam has just written the file while closing.
    let result = (|| {
        let text = std::fs::read_to_string(&file).map_err(|e| format!("Could not read {}: {e}", file.display()))?;
        let changed = with_condebug(&text).ok_or("Deadlock has no entry in Steam's settings yet.")?;
        if changed == text {
            return Ok(());
        }
        std::fs::create_dir_all(backup_dir).map_err(|e| format!("Could not create {}: {e}", backup_dir.display()))?;
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        let backup = backup_dir.join(format!("localconfig-{account}-{stamp}.vdf"));
        std::fs::write(&backup, &text).map_err(|e| format!("Could not back up Steam's settings: {e}"))?;
        let temp = file.with_extension("vdf.deadlock-stats");
        std::fs::write(&temp, &changed).map_err(|e| format!("Could not write {}: {e}", temp.display()))?;
        std::fs::rename(&temp, &file).map_err(|e| {
            let _ = std::fs::remove_file(&temp);
            format!("Could not replace {}: {e}", file.display())
        })?;
        crate::log_line(format_args!("[launch] added -condebug for account {account}, backup at {}", backup.display()));
        Ok::<(), String>(())
    })();

    if steam_was_running && let Err(e) = steam_command(&root, &[]) {
        crate::log_line(format_args!("[launch] could not start Steam again: {e}"));
    }
    result?;
    Ok(status(played, log))
}

#[cfg(test)]
mod tests {
    use super::*;

    const CONFIG: &str = "\"UserLocalConfigStore\"\n{\n\t\"Software\"\n\t{\n\t\t\"Valve\"\n\t\t{\n\t\t\t\"Steam\"\n\t\t\t{\n\
        \t\t\t\t\"apps\"\n\t\t\t\t{\n\
        \t\t\t\t\t\"730\"\n\t\t\t\t\t{\n\t\t\t\t\t\t\"LaunchOptions\"\t\t\"-novid\"\n\t\t\t\t\t}\n\
        \t\t\t\t\t\"1422450\"\n\t\t\t\t\t{\n\t\t\t\t\t\t\"LastPlayed\"\t\t\"1797467133\"\n\
        \t\t\t\t\t\t\"cloud\"\n\t\t\t\t\t\t{\n\t\t\t\t\t\t\t\"last_sync_state\"\t\t\"synchronized\"\n\t\t\t\t\t\t}\n\
        \t\t\t\t\t\t\"Playtime\"\t\t\"4537\"\n\t\t\t\t\t}\n\
        \t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n\
        \t\"apps\"\n\t{\n\t\t\"1422450\"\t\t\"0011\"\n\t}\n}\n";

    #[test]
    fn reads_no_options_and_ignores_other_games_and_lists() {
        assert_eq!(launch_options(CONFIG), Some(String::new()));
        assert_eq!(launch_options("\"UserLocalConfigStore\"\n{\n}\n"), None);
    }

    #[test]
    fn adds_the_option_where_none_is_set() {
        let changed = with_condebug(CONFIG).unwrap();
        assert_eq!(launch_options(&changed), Some("-condebug".into()));
        assert!(changed.contains("\t\t\t\t\t\t\"Playtime\"\t\t\"4537\"\n\t\t\t\t\t\t\"LaunchOptions\"\t\t\"-condebug\"\n\t\t\t\t\t}\n"));
        // Everything else is unchanged.
        assert_eq!(changed.replace("\t\t\t\t\t\t\"LaunchOptions\"\t\t\"-condebug\"\n", ""), CONFIG);
        assert!(changed.contains("\"LaunchOptions\"\t\t\"-novid\""));
        // A second run changes nothing.
        assert_eq!(with_condebug(&changed).unwrap(), changed);
    }

    #[test]
    fn keeps_existing_options() {
        let set = CONFIG.replace("\"Playtime\"\t\t\"4537\"", "\"LaunchOptions\"\t\t\"-high +fps_max \\\"240\\\"\"");
        assert_eq!(launch_options(&set), Some("-high +fps_max \"240\"".into()));
        let changed = with_condebug(&set).unwrap();
        assert_eq!(launch_options(&changed), Some("-high +fps_max \"240\" -condebug".into()));
        assert!(has_condebug(&launch_options(&changed).unwrap()));
        let already = CONFIG.replace("\"Playtime\"\t\t\"4537\"", "\"LaunchOptions\"\t\t\"-CONDEBUG -novid\"");
        assert_eq!(with_condebug(&already).unwrap(), already);
    }

    #[test]
    fn keeps_windows_line_endings() {
        let crlf = CONFIG.replace('\n', "\r\n");
        let changed = with_condebug(&crlf).unwrap();
        assert!(changed.contains("\"LaunchOptions\"\t\t\"-condebug\"\r\n"));
        assert!(!changed.replace("\r\n", "").contains('\n'));
    }

    #[test]
    fn needs_a_deadlock_entry() {
        assert_eq!(with_condebug(&CONFIG.replace("1422450\"\n", "999\"\n")), None);
    }

    #[test]
    fn reads_the_most_recent_account() {
        let dir = std::env::temp_dir().join(format!("deadlock-stats-loginusers-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("config")).unwrap();
        std::fs::write(
            dir.join("config").join("loginusers.vdf"),
            "\"users\"\n{\n\t\"76561198000000001\"\n\t{\n\t\t\"AccountName\"\t\t\"a\"\n\t\t\"MostRecent\"\t\t\"0\"\n\t}\n\
             \t\"76561197960265829\"\n\t{\n\t\t\"AccountName\"\t\t\"b\"\n\t\t\"MostRecent\"\t\t\"1\"\n\t}\n}\n",
        )
        .unwrap();
        assert_eq!(most_recent_account(&dir), Some(101));
        // Without "MostRecent", the latest sign-in counts.
        std::fs::write(
            dir.join("config").join("loginusers.vdf"),
            "\"users\"\n{\n\t\"76561197960265829\"\n\t{\n\t\t\"Timestamp\"\t\t\"1700000000\"\n\t}\n\
             \t\"76561197960265830\"\n\t{\n\t\t\"Timestamp\"\t\t\"1800000000\"\n\t}\n}\n",
        )
        .unwrap();
        assert_eq!(most_recent_account(&dir), Some(102));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    #[ignore = "reads the Steam settings on this computer"]
    fn reads_this_computer() {
        let s = status(None, None);
        println!("options {:?}, condebug {}, steam {}, game {}", s.options, s.condebug, s.steam_running, s.game_running);
        assert!(s.account_id.is_some());
        // Dry run in memory: the change is one added or edited line.
        let root = steam::steam_root().unwrap();
        let text = std::fs::read_to_string(localconfig(&root, s.account_id.unwrap())).unwrap();
        let changed = with_condebug(&text).unwrap();
        let old: Vec<&str> = text.lines().collect();
        let new: Vec<&str> = changed.lines().collect();
        let differing: Vec<&str> = new.iter().filter(|l| !old.contains(l)).copied().collect();
        println!("lines {} -> {}, new lines: {:?}", old.len(), new.len(), differing);
        assert_eq!(differing.len(), 1);
        assert!(has_condebug(&launch_options(&changed).unwrap()));
    }
}
