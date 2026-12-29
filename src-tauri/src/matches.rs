//! Matches the local player finished, as seen in console.log.
//!
//! deadlock-api.com ingests matches with a delay of up to a day, so today's games are
//! missing from a player's match history. Asking the API for the metadata of a match it
//! does not know yet queues that match for fetching (usually answered with a 404). The
//! idea comes from deadlock-mod-manager (`ingest_tool::utils::report_ended_match`,
//! GPL-3.0); this is a new implementation on top of the app's own API client.

use crate::api::ApiClient;
use crate::log::state::{GamePhase, GameState};
use crate::matchend::MatchEnd;
use crate::salts::{self, Salts, Wanted};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tokio::sync::{Mutex, RwLock};

const FILE_NAME: &str = "local_matches.json";
const KEEP: usize = 100;
/// How many of them keep what the game showed at the end.
const KEEP_END: usize = 20;
/// Matches older than this are no longer reported; the regular ingest has them by then.
const REPORT_WINDOW_S: u64 = 48 * 3600;
/// When a player never connects, the game gives up after about two minutes of waiting.
const CANCELLED_S: u64 = 5 * 60;
/// Deadlock has the download key 11 s after the lobby closed (match of 2026-12-27).
const SALTS_AFTER_S: u64 = 15;
/// It is looked for again this many seconds after each try, in case Valve was slow. Sending a key
/// that was found is tried again after the same waits, then after the last one each time.
const SALTS_AGAIN_S: [u64; 3] = [60, 180, 600];
/// Deadlock keeps the key until it is closed, so a match right after another does not lose it.
const SALTS_WINDOW_S: u64 = 3 * 3600;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocalMatch {
    pub match_id: u64,
    pub account_id: Option<u64>,
    pub hero_key: Option<String>,
    pub match_mode: String,
    pub started_at: Option<u64>,
    pub ended_at: u64,
    /// Seen in the API's stored metadata.
    #[serde(default)]
    pub known: bool,
    #[serde(default)]
    pub reports: u32,
    #[serde(default)]
    pub last_report_at: Option<u64>,
    /// Its download key was handed to deadlock-api.com (`salts`).
    #[serde(default)]
    pub salts_sent: bool,
    /// What the game showed at the end, until the API has the match. Only with the build loader.
    #[serde(default)]
    pub end: Option<MatchEnd>,
}

impl LocalMatch {
    /// Cancelled before it began: over within minutes, and the log never named the player's hero.
    /// With a hero it may be a real match the player dropped out of.
    fn never_began(&self) -> bool {
        self.hero_key.is_none() && self.started_at.is_some_and(|start| self.ended_at.saturating_sub(start) < CANCELLED_S)
    }
}

pub struct LocalMatches {
    path: PathBuf,
    matches: Mutex<Vec<LocalMatch>>,
}

impl LocalMatches {
    pub fn load(config_dir: &Path) -> Self {
        let path = config_dir.join(FILE_NAME);
        let mut matches: Vec<LocalMatch> = std::fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        // Up to 0.3.1 cancelled matches were stored too.
        matches.retain(|m| !m.never_began());
        Self {
            path,
            matches: Mutex::new(matches),
        }
    }

    pub async fn list(&self) -> Vec<LocalMatch> {
        self.matches.lock().await.clone()
    }

    /// Records a finished match. Returns false if nothing changed. An entry recorded
    /// earlier without hero (e.g. by an older version) takes the new details.
    pub async fn record(&self, entry: LocalMatch) -> bool {
        if entry.never_began() {
            crate::log_line(format_args!("[matches] {} never began -> not listed", entry.match_id));
            return false;
        }
        let mut matches = self.matches.lock().await;
        if let Some(old) = matches.iter_mut().find(|m| m.match_id == entry.match_id) {
            if old.hero_key.is_some() || entry.hero_key.is_none() {
                return false;
            }
            old.hero_key = entry.hero_key;
            old.match_mode = entry.match_mode;
            old.started_at = entry.started_at.or(old.started_at);
            old.ended_at = entry.ended_at;
            old.end = entry.end.or(old.end.take());
            self.save(&matches);
            return true;
        }
        matches.insert(0, entry);
        matches.truncate(KEEP);
        for older in matches.iter_mut().skip(KEEP_END) {
            older.end = None;
        }
        self.save(&matches);
        true
    }

