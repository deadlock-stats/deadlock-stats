//! Settings stored as JSON in the app's config directory.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    /// Chosen by the user; None means "use auto-detection".
    pub game_path: Option<String>,
    /// Report finished matches to deadlock-api.com so they show up sooner, on Windows with their
    /// download key (`salts`). None = on.
    #[serde(default)]
    pub report_matches: Option<bool>,
    /// Copy the live build for the build loader mod when a match starts. None = on; it only
    /// does something while the mod is installed.
    #[serde(default)]
    pub auto_load: Option<bool>,
    /// Open the overlay when a match starts and hide it afterwards. None = on.
    #[serde(default)]
    pub auto_overlay: Option<bool>,
    /// Install a new version when the app starts; off unless the user turned it on.
    #[serde(default)]
    pub auto_update: bool,
    /// The version last installed without a click. It is not tried again, so an update that does
    /// not work cannot restart the app over and over.
    #[serde(default)]
    pub auto_update_tried: Option<String>,
    /// The first-start setup was finished or skipped.
    #[serde(default)]
    pub setup_done: bool,
    /// Hotkey that folds the overlay in and out. None = default, "" = off.
    #[serde(default)]
    pub hotkey_overlay: Option<String>,
    /// Hotkey that closes the overlay and opens it again. None = default, "" = off.
    #[serde(default)]
    pub hotkey_overlay_close: Option<String>,
    /// Closing the window leaves the app running in the tray (`background`).
    #[serde(default)]
    pub background: bool,
    /// Bring up the Live page when a match starts. None = on.
    #[serde(default)]
    pub show_live: Option<bool>,
    /// Where the player left the overlay (logical pixels, top left corner).
    #[serde(default)]
    pub overlay_position: Option<(f64, f64)>,
    /// The last time Windows' overlay setting was changed from here.
    #[serde(default)]
    pub mpo: Option<crate::mpo::Change>,
    /// Match recording; off unless the user turned it on.
    #[serde(default)]
    pub recording: crate::recording::RecordingSettings,
}

impl Settings {
    pub fn report_matches(&self) -> bool {
        self.report_matches.unwrap_or(true)
    }

    pub fn auto_load(&self) -> bool {
        self.auto_load.unwrap_or(true)
    }

    pub fn auto_overlay(&self) -> bool {
        self.auto_overlay.unwrap_or(true)
    }

    pub fn show_live(&self) -> bool {
        self.show_live.unwrap_or(true)
    }

    /// Whether `version` may be installed without a click.
    pub fn may_auto_update(&self, version: &str, game_running: bool) -> bool {
        self.auto_update && !game_running && self.auto_update_tried.as_deref() != Some(version)
    }

    /// The hotkeys to register, by id; off ones are left out.
    pub fn hotkeys(&self) -> Vec<(u32, String)> {
        use crate::hotkeys::{DEFAULT_OVERLAY_CLOSE, DEFAULT_OVERLAY_TOGGLE, OVERLAY_CLOSE, OVERLAY_TOGGLE, RECORDING_MARK};
        // The marker key is only taken from other programs while recording is on.
        let mark = if self.recording.enabled { self.recording.hotkey_mark.as_str() } else { "" };
        [
            (OVERLAY_TOGGLE, self.hotkey_overlay.as_deref().unwrap_or(DEFAULT_OVERLAY_TOGGLE)),
            (OVERLAY_CLOSE, self.hotkey_overlay_close.as_deref().unwrap_or(DEFAULT_OVERLAY_CLOSE)),
            (RECORDING_MARK, mark),
        ]
        .into_iter()
        .filter(|(_, combo)| !combo.trim().is_empty())
        .map(|(id, combo)| (id, combo.trim().to_string()))
        .collect()
    }
}

/// The app's folder had this name until 0.3.0.
const OLD_DIR: &str = "dev.local.deadlock-companion";

