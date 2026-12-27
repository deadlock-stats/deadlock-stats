//! Statistics over many matches (`/v1/analytics/…`) can take the API ten seconds and more, and
//! change little within a day. Their answers are kept on disk in Deadlock Stats' own folder for
//! `MAX_AGE`, so a page opened again, or after a restart, does not wait for them. The paths hold
//! filters, heroes and items, never a player.

use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

const MAX_AGE: Duration = Duration::from_secs(12 * 60 * 60);
const KEEP: usize = 150;

#[derive(Serialize, Deserialize)]
struct Stored {
    path: String,
    body: Box<RawValue>,
}

/// The leaderboard moves with every match and lists players, so it stays in memory only.
pub fn applies(path: &str) -> bool {
    path.starts_with("/v1/analytics/") && !path.starts_with("/v1/analytics/scoreboards/")
}

fn file(dir: &Path, path: &str) -> PathBuf {
    let mut hasher = DefaultHasher::new();
    path.hash(&mut hasher);
    dir.join(format!("{:016x}.json", hasher.finish()))
}

fn too_old(modified: SystemTime, now: SystemTime) -> bool {
    // A file from the future means the clock was changed: ask again.
    now.duration_since(modified).map_or(true, |age| age > MAX_AGE)
}

pub fn load(dir: &Path, path: &str) -> Option<String> {
    let file = file(dir, path);
    if too_old(std::fs::metadata(&file).ok()?.modified().ok()?, SystemTime::now()) {
        return None;
    }
    let stored: Stored = serde_json::from_slice(&std::fs::read(&file).ok()?).ok()?;
    (stored.path == path).then(|| Box::<str>::from(stored.body).into())
}

/// Writes the answer, and deletes what is too old or beyond the newest `KEEP`.
pub fn store(dir: &Path, path: &str, body: &str) {
    if std::fs::create_dir_all(dir).is_err() {
        return;
    }
    let Ok(body) = RawValue::from_string(body.to_string()) else { return };
    let Ok(bytes) = serde_json::to_vec(&Stored { path: path.to_string(), body }) else { return };
    if std::fs::write(file(dir, path), bytes).is_err() {
        return;
    }
    prune(dir, SystemTime::now());
}

fn prune(dir: &Path, now: SystemTime) {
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
        if i >= KEEP || too_old(*modified, now) {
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

        prune(&dir, SystemTime::now() + MAX_AGE / 2);
        assert!(load(&dir, path).is_some());
        prune(&dir, SystemTime::now() + MAX_AGE + Duration::from_secs(60));
        assert!(load(&dir, path).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