    /// The end screen's lines come after the match was recorded. Returns false if nothing changed.
    pub async fn set_end(&self, match_id: u64, end: MatchEnd) -> bool {
        let mut matches = self.matches.lock().await;
        let Some(entry) = matches.iter_mut().find(|m| m.match_id == match_id && !m.known) else { return false };
        if entry.end.as_ref() == Some(&end) {
            return false;
        }
        entry.end = Some(end);
        self.save(&matches);
        true
    }

    fn save(&self, matches: &[LocalMatch]) {
        if let Some(dir) = self.path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        match serde_json::to_string_pretty(matches) {
            Ok(text) => {
                if let Err(error) = crate::settings::replace_file(&self.path, text.as_bytes()) {
                    crate::log_line(format_args!("[matches] saving {}: {error}", self.path.display()));
                }
            }
            Err(error) => crate::log_line(format_args!("[matches] encoding: {error}")),
        }
    }

    /// Matches that should be reported now.
    async fn due(&self, now: u64) -> Vec<u64> {
        self.matches
            .lock()
            .await
            .iter()
            .filter(|m| !m.known && now.saturating_sub(m.ended_at) < REPORT_WINDOW_S)
            .filter(|m| match m.last_report_at {
                None => true,
                Some(last) => now.saturating_sub(last) >= backoff_s(m.reports, m.salts_sent),
            })
            .map(|m| m.match_id)
            .collect()
    }

    /// Matches whose download key deadlock-api.com still needs, with their times.
    async fn without_salts(&self, now: u64) -> Vec<Wanted> {
        self.matches
            .lock()
            .await
            .iter()
            .filter(|m| !m.known && !m.salts_sent && now.saturating_sub(m.ended_at) < SALTS_WINDOW_S)
            .filter_map(|m| Some(Wanted { match_id: m.match_id, started_at: m.started_at?, ended_at: m.ended_at }))
            .collect()
    }

    /// Those of `ids` whose download key was handed over.
    async fn with_salts(&self, ids: &[u64]) -> Vec<u64> {
        self.matches.lock().await.iter().filter(|m| m.salts_sent && ids.contains(&m.match_id)).map(|m| m.match_id).collect()
    }

    /// The next report then asks right away whether the match has arrived.
    async fn salts_sent(&self, ids: &[u64]) {
        let mut matches = self.matches.lock().await;
        for m in matches.iter_mut().filter(|m| ids.contains(&m.match_id)) {
            m.salts_sent = true;
            m.reports = 0;
        }
        self.save(&matches);
    }

    /// The API answered with this match's details. Returns false if that was known.
    pub async fn has_arrived(&self, match_id: u64) -> bool {
        self.mark(&[], &[match_id], now_s()).await
    }

    async fn mark(&self, reported: &[u64], known: &[u64], now: u64) -> bool {
        let mut matches = self.matches.lock().await;
        let mut changed = false;
        for m in matches.iter_mut() {
            if known.contains(&m.match_id) && !m.known {
                m.known = true;
                m.end = None;
                changed = true;
            }
            if reported.contains(&m.match_id) {
                m.reports += 1;
                m.last_report_at = Some(now);
                changed = true;
            }
        }
        if changed {
            self.save(&matches);
        }
        changed
    }
}

/// 2 min after the first report, then 10, 30 and every 60 minutes. With its download key a match
/// is there within minutes, so the first five follow every 2 min.
fn backoff_s(reports: u32, salts_sent: bool) -> u64 {
    match reports {
        0 => 0,
        2..=5 if salts_sent => 120,
        1 => 120,
        2 => 600,
        3 => 1800,
        _ => 3600,
    }
}

pub fn now_s() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Blocks only the reports when they fail: the pages ask the same endpoint for matches to show.
const REPORT_KEY: &str = "/v1/matches/metadata?report";

