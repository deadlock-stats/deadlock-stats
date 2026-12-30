//! The build loader: a small Panorama mod that loads the build Deadlock Stats put on the clipboard
//! (`buildmod/load_build.js`), by itself or, with automatic loading off, from a button in the shop.
//! The mod cannot ask the app for that setting, so it is packed into the script: changing it
//! makes the installed copy outdated, and it is replaced like after an update.
//!
//! The mod is packed here, at runtime, from two files compiled into the app: the game's own
//! shop build layout with one extra `<include>` for the script, and the script. Installing
//! writes one VPK to `game/citadel/addons`; nothing else in the game folder changes.
//! Packing follows DLGPS `mod/build.py` (resource and VPK v1 writer), same author.
//! The layout is `panorama/layout/citadel_shop_mods_build.xml` from
//! SteamTracking/GameTracking-Deadlock and needs a refresh when a patch changes it.
//!
//! Installing and removing are the player's clicks in Settings. An installed copy that a
//! Deadlock Stats update left outdated is replaced by `keep_current` while Deadlock is closed.

use serde::Serialize;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tokio::sync::RwLock;

const LAYOUT: &str = include_str!("../buildmod/citadel_shop_mods_build.xml");
const SCRIPT: &str = include_str!("../buildmod/load_build.js");
const LAYOUT_PATH: &str = "panorama/layout/citadel_shop_mods_build.vxml_c";
const SCRIPT_PATH: &str = "panorama/scripts/deadlock_stats/load_build";
/// One of these is in the directory tree of every VPK this module writes; the second is from
/// before the rename, so an old copy is still found and replaced.
const MARKERS: [&[u8]; 2] = [b"panorama/scripts/deadlock_stats", b"panorama/scripts/statlock"];
/// Slots tried for a new install, highest first: mod managers count up from pak01, and a
/// lower number wins when two mods replace the same file.
const SLOTS: std::ops::RangeInclusive<u32> = 90..=99;
/// The mod is about 46 KB, and its directory tree sits at the start of the file.
const SCAN_BYTES: u64 = 64 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ModState {
    NoGame,
    NotInstalled,
    Installed,
    Outdated,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModStatus {
    pub state: ModState,
    /// File name in the addons folder, when installed.
    pub file: Option<String>,
    /// Whether `gameinfo.gi` lets the game load the addons folder at all; None without a game.
    pub addons: Option<crate::gameinfo::AddonsState>,
}

/// The line in the script that says whether builds load by themselves.
const AUTO_ON: &str = "var AUTO = true;";
const AUTO_OFF: &str = "var AUTO = false;";

/// The mod as it is written to disk. The same bytes every time for the same setting, so an
/// installed copy can be compared to it.
pub fn package(auto: bool) -> Vec<u8> {
    let script = if auto { SCRIPT.to_string() } else { SCRIPT.replacen(AUTO_ON, AUTO_OFF, 1) };
    let layout = inject_include(LAYOUT, &format!("s2r://{SCRIPT_PATH}.vts"));
    write_vpk(&[
        (LAYOUT_PATH, raw_vxml(&layout)),
        (&format!("{SCRIPT_PATH}.vts_c"), resource(2, script.as_bytes())),
    ])
}

pub fn addons_dir(game: &Path) -> PathBuf {
    crate::steam::citadel_dir(game).join("addons")
}

/// `package()` built once: Settings, the setup and the minute check all compare against it.
fn packaged(auto: bool) -> &'static [u8] {
    static AUTO: LazyLock<Vec<u8>> = LazyLock::new(|| package(true));
    static BUTTON: LazyLock<Vec<u8>> = LazyLock::new(|| package(false));
    if auto { &AUTO } else { &BUTTON }
}

/// The installed file has the current bytes; a file of another length is not read at all.
fn is_current(path: &Path, auto: bool) -> bool {
    let wanted = packaged(auto);
    std::fs::metadata(path).is_ok_and(|m| m.len() == wanted.len() as u64) && std::fs::read(path).is_ok_and(|bytes| bytes == wanted)
}

