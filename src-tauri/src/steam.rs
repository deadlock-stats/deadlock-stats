//! Finds Steam and the Deadlock install through Steam's library list. Read-only.

use regex::Regex;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

/// SteamID64 of account id 0; a SteamID64 minus this is the account id (SteamID3).
pub const STEAM_ID64_BASE: u64 = 76_561_197_960_265_728;

pub fn account_id_from_steam_id64(steam_id: u64) -> Option<u64> {
    steam_id.checked_sub(STEAM_ID64_BASE).filter(|id| *id > 0)
}

static LIBRARY_PATH: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#""path"\s+"([^"]+)""#).expect("regex"));

#[cfg(windows)]
fn steam_roots() -> Vec<PathBuf> {
    // Steam writes its own folder here, wherever it was installed.
    let mut roots: Vec<PathBuf> =
        crate::autostart::registry_string(r"Software\Valve\Steam", "SteamPath").map(|p| PathBuf::from(p.replace('/', r"\"))).into_iter().collect();
    for var in ["ProgramFiles(x86)", "ProgramFiles"] {
        if let Ok(dir) = std::env::var(var) {
            roots.push(PathBuf::from(dir).join("Steam"));
        }
    }
    roots.push(PathBuf::from(r"C:\Program Files (x86)\Steam"));
    roots.dedup();
    roots
}

/// Every place Steam lives on Linux: native, the Debian package, Flatpak and Snap. The
/// list follows deadlock-mod-manager (`mod_manager/steam_manager.rs`,
/// `linux_steam_dir_candidates`), GPL-3.0. `~/.steam/steam` is often a symlink to one of
/// the others, so resolved duplicates are dropped.
#[cfg(not(windows))]
fn steam_roots() -> Vec<PathBuf> {
    let Some(home) = std::env::var_os("HOME").map(PathBuf::from) else {
        return Vec::new();
    };
    let snap = std::env::var_os("SNAP_USER_DATA")
        .map(PathBuf::from)
        .and_then(|p| p.parent()?.parent().map(Path::to_path_buf))
        .unwrap_or_else(|| home.join("snap"));
    let candidates = [
        home.join(".local/share/Steam"),
        home.join(".steam/steam"),
        home.join(".steam/root"),
        home.join(".steam/debian-installation"),
        home.join(".var/app/com.valvesoftware.Steam/data/Steam"),
        home.join(".var/app/com.valvesoftware.Steam/.local/share/Steam"),
        home.join(".var/app/com.valvesoftware.Steam/.steam/steam"),
        home.join(".var/app/com.valvesoftware.Steam/.steam/root"),
        snap.join("steam/common/.local/share/Steam"),
        snap.join("steam/common/.steam/steam"),
    ];
    let mut seen = Vec::new();
    let mut roots = Vec::new();
    for root in candidates {
        let resolved = std::fs::canonicalize(&root).unwrap_or_else(|_| root.clone());
        if !seen.contains(&resolved) {
            seen.push(resolved);
            roots.push(root);
        }
    }
    roots
}

/// Library folders listed in `steamapps/libraryfolders.vdf`, the Steam root first.
pub fn library_folders(steam_root: &Path) -> Vec<PathBuf> {
    let mut libraries = vec![steam_root.to_path_buf()];
    if let Ok(text) = std::fs::read_to_string(steam_root.join("steamapps").join("libraryfolders.vdf")) {
        libraries.extend(parse_library_paths(&text));
    }
    libraries.dedup();
    libraries
}

pub fn parse_library_paths(vdf: &str) -> Vec<PathBuf> {
    LIBRARY_PATH
        .captures_iter(vdf)
        .map(|caps| PathBuf::from(caps[1].replace(r"\\", r"\")))
        .collect()
}

/// The Steam folder: the first candidate that holds Steam's `config` folder.
pub fn steam_root() -> Option<PathBuf> {
    steam_roots().into_iter().find(|root| root.join("config").is_dir())
}

/// The game's own folder inside the Deadlock install: console.log, addons and resources live here.
pub fn citadel_dir(game: &Path) -> PathBuf {
    game.join("game").join("citadel")
}

pub fn is_game_dir(path: &Path) -> bool {
    citadel_dir(path).is_dir()
}

/// Deadlock's folder for one the player chose, which may lie inside it or be a Steam library around it.
pub fn game_dir_near(chosen: &Path) -> Option<PathBuf> {
    let around = ["Deadlock", "common/Deadlock", "steamapps/common/Deadlock"].map(|inside| chosen.join(inside));
    chosen.ancestors().map(Path::to_path_buf).chain(around).find(|candidate| is_game_dir(candidate))
}

pub fn detect_game_path() -> Option<PathBuf> {
    steam_roots()
        .into_iter()
        .filter(|root| root.is_dir())
        .flat_map(|root| library_folders(&root))
        .map(|library| library.join("steamapps").join("common").join("Deadlock"))
        .find(|candidate| is_game_dir(candidate))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_library_paths_from_vdf() {
        let vdf = "\"libraryfolders\"\n{\n\t\"0\"\n\t{\n\t\t\"path\"\t\t\"C:\\\\Program Files (x86)\\\\Steam\"\n\t}\n\t\"1\"\n\t{\n\t\t\"path\"\t\t\"D:\\\\SteamLibrary\"\n\t}\n}\n";
        let paths = parse_library_paths(vdf);
        assert_eq!(paths, vec![
            PathBuf::from(r"C:\Program Files (x86)\Steam"),
            PathBuf::from(r"D:\SteamLibrary"),
        ]);
    }

    #[test]
    fn finds_the_game_around_a_chosen_folder() {
        let library = std::env::temp_dir().join(format!("deadlock-stats-steam-near-{}", std::process::id()));
        let game = library.join("steamapps").join("common").join("Deadlock");
        std::fs::create_dir_all(citadel_dir(&game)).unwrap();
        for chosen in [&game, &citadel_dir(&game), &game.join("game"), &library.join("steamapps").join("common"), &library.join("steamapps"), &library] {
            assert_eq!(game_dir_near(chosen).as_ref(), Some(&game), "{}", chosen.display());
        }
        assert_eq!(game_dir_near(&library.join("elsewhere")), None);
        std::fs::remove_dir_all(&library).unwrap();
    }
}
