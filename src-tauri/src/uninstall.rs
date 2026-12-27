//! Removing the app from Settings (Windows): the in-game mod first, because the uninstaller does
//! not know the game folder, then the installer's own `uninstall.exe`.

use std::path::{Path, PathBuf};

/// The uninstaller beside the running program; None for a build that was not installed.
pub fn uninstaller() -> Option<PathBuf> {
    beside(&std::env::current_exe().ok()?)
}

fn beside(program: &Path) -> Option<PathBuf> {
    let path = program.with_file_name("uninstall.exe");
    (cfg!(windows) && path.is_file()).then_some(path)
}

/// `/P` shows the progress without asking again; the player has just confirmed in the app.
fn arguments(delete_data: bool) -> &'static [&'static str] {
    if delete_data { &["/P", "/DELETEAPPDATA"] } else { &["/P"] }
}

/// Starts the uninstaller. It ends the app if it still runs.
pub fn start(uninstaller: &Path, delete_data: bool) -> std::io::Result<()> {
    std::process::Command::new(uninstaller)
        .args(arguments(delete_data))
        // A program working in the app's folder would keep it from being deleted.
        .current_dir(std::env::temp_dir())
        .spawn()
        .map(drop)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_are_deleted_only_when_asked() {
        assert!(!arguments(false).contains(&"/DELETEAPPDATA"));
        assert!(arguments(true).contains(&"/DELETEAPPDATA"));
    }

    #[test]
    fn a_build_without_an_uninstaller_offers_none() {
        assert_eq!(beside(Path::new("nowhere/deadlock-stats.exe")), None);
    }
}