/// Both ways to pack the mod count as installed: `autoload.rs` makes the setting work with either one.
pub fn status(game: Option<&Path>) -> ModStatus {
    let Some(game) = game else {
        return ModStatus { state: ModState::NoGame, file: None, addons: None };
    };
    let addons = Some(crate::gameinfo::addons_state(game));
    match find_installed(&addons_dir(game)) {
        Some(path) => {
            let current = is_current(&path, true) || is_current(&path, false);
            ModStatus {
                state: if current { ModState::Installed } else { ModState::Outdated },
                file: file_name(&path),
                addons,
            }
        }
        None => ModStatus { state: ModState::NotInstalled, file: None, addons },
    }
}

/// Held while the mod file is written or removed, so an automatic update never undoes a
/// removal the player clicked a moment before.
static WRITING: Mutex<()> = Mutex::new(());

fn writing() -> std::sync::MutexGuard<'static, ()> {
    WRITING.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Installs or updates the mod, packed for the setting `auto` (see `package`). It takes effect the
/// next time Deadlock starts.
pub fn install(game: &Path, auto: bool) -> Result<ModStatus, String> {
    let _writing = writing();
    write_package(game, auto)
}

/// An installed copy is outdated or packed for the other setting.
fn needs_update(game: &Path, auto: bool) -> bool {
    find_installed(&addons_dir(game)).is_some_and(|path| !is_current(&path, auto))
}

/// Replaces an installed copy that needs it. Never installs a mod that is not there.
/// Returns the new status when it wrote the file.
pub fn update_if_outdated(game: &Path, auto: bool) -> Result<Option<ModStatus>, String> {
    let _writing = writing();
    if !needs_update(game, auto) {
        return Ok(None);
    }
    write_package(game, auto).map(Some)
}

fn write_package(game: &Path, auto: bool) -> Result<ModStatus, String> {
    let addons = addons_dir(game);
    if !addons.parent().is_some_and(Path::is_dir) {
        return Err(format!("Not a Deadlock folder: {}", game.display()));
    }
    std::fs::create_dir_all(&addons).map_err(|e| write_error(&addons, &e))?;
    let target = match find_installed(&addons) {
        Some(path) => path,
        None => addons.join(free_slot(&addons).ok_or("No free pak90 to pak99 slot in the addons folder")?),
    };
    std::fs::write(&target, packaged(auto)).map_err(|e| write_error(&target, &e))?;
    Ok(status(Some(game)))
}

pub fn remove(game: &Path) -> Result<ModStatus, String> {
    let _writing = writing();
    if let Some(path) = find_installed(&addons_dir(game)) {
        std::fs::remove_file(&path).map_err(|e| write_error(&path, &e))?;
    }
    Ok(status(Some(game)))
}

/// How often `keep_current` looks at the installed mod.
const CHECK_EVERY: Duration = Duration::from_secs(60);

/// Runs until the process ends: keeps `cache` current and replaces an outdated installed mod
/// while Deadlock is closed (the game reads the file only at start, and holds it while it runs).
/// `auto` reads the setting for loading builds automatically.
pub async fn keep_current(game_path: Arc<RwLock<Option<PathBuf>>>, cache: Arc<Mutex<ModStatus>>, auto: impl Fn() -> bool) {
    let mut last_error: Option<String> = None;
    tokio::time::sleep(Duration::from_secs(10)).await;
    loop {
        if let Some(game) = game_path.read().await.clone() {
            let auto = auto();
            let result = tauri::async_runtime::spawn_blocking(move || update_while_closed(&game, auto)).await;
            match result {
                Ok(Ok((now, written))) => {
                    if written {
                        crate::log_line(format_args!(
                            "[buildmod] updated {} to the current version",
                            now.file.as_deref().unwrap_or("the mod")
                        ));
                    }
                    *cache.lock().unwrap_or_else(|p| p.into_inner()) = now;
                    last_error = None;
                }
                Ok(Err(error)) => {
                    if last_error.as_deref() != Some(error.as_str()) {
                        crate::log_line(format_args!("[buildmod] update failed: {error}"));
                    }
                    last_error = Some(error);
                }
                Err(error) => crate::log_line(format_args!("[buildmod] update check failed: {error}")),
            }
        }
        tokio::time::sleep(CHECK_EVERY).await;
    }
}