/// One bulk metadata request: matches in the answer are stored already, the others are
/// queued by the request itself.
async fn report(api: &ApiClient, ids: &[u64]) -> Result<Vec<u64>, String> {
    let list = ids.iter().map(u64::to_string).collect::<Vec<_>>().join(",");
    let path = format!("/v1/matches/metadata?match_ids={list}&include_info=true");
    api.check_blocked(REPORT_KEY).await.map_err(|e| e.to_string())?;
    let response = api
        .request(&path)
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(|e| format!("network: {e}"))?;
    let status = response.status();
    crate::log_line(format_args!("[matches] reported {list} -> {}", status.as_u16()));
    if status.as_u16() == 404 {
        return Ok(Vec::new());
    }
    if !status.is_success() {
        let error = api.fail(REPORT_KEY, response, Duration::from_secs(300)).await;
        return Err(format!("HTTP {status}: {}", error.message));
    }
    let body: serde_json::Value = response.json().await.map_err(|e| e.to_string())?;
    Ok(body
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| m["match_id"].as_u64())
        .collect())
}

/// The bulk endpoint lists a match minutes after its details are there (match of 2026-12-27).
/// The answer stays in the cache for the pages.
async fn has_details(api: &ApiClient, id: u64) -> bool {
    api.get_text(&format!("/v1/matches/{id}/metadata?disable_steam=true")).await.is_ok()
}

/// Looks for due matches every 45 seconds. `enabled` is read each round (settings toggle).
pub async fn run_reporter(
    api: std::sync::Arc<ApiClient>,
    store: std::sync::Arc<LocalMatches>,
    enabled: impl Fn() -> bool + Send + 'static,
    on_change: impl Fn() + Send + 'static,
) {
    loop {
        // Give the server a moment after the lobby closed before the first report.
        tokio::time::sleep(Duration::from_secs(45)).await;
        if !enabled() {
            continue;
        }
        let now = now_s();
        let due = store.due(now).await;
        if due.is_empty() {
            continue;
        }
        match report(&api, &due).await {
            Ok(mut known) => {
                for id in store.with_salts(&due).await {
                    if !known.contains(&id) && has_details(&api, id).await {
                        known.push(id);
                    }
                }
                if store.mark(&due, &known, now).await {
                    on_change();
                }
            }
            Err(error) => crate::log_line(format_args!("[matches] report failed: {error}")),
        }
    }
}

const SALTS_PATH: &str = "/v1/matches/salts";

/// Deadlock runs and the player is neither in a match nor on the way into one.
fn between_matches(phase: GamePhase) -> bool {
    matches!(phase, GamePhase::MainMenu | GamePhase::Hideout | GamePhase::PartyHideout | GamePhase::InQueue | GamePhase::PostMatch)
}

fn salts_due(m: &Wanted, looked: Option<&(usize, u64)>, now: u64) -> bool {
    match looked {
        None => now >= m.ended_at + SALTS_AFTER_S,
        Some(&(tries, last)) => SALTS_AGAIN_S.get(tries - 1).is_some_and(|wait| now >= last + wait),
    }
}

/// `tries` counts the failed ones, `last` is when the newest of them was.
fn send_due(tries: usize, last: u64, now: u64) -> bool {
    let wait = tries.checked_sub(1).map_or(0, |i| SALTS_AGAIN_S[i.min(SALTS_AGAIN_S.len() - 1)]);
    now >= last + wait
}

/// Hands the download keys of just finished matches to deadlock-api.com. Deadlock is read only
/// between matches; a match that begins meanwhile ends the reading.
pub async fn run_salts(api: Arc<ApiClient>, store: Arc<LocalMatches>, game: Arc<RwLock<GameState>>, enabled: Arc<AtomicBool>) {
    // How often each match's key was looked for since the app started, and when last.
    let mut looked: std::collections::HashMap<u64, (usize, u64)> = std::collections::HashMap::new();
    // Keys that were found but not handed over yet, how often that failed, and when last.
    let mut found: Vec<Salts> = Vec::new();
    let (mut failed, mut failed_at) = (0, 0);
    loop {
        tokio::time::sleep(Duration::from_secs(5)).await;
        let phase = game.read().await.phase;
        // A key that was found can also be sent once the game is closed.
        if !enabled.load(Ordering::Relaxed) || !(between_matches(phase) || phase == GamePhase::NotRunning) {
            continue;
        }
        let now = now_s();
        let mut wanted = store.without_salts(now).await;
        looked.retain(|id, _| wanted.iter().any(|m| m.match_id == *id));
        found.retain(|s| wanted.iter().any(|m| m.match_id == s.match_id));
        wanted.retain(|m| !found.iter().any(|s| s.match_id == m.match_id));
        if between_matches(phase) && wanted.iter().any(|m| salts_due(m, looked.get(&m.match_id), now)) {
            let Some(new) = look_for_salts(&wanted, &game, &enabled).await else { continue };
            for m in &wanted {
                let tries = looked.entry(m.match_id).or_default();
                *tries = (tries.0 + 1, now_s());
            }
            if !new.is_empty() {
                found.extend(new);
                failed = 0;
            }
        }
        if found.is_empty() || !send_due(failed, failed_at, now_s()) {
            continue;
        }
        match send_salts(&api, &found).await {
            Ok(()) => {
                store.salts_sent(&found.iter().map(|s| s.match_id).collect::<Vec<_>>()).await;
                found.clear();
            }
            Err(error) => {
                (failed, failed_at) = (failed + 1, now_s());
                crate::log_line(format_args!("[salts] sending failed: {error}"));
            }
        }
    }
}