/// Moves settings, matches and logs of an older version into `config_dir`, once. Copies them when
/// the folder cannot be moved, for example while that version still runs. Returns whether it did.
pub fn take_over_old_dir(config_dir: &Path) -> std::io::Result<bool> {
    let old = config_dir.with_file_name(OLD_DIR);
    if config_dir.exists() || !old.is_dir() {
        return Ok(false);
    }
    if std::fs::rename(&old, config_dir).is_err() {
        // Under another name until it is complete, so a copy that broke off is not taken for the folder.
        let part = config_dir.with_file_name(format!("{OLD_DIR}.part"));
        let _ = std::fs::remove_dir_all(&part);
        copy_dir(&old, &part)?;
        std::fs::rename(&part, config_dir)?;
    }
    Ok(true)
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else {
            std::fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

/// The saved settings. A file that cannot be read is put aside as `settings.broken.json`, so the
/// next save does not overwrite it.
pub fn load(config_dir: &Path) -> Settings {
    let path = config_dir.join("settings.json");
    let Ok(bytes) = std::fs::read(&path) else { return Settings::default() };
    serde_json::from_slice(&bytes).unwrap_or_else(|error| {
        let aside = path.with_extension("broken.json");
        let kept = std::fs::rename(&path, &aside);
        crate::log_line(format_args!("[settings] unreadable ({error}), starting with the defaults -> put aside: {}", kept.is_ok()));
        Settings::default()
    })
}

pub fn save(config_dir: &Path, settings: &Settings) -> std::io::Result<()> {
    std::fs::create_dir_all(config_dir)?;
    let text = serde_json::to_string_pretty(settings).map_err(std::io::Error::other)?;
    replace_file(&config_dir.join("settings.json"), text.as_bytes())
}

/// Writes a file beside the old one and then swaps them, so a reader (or a crash halfway) never
/// sees an empty or half-written file.
pub fn replace_file(path: &Path, content: &[u8]) -> std::io::Result<()> {
    let temp = path.with_extension("tmp");
    std::fs::write(&temp, content)?;
    std::fs::rename(&temp, path)
}

/// Loads the settings, changes them with `change` and saves them. Returns what was saved.
/// One change at a time: the overlay saves its position while Settings may save something else.
pub fn update(config_dir: &Path, change: impl FnOnce(&mut Settings)) -> Result<Settings, String> {
    static ONE_AT_A_TIME: Mutex<()> = Mutex::new(());
    let _guard = ONE_AT_A_TIME.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let mut settings = load(config_dir);
    change(&mut settings);
    save(config_dir, &settings).map_err(|e| e.to_string())?;
    Ok(settings)
}

/// The path the watcher uses: the user's choice if it is a game folder, else detection.
pub fn effective_game_path(settings: &Settings) -> Option<PathBuf> {
    settings
        .game_path
        .as_deref()
        .map(PathBuf::from)
        .filter(|path| crate::steam::is_game_dir(path))
        .or_else(crate::steam::detect_game_path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_old_folder_moves_once_and_never_over_a_new_one() {
        let root = std::env::temp_dir().join(format!("deadlock-stats-old-dir-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let (old, new) = (root.join(OLD_DIR), root.join("new"));
        assert!(!take_over_old_dir(&new).unwrap());
        std::fs::create_dir_all(old.join("matches")).unwrap();
        std::fs::write(old.join("matches/1.json"), "one").unwrap();
        assert!(take_over_old_dir(&new).unwrap());
        assert_eq!(std::fs::read_to_string(new.join("matches/1.json")).unwrap(), "one");
        assert!(!old.exists());

        copy_dir(&new, &old).unwrap();
        std::fs::write(old.join("matches/1.json"), "older").unwrap();
        assert!(!take_over_old_dir(&new).unwrap());
        assert_eq!(std::fs::read_to_string(new.join("matches/1.json")).unwrap(), "one");
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn unreadable_settings_are_put_aside() {
        let dir = std::env::temp_dir().join(format!("deadlock-stats-broken-settings-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("settings.json"), "{\"game_path\": \"D:/Ga").unwrap();
        update(&dir, |s| s.auto_update = true).unwrap();
        assert_eq!(std::fs::read_to_string(dir.join("settings.broken.json")).unwrap(), "{\"game_path\": \"D:/Ga");
        assert!(load(&dir).auto_update);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_version_installs_by_itself_only_once_and_never_beside_the_game() {
        let mut settings = Settings::default();
        assert!(!settings.may_auto_update("1.0.0", false), "off by default");
        settings.auto_update = true;
        assert!(settings.may_auto_update("1.0.0", false));
        assert!(!settings.may_auto_update("1.0.0", true));
        settings.auto_update_tried = Some("1.0.0".into());
        assert!(!settings.may_auto_update("1.0.0", false));
        assert!(settings.may_auto_update("1.0.1", false));
    }

    #[test]
    fn changes_at_the_same_time_do_not_undo_each_other() {
        let dir = std::env::temp_dir().join(format!("deadlock-stats-settings-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::thread::scope(|scope| {
            scope.spawn(|| (0..50).for_each(|i| drop(update(&dir, |s| s.overlay_position = Some((f64::from(i), 0.0))).unwrap())));
            scope.spawn(|| (0..50).for_each(|i| drop(update(&dir, |s| s.hotkey_overlay = Some(format!("F{i}"))).unwrap())));
        });
        let saved = load(&dir);
        assert_eq!(saved.overlay_position, Some((49.0, 0.0)));
        assert_eq!(saved.hotkey_overlay.as_deref(), Some("F49"));
        std::fs::remove_dir_all(&dir).ok();
    }
}