/// Replaces an outdated copy unless Deadlock runs. Returns the status, and whether it wrote the file.
pub fn update_while_closed(game: &Path, auto: bool) -> Result<(ModStatus, bool), String> {
    if !needs_update(game, auto) || crate::launchoptions::game_running() {
        return Ok((status(Some(game)), false));
    }
    update_if_outdated(game, auto).map(|written| match written {
        Some(updated) => (updated, true),
        None => (status(Some(game)), false),
    })
}

fn write_error(path: &Path, error: &std::io::Error) -> String {
    // 32 = ERROR_SHARING_VIOLATION: the running game holds the file open.
    if error.raw_os_error() == Some(32) || error.kind() == std::io::ErrorKind::ResourceBusy {
        return "Deadlock is running and holds the mod file. Close Deadlock, then try again.".into();
    }
    format!("{}: {error}", path.display())
}

fn file_name(path: &Path) -> Option<String> {
    path.file_name().map(|n| n.to_string_lossy().into_owned())
}

/// The installed mod: a `pakNN_dir.vpk` the game loads whose directory names our script.
fn find_installed(addons: &Path) -> Option<PathBuf> {
    let mut found: Vec<PathBuf> = std::fs::read_dir(addons)
        .ok()?
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|path| file_name(path).as_deref().and_then(pak_number).is_some())
        .filter(|path| has_marker(path))
        .collect();
    found.sort();
    found.pop()
}

fn has_marker(path: &Path) -> bool {
    let mut head = Vec::new();
    std::fs::File::open(path)
        .and_then(|file| file.take(SCAN_BYTES).read_to_end(&mut head))
        .is_ok()
        && MARKERS.iter().any(|marker| contains(&head, marker))
}

fn contains(bytes: &[u8], part: &[u8]) -> bool {
    bytes.windows(part.len()).any(|w| w == part)
}

/// `pak07_dir.vpk` gives 7; anything else (disabled or renamed mods) gives None.
fn pak_number(name: &str) -> Option<u32> {
    let digits = name.strip_prefix("pak")?.strip_suffix("_dir.vpk")?;
    if digits.len() == 2 && digits.bytes().all(|b| b.is_ascii_digit()) {
        digits.parse().ok()
    } else {
        None
    }
}

/// The highest slot no file in the folder mentions. A mod manager keeps disabled mods as
/// `<id>_pakNN_dir.vpk` and may move them back, so those numbers count as taken too.
fn free_slot(addons: &Path) -> Option<String> {
    let names: Vec<String> = std::fs::read_dir(addons)
        .ok()?
        .filter_map(|entry| entry.ok().and_then(|e| file_name(&e.path())))
        .collect();
    SLOTS
        .rev()
        .map(|n| format!("pak{n:02}"))
        .find(|slot| !names.iter().any(|name| name.contains(slot.as_str())))
        .map(|slot| format!("{slot}_dir.vpk"))
}

// ---------------------------------------------------------------- packing

fn inject_include(xml: &str, script_src: &str) -> String {
    // A checkout with CRLF line endings (Git on Windows) must give the same layout.
    let xml = &xml.replace("\r\n", "\n");
    let tag = format!("\t\t<include src=\"{script_src}\" />\n");
    if xml.contains(script_src) {
        xml.to_string()
    } else if xml.contains("<scripts>\n") {
        xml.replacen("<scripts>\n", &format!("<scripts>\n{tag}"), 1)
    } else {
        xml.replacen("</styles>\n", &format!("</styles>\n\t<scripts>\n{tag}\t</scripts>\n"), 1)
    }
}

/// Source 2 resource: u32 size, u16 header version 12, u16 version, u32 block offset 8,
/// u32 block count 1, one block entry ("DATA", offset 12, size), 4 bytes padding, the data.
fn resource(version: u16, data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(32 + data.len());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&12u16.to_le_bytes());
    out.extend_from_slice(&version.to_le_bytes());
    out.extend_from_slice(&8u32.to_le_bytes());
    out.extend_from_slice(&1u32.to_le_bytes());
    out.extend_from_slice(b"DATA");
    out.extend_from_slice(&12u32.to_le_bytes());
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    out.extend_from_slice(&[0; 4]);
    out.extend_from_slice(data);
    let size = out.len() as u32;
    out[..4].copy_from_slice(&size.to_le_bytes());
    out
}

