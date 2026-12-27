//! Statistics over many matches (`/v1/analytics/…`) can take the API ten seconds and more, and
//! change little within a day. Their answers are kept on disk in Deadlock Stats' own folder for
//! `MAX_AGE`, so a page opened again, or after a restart, does not wait for them. The paths hold
//! filters, heroes and items, never a player.
//!
//! The lists of the best (`/v1/analytics/scoreboards/…`) take up to 20 seconds and move with every
//! match. Of each the last one is kept, so the page can show it while the new one loads.

use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

const MAX_AGE: Duration = Duration::from_secs(12 * 60 * 60);
const KEEP: usize = 150;

const BOARDS: &str = "/v1/analytics/scoreboards/";
const BOARD_MAX_AGE: Duration = Duration::from_secs(7 * 24 * 60 * 60);
/// The list of all heroes has over 1 MB.
const KEEP_BOARDS: usize = 12;

#[derive(Serialize, Deserialize)]
struct Stored {
    path: String,
    body: Box<RawValue>,
}

/// The last list of the best, with the time it is from.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeptBoard {
    saved_at: u64,
    players: Box<RawValue>,
}

/// Whether the answer counts as the current one until it is `MAX_AGE` old.
pub fn applies(path: &str) -> bool {
    path.starts_with("/v1/analytics/") && !is_board(path)
}

pub fn is_board(path: &str) -> bool {
    path.starts_with(BOARDS)
}

/// The path without its first day, which moves on every day.
fn board_key(path: &str) -> String {
    let (endpoint, query) = path.split_once('?').unwrap_or((path, ""));
    let rest: Vec<&str> = query.split('&').filter(|p| !p.starts_with("min_unix_timestamp=")).collect();
    format!("{endpoint}?{}", rest.join("&"))
}

fn board_dir(dir: &Path) -> PathBuf {
    dir.join("boards")
}

fn file(dir: &Path, path: &str) -> PathBuf {
    let mut hasher = DefaultHasher::new();
    path.hash(&mut hasher);
    dir.join(format!("{:016x}.json", hasher.finish()))
}

fn too_old(modified: SystemTime, now: SystemTime, max_age: Duration) -> bool {
    // A file from the future means the clock was changed: ask again.
    now.duration_since(modified).map_or(true, |age| age > max_age)
}

pub fn load(dir: &Path, path: &str) -> Option<String> {
    let (_, body) = read(dir, path, MAX_AGE)?;
    Some(Box::<str>::from(body).into())
}

pub fn load_board(dir: &Path, path: &str) -> Option<KeptBoard> {
    let (modified, players) = read(&board_dir(dir), &board_key(path), BOARD_MAX_AGE)?;
    let saved_at = modified.duration_since(SystemTime::UNIX_EPOCH).ok()?.as_secs();
    Some(KeptBoard { saved_at, players })
}

fn read(dir: &Path, path: &str, max_age: Duration) -> Option<(SystemTime, Box<RawValue>)> {
    let file = file(dir, path);
    let modified = std::fs::metadata(&file).ok()?.modified().ok()?;
    if too_old(modified, SystemTime::now(), max_age) {
        return None;
    }
    let stored: Stored = serde_json::from_slice(&std::fs::read(&file).ok()?).ok()?;
    (stored.path == path).then_some((modified, stored.body))
}

/// Writes the answer, and deletes what is too old or beyond the newest ones.
pub fn store(dir: &Path, path: &str, body: &str) {
    if is_board(path) {
        write(&board_dir(dir), &board_key(path), body, KEEP_BOARDS, BOARD_MAX_AGE);
    } else {
        write(dir, path, body, KEEP, MAX_AGE);
    }
}

fn write(dir: &Path, path: &str, body: &str, keep: usize, max_age: Duration) {
    if std::fs::create_dir_all(dir).is_err() {
        return;
    }
    let Ok(body) = RawValue::from_string(body.to_string()) else { return };
    let Ok(bytes) = serde_json::to_vec(&Stored { path: path.to_string(), body }) else { return };
    if std::fs::write(file(dir, path), bytes).is_err() {
        return;
    }
    prune(dir, SystemTime::now(), keep, max_age);
}

fn prune(dir: &Path, now: SystemTime, keep: usize, max_age: Duration) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let mut files: Vec<(SystemTime, PathBuf)> = entries
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .filter_map(|p| Some((std::fs::metadata(&p).ok()?.modified().ok()?, p)))
        .collect();
    files.sort();
    files.reverse();
    for (i, (modified, old)) in files.iter().enumerate() {
        if i >= keep || too_old(*modified, now, max_age) {
            let _ = std::fs::remove_file(old);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_statistics_without_players() {
        assert!(applies("/v1/analytics/item-stats?min_matches=200"));
        assert!(!applies("/v1/analytics/scoreboards/players?sort_by=rank"));
        assert!(!applies("/v1/players/1/match-history"));
    }

    #[test]
    fn keeps_an_answer_for_its_own_path_until_it_is_old() {
        let dir = std::env::temp_dir().join(format!("deadlock-stats-statcache-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = "/v1/analytics/item-stats?min_unix_timestamp=1";
        store(&dir, path, r#"[{"item_id":7}]"#);
        assert_eq!(load(&dir, path).as_deref(), Some(r#"[{"item_id":7}]"#));
        assert!(load(&dir, "/v1/analytics/item-stats?min_unix_timestamp=2").is_none());

        prune(&dir, SystemTime::now() + MAX_AGE / 2, KEEP, MAX_AGE);
        assert!(load(&dir, path).is_some());
        prune(&dir, SystemTime::now() + MAX_AGE + Duration::from_secs(60), KEEP, MAX_AGE);
        assert!(load(&dir, path).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_last_board_is_there_on_the_next_day_but_not_for_another_hero() {
        let dir = std::env::temp_dir().join(format!("deadlock-stats-boards-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = |hero: u32, day: u32| format!("{BOARDS}players?sort_by=rank&hero_id={hero}&min_unix_timestamp={day}&limit=10000");
        store(&dir, &path(6, 86_400), r#"[{"rank":1}]"#);

        let kept = load_board(&dir, &path(6, 172_800)).expect("the list of the day before");
        assert_eq!(kept.players.get(), r#"[{"rank":1}]"#);
        assert!(load_board(&dir, &path(7, 86_400)).is_none());
        assert!(load(&dir, &path(6, 86_400)).is_none(), "never taken for the current list");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