/// Reads the game once for the keys of `wanted`. None when a match began meanwhile.
async fn look_for_salts(wanted: &[Wanted], game: &Arc<RwLock<GameState>>, enabled: &Arc<AtomicBool>) -> Option<Vec<Salts>> {
    let started = Instant::now();
    let (of, state, on) = (wanted.to_vec(), game.clone(), enabled.clone());
    let may_read = move || on.load(Ordering::Relaxed) && state.try_read().is_ok_and(|s| between_matches(s.phase));
    let read = tauri::async_runtime::spawn_blocking(move || salts::read_game(&of, may_read)).await;
    let ms = started.elapsed().as_millis();
    let found = match read.unwrap_or_else(|e| Err(e.to_string())) {
        Ok(None) => {
            crate::log_line(format_args!("[salts] a match began -> stopped reading ({ms} ms)"));
            return None;
        }
        Ok(Some(found)) => found,
        Err(error) => {
            crate::log_line(format_args!("[salts] reading failed: {error} ({ms} ms)"));
            Vec::new()
        }
    };
    crate::log_line(format_args!("[salts] looked for {} matches -> {} found ({ms} ms)", wanted.len(), found.len()));
    Some(found)
}

async fn send_salts(api: &ApiClient, salts: &[Salts]) -> Result<(), String> {
    api.check_blocked(SALTS_PATH).await.map_err(|e| e.to_string())?;
    let response = api
        .post(SALTS_PATH)
        .json(salts)
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(|e| format!("network: {e}"))?;
    let status = response.status();
    let ids = salts.iter().map(|s| s.match_id.to_string()).collect::<Vec<_>>().join(",");
    crate::log_line(format_args!("[salts] sent {ids} -> {}", status.as_u16()));
    if status.is_success() {
        return Ok(());
    }
    let error = api.fail(SALTS_PATH, response, Duration::from_secs(300)).await;
    Err(format!("HTTP {status}: {}", error.message))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(id: u64, ended_at: u64) -> LocalMatch {
        LocalMatch {
            match_id: id,
            account_id: Some(1),
            hero_key: Some("inferno".into()),
            match_mode: "Unranked".into(),
            started_at: None,
            ended_at,
            known: false,
            reports: 0,
            last_report_at: None,
            salts_sent: false,
            end: None,
        }
    }

    #[tokio::test]
    async fn reports_with_backoff_until_known() {
        let dir = std::env::temp_dir().join(format!("dc-matches-{}", std::process::id()));
        let t = 1_000_000;
        let store = LocalMatches::load(&dir);
        assert!(store.record(entry(10, t)).await);
        assert!(!store.record(entry(10, t)).await, "recorded twice");
        assert!(store.record(entry(11, t - REPORT_WINDOW_S)).await);

        assert_eq!(store.due(t).await, vec![10], "old match is not reported");
        store.mark(&[10], &[], t).await;
        assert!(store.due(t + 60).await.is_empty(), "waits after the first report");
        assert_eq!(store.due(t + 120).await, vec![10]);
        store.mark(&[10], &[10], t + 120).await;
        assert!(store.due(t + 10_000).await.is_empty(), "known matches are done");

        let reloaded = LocalMatches::load(&dir);
        assert!(reloaded.list().await.iter().any(|m| m.match_id == 10 && m.known));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn salts_are_wanted_until_sent_and_the_match_is_asked_for_right_after() {
        let dir = std::env::temp_dir().join(format!("dc-matches-salts-{}", std::process::id()));
        let t = 1_000_000;
        let store = LocalMatches::load(&dir);
        store.record(LocalMatch { started_at: Some(t - 1800), ..entry(40, t) }).await;
        store.record(entry(41, t)).await;
        let wanted = store.without_salts(t + 20).await;
        assert_eq!(wanted, [Wanted { match_id: 40, started_at: t - 1800, ended_at: t }], "without a start it cannot be told apart");
        assert!(store.without_salts(t + SALTS_WINDOW_S).await.is_empty());

        store.mark(&[40, 41], &[], t + 20).await;
        store.salts_sent(&[40]).await;
        assert!(store.without_salts(t + 20).await.is_empty());
        assert_eq!(store.due(t + 21).await, [40]);
        assert!(LocalMatches::load(&dir).list().await.iter().any(|m| m.match_id == 40 && m.salts_sent));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_match_with_its_key_is_asked_for_more_often_at_first() {
        assert_eq!([1, 2, 5, 6].map(|n| backoff_s(n, true)), [120, 120, 120, 3600]);
        assert_eq!([1, 2, 5, 6].map(|n| backoff_s(n, false)), [120, 600, 3600, 3600]);
    }

    #[test]
    fn the_tries_for_an_older_match_do_not_follow_each_other_at_once() {
        let m = Wanted { match_id: 1, started_at: 0, ended_at: 1000 };
        assert!(!salts_due(&m, None, 1010) && salts_due(&m, None, 9000));
        assert!(!salts_due(&m, Some(&(1, 9000)), 9010) && salts_due(&m, Some(&(1, 9000)), 9060));
        assert!(!salts_due(&m, Some(&(4, 9000)), 99_000), "given up");
    }

    #[test]
    fn a_key_that_was_not_taken_is_sent_again_with_waits() {
        assert!(send_due(0, 0, 1000), "a new key goes out at once");
        assert!(!send_due(1, 1000, 1059) && send_due(1, 1000, 1060));
        assert!(!send_due(9, 1000, 1599) && send_due(9, 1000, 1600), "until the match is too old");
    }

    #[test]
    fn the_game_is_never_read_in_a_match() {
        for phase in [GamePhase::MatchIntro, GamePhase::InMatch, GamePhase::Spectating, GamePhase::NotRunning] {
            assert!(!between_matches(phase), "{phase:?}");
        }
        assert!(between_matches(GamePhase::Hideout));
    }

    #[tokio::test]
    async fn the_end_stays_until_the_api_has_the_match() {
        let dir = std::env::temp_dir().join(format!("dc-matches-end-{}", std::process::id()));
        let end = |won| MatchEnd { clock_s: 1800, won, players: Vec::new(), souls: Vec::new() };
        let store = LocalMatches::load(&dir);
        store.record(LocalMatch { end: Some(end(None)), ..entry(30, 1_000_000) }).await;
        assert!(store.set_end(30, end(Some(true))).await);
        assert!(!store.set_end(30, end(Some(true))).await, "nothing new");
        assert!(!store.set_end(31, end(None)).await, "not recorded");
        assert_eq!(LocalMatches::load(&dir).list().await[0].end, Some(end(Some(true))));

        store.mark(&[30], &[30], 1_000_100).await;
        assert_eq!(store.list().await[0].end, None);
        assert!(!store.set_end(30, end(None)).await);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn a_match_that_never_began_is_not_kept() {
        let dir = std::env::temp_dir().join(format!("dc-matches-cancelled-{}", std::process::id()));
        let t = 1_000_000;
        let cancelled = LocalMatch { hero_key: None, started_at: Some(t - 122), ..entry(20, t) };
        let dropped_out = LocalMatch { started_at: Some(t - 122), ..entry(21, t) };
        let hero_missed = LocalMatch { hero_key: None, started_at: Some(t - 1800), ..entry(22, t) };
        std::fs::create_dir_all(&dir).unwrap();
        let stored = serde_json::to_string(&[&cancelled, &dropped_out]).unwrap();
        std::fs::write(dir.join(FILE_NAME), stored).unwrap();

        let store = LocalMatches::load(&dir);
        assert!(!store.record(cancelled).await);
        assert!(store.record(hero_missed).await);
        let ids: Vec<_> = store.list().await.iter().map(|m| m.match_id).collect();
        assert_eq!(ids, vec![22, 21]);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