/// A layout the game reads without compiling: CRC32 of the text, u16 0, the text.
fn raw_vxml(text: &str) -> Vec<u8> {
    let body = text.as_bytes();
    let mut data = Vec::with_capacity(6 + body.len());
    data.extend_from_slice(&crc32(body).to_le_bytes());
    data.extend_from_slice(&0u16.to_le_bytes());
    data.extend_from_slice(body);
    resource(3, &data)
}

/// Single-file VPK v1: header, directory tree (extension › folder › name), then the data
/// of every file inline (archive index 0x7fff).
fn write_vpk(files: &[(&str, Vec<u8>)]) -> Vec<u8> {
    use std::collections::BTreeMap;
    let mut tree: BTreeMap<&str, BTreeMap<&str, BTreeMap<&str, &[u8]>>> = BTreeMap::new();
    for (path, data) in files {
        let (dir, base) = path.rsplit_once('/').unwrap_or((" ", path));
        let (name, ext) = base.rsplit_once('.').expect("file name with an extension");
        tree.entry(ext).or_default().entry(dir).or_default().insert(name, data);
    }
    let (mut dir_tree, mut body) = (Vec::new(), Vec::new());
    for (ext, dirs) in &tree {
        push_cstr(&mut dir_tree, ext);
        for (dir, names) in dirs {
            push_cstr(&mut dir_tree, dir);
            for (name, data) in names {
                push_cstr(&mut dir_tree, name);
                dir_tree.extend_from_slice(&crc32(data).to_le_bytes());
                dir_tree.extend_from_slice(&0u16.to_le_bytes());
                dir_tree.extend_from_slice(&0x7fffu16.to_le_bytes());
                dir_tree.extend_from_slice(&(body.len() as u32).to_le_bytes());
                dir_tree.extend_from_slice(&(data.len() as u32).to_le_bytes());
                dir_tree.extend_from_slice(&0xffffu16.to_le_bytes());
                body.extend_from_slice(data);
            }
            dir_tree.push(0);
        }
        dir_tree.push(0);
    }
    dir_tree.push(0);
    let mut out = Vec::with_capacity(12 + dir_tree.len() + body.len());
    out.extend_from_slice(&0x55aa_1234u32.to_le_bytes());
    out.extend_from_slice(&1u32.to_le_bytes());
    out.extend_from_slice(&(dir_tree.len() as u32).to_le_bytes());
    out.extend_from_slice(&dir_tree);
    out.extend_from_slice(&body);
    out
}

fn push_cstr(out: &mut Vec<u8>, s: &str) {
    out.extend_from_slice(s.as_bytes());
    out.push(0);
}

/// CRC-32 (IEEE), as zlib computes it.
fn crc32(data: &[u8]) -> u32 {
    let mut crc = !0u32;
    for &byte in data {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            crc = if crc & 1 != 0 { (crc >> 1) ^ 0xedb8_8320 } else { crc >> 1 };
        }
    }
    !crc
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_game(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("deadlock-stats-buildmod-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(addons_dir(&dir)).unwrap();
        dir
    }

    #[test]
    fn crc32_matches_zlib() {
        assert_eq!(crc32(b"123456789"), 0xcbf4_3926);
        assert_eq!(crc32(b""), 0);
    }

    #[test]
    fn package_has_the_script_and_the_include() {
        let vpk = package(true);
        assert_eq!(&vpk[..4], &0x55aa_1234u32.to_le_bytes());
        assert!(contains(&vpk, MARKERS[0]));
        let layout = inject_include(LAYOUT, "s2r://panorama/scripts/deadlock_stats/load_build.vts");
        assert_eq!(layout.matches("deadlock_stats/load_build.vts").count(), 1);
        assert!(layout.contains("<scripts>"));
        assert!(vpk.len() < SCAN_BYTES as usize);
        assert_eq!(vpk, package(true));
    }

    #[test]
    fn include_ignores_line_endings() {
        let src = "s2r://panorama/scripts/deadlock_stats/load_build.vts";
        let crlf = inject_include(&LAYOUT.replace('\n', "\r\n").replace("\r\r\n", "\r\n"), src);
        assert_eq!(crlf.matches("deadlock_stats/load_build.vts").count(), 1);
        assert_eq!(crlf, inject_include(&LAYOUT.replace("\r\n", "\n"), src));
    }

    #[test]
    fn pak_numbers() {
        assert_eq!(pak_number("pak07_dir.vpk"), Some(7));
        assert_eq!(pak_number("pak99_dir.vpk"), Some(99));
        assert_eq!(pak_number("625163_pak97_dir.vpk"), None);
        assert_eq!(pak_number("pak7_dir.vpk"), None);
        assert_eq!(pak_number("pak07_000.vpk"), None);
    }

    #[test]
    fn install_update_remove() {
        let game = temp_game("cycle");
        let addons = addons_dir(&game);
        std::fs::write(addons.join("625163_pak99_dir.vpk"), b"disabled mod").unwrap();
        std::fs::write(addons.join("pak98_dir.vpk"), b"someone else's mod").unwrap();
        assert_eq!(status(Some(&game)).state, ModState::NotInstalled);

        let installed = install(&game, true).unwrap();
        assert_eq!(installed.state, ModState::Installed);
        assert_eq!(installed.file.as_deref(), Some("pak97_dir.vpk"));

        // An older copy is found by its marker and updated in place.
        let mut old = package(true);
        old.extend_from_slice(b"old");
        std::fs::write(addons.join("pak97_dir.vpk"), &old).unwrap();
        assert_eq!(status(Some(&game)).state, ModState::Outdated);
        assert_eq!(install(&game, true).unwrap().file.as_deref(), Some("pak97_dir.vpk"));
        assert_eq!(status(Some(&game)).state, ModState::Installed);
        // One from before the rename too.
        std::fs::write(addons.join("pak97_dir.vpk"), [b"head ", MARKERS[1], b"/load_build"].concat()).unwrap();
        assert_eq!(status(Some(&game)).state, ModState::Outdated);
        assert_eq!(install(&game, true).unwrap().file.as_deref(), Some("pak97_dir.vpk"));

        assert_eq!(remove(&game).unwrap().state, ModState::NotInstalled);
        assert!(addons.join("pak98_dir.vpk").is_file());
        assert!(addons.join("625163_pak99_dir.vpk").is_file());
        let _ = std::fs::remove_dir_all(&game);
    }

    #[test]
    fn automatic_update_only_replaces_an_outdated_copy() {
        let game = temp_game("auto");
        let addons = addons_dir(&game);
        std::fs::write(addons.join("pak98_dir.vpk"), b"someone else's mod").unwrap();
        // Not installed: nothing is written.
        assert_eq!(update_if_outdated(&game, true).unwrap(), None);
        assert_eq!(status(Some(&game)).state, ModState::NotInstalled);

        let file = install(&game, true).unwrap().file.expect("file");
        // Current: nothing to do.
        assert_eq!(update_if_outdated(&game, true).unwrap(), None);

        let mut old = package(true);
        old.extend_from_slice(b"old");
        std::fs::write(addons.join(&file), &old).unwrap();
        let updated = update_if_outdated(&game, true).unwrap().expect("updated");
        assert_eq!(updated.state, ModState::Installed);
        assert_eq!(updated.file.as_deref(), Some(file.as_str()));
        assert_eq!(std::fs::read(addons.join("pak98_dir.vpk")).unwrap(), b"someone else's mod");
        let _ = std::fs::remove_dir_all(&game);
    }

    #[test]
    fn the_automatic_setting_is_packed_into_the_script() {
        assert_eq!(SCRIPT.matches(AUTO_ON).count(), 1);
        let has = |vpk: &[u8], text: &str| vpk.windows(text.len()).any(|w| w == text.as_bytes());
        assert!(has(&package(true), AUTO_ON) && !has(&package(true), AUTO_OFF));
        assert!(has(&package(false), AUTO_OFF) && !has(&package(false), AUTO_ON));

        // After a change of the setting the installed copy still counts, but is replaced.
        let game = temp_game("setting");
        install(&game, true).unwrap();
        assert_eq!(status(Some(&game)).state, ModState::Installed);
        assert_eq!(update_if_outdated(&game, false).unwrap().expect("updated").state, ModState::Installed);
        assert!(needs_update(&game, true) && !needs_update(&game, false));
        let _ = std::fs::remove_dir_all(&game);
    }

    #[test]
    fn no_game_folder() {
        assert_eq!(status(None).state, ModState::NoGame);
        let missing = std::env::temp_dir().join("deadlock-stats-buildmod-missing");
        assert!(install(&missing, true).is_err());
    }
}
