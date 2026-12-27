//! Who plays in a match. Three sources, cheapest first:
//! 0. The build loader mod reads the account ids from the game's HUD and logs them
//!    ("[DeadlockStats] players 12/12: a0:123 b0:456 …", Team1/Team2 from the ranked summary,
//!    turned into own/enemy by `HudRoster::orient`). Free, there as the match starts; needs the
//!    mod. While a hero is missing it does not count as complete, so the broadcast is asked too.
//! 1. `/v1/matches/active?account_id=…`: free, but only covers the top 200 matches.
//! 2. `/v1/matches/demo/live/query`: SQL over the match's live broadcast. Spectating a
//!    match is rate limited (without a key: 6/h per IP, 300/h for all keyless users), so
//!    every roster is cached for the session and the stream is closed as soon as all
//!    players are known.

use crate::api::{ApiClient, ApiError};
use crate::steam::account_id_from_steam_id64;
use crate::log::state::{GamePhase, GameState};
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tokio::sync::{Mutex, RwLock};

const LIVE_QUERY_PATH: &str = "/v1/matches/demo/live/query";
const ROSTER_SQL: &str = r#"SELECT entity_index, "m_steamID", "m_iszPlayerName", "m_iTeamNum", "m_PlayerDataGlobal__m_nHeroID" FROM CCitadelPlayerController WHERE "m_steamID" IS NOT NULL"#;
/// Rows stream every tick; past this much data the roster will not get more complete.
const MAX_STREAM_BYTES: usize = 32 * 1024 * 1024;
/// Wait after the server reports that too many live queries run at once.
const LIVE_BUSY_WAIT_S: u64 = 60;
/// Keyless spectates we allow ourselves per hour (the API allows 6 per IP).
const KEYLESS_SPECTATES_PER_HOUR: usize = 5;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RosterPlayer {
    pub account_id: u64,
    pub name: Option<String>,
    /// 0 or 1 (the broadcast's team numbers 2 and 3 are mapped down).
    pub team: u8,
    pub hero_id: u32,
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
pub enum RosterSource {
    /// Read from the game's HUD by the build loader mod. Teams are relative there: 0 is the
    /// local player's team, 1 the enemies.
    Hud,
    ActiveMatches,
    LiveBroadcast,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Roster {
    pub match_id: u64,
    pub source: RosterSource,
    pub players: Vec<RosterPlayer>,
    pub complete: bool,
    pub elapsed_ms: u64,
    pub bytes_read: usize,
}

/// What the live view shows: the tracker's latest result for the current match.
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveRoster {
    pub match_id: Option<u64>,
    pub roster: Option<Roster>,
    pub loading: bool,
    pub error: Option<ApiError>,
    pub attempts: u32,
    /// Seconds until the next automatic attempt, if one is planned.
    pub next_retry_s: Option<u64>,
}

#[derive(Default)]
pub struct RosterService {
    /// Never held across an await: the tracker writes to it while a request is on its way.
    cache: std::sync::Mutex<HashMap<u64, Roster>>,
    /// Matches spectated in the last hour. Asking for the same match again is free: the
    /// API serves a match spectated within the hour from its own cache.
    spectates: Mutex<VecDeque<(Instant, u64)>>,
    live: Mutex<LiveRoster>,
    refresh: AtomicBool,
    /// The latest roster line of the mod, until the tracker takes it.
    hud: std::sync::Mutex<Option<(Instant, HudRoster)>>,
}

/// The players the mod read from the HUD.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HudRoster {
    pub players: Vec<RosterPlayer>,
    /// Players the game shows in the match, as the mod counted them.
    pub total: usize,
    /// Teams came as the game's Team1/Team2 (`a`/`b`), not yet as own/enemy; see `orient`.
    pub raw_teams: bool,
}

impl HudRoster {
    /// Turns raw Team1/Team2 into 0 = the local player's team, 1 = enemies. False while the
    /// local player is not in the list, so the sides cannot be told apart.
    pub fn orient(&mut self, local_account: Option<u64>) -> bool {
        if !self.raw_teams {
            return true;
        }
        let Some(me) = local_account.and_then(|id| self.players.iter().find(|p| p.account_id == id)) else {
            return false;
        };
        if me.team == 1 {
            for p in &mut self.players {
                p.team = 1 - p.team;
            }
        }
        self.raw_teams = false;
        true
    }
}

impl PartialEq for RosterPlayer {
    fn eq(&self, other: &Self) -> bool {
        self.account_id == other.account_id && self.team == other.team && self.hero_id == other.hero_id
    }
}
impl Eq for RosterPlayer {}

/// Parses "[DeadlockStats] players 12/12: f12:123456789 e7:987654321 …": per player `f` (the local
/// player's team) or `e` (enemy), or the game's own `a` (Team1) or `b` (Team2), then the hero id
/// (0 if unknown) and the account id. One line uses one kind of marker.
pub fn parse_hud_line(line: &str) -> Option<HudRoster> {
    let rest = line.split("[DeadlockStats] players ").nth(1)?;
    let (count, list) = rest.split_once(':')?;
    let total = count.split('/').nth(1)?.trim().parse().ok()?;
    let mut players: Vec<RosterPlayer> = Vec::new();
    let mut raw_teams = false;
    for token in list.split_whitespace() {
        let mut chars = token.chars();
        let team = match chars.next()? {
            'f' => 0,
            'e' => 1,
            'a' => {
                raw_teams = true;
                0
            }
            'b' => {
                raw_teams = true;
                1
            }
            _ => return None,
        };
        let (hero, account) = chars.as_str().split_once(':')?;
        let account_id: u64 = account.parse().ok()?;
        if account_id == 0 || players.iter().any(|p| p.account_id == account_id) {
            continue;
        }
        players.push(RosterPlayer { account_id, name: None, team, hero_id: hero.parse().ok()? });
    }
    Some(HudRoster { players, total, raw_teams })
}

impl RosterService {
    pub async fn roster(
        &self,
        api: &ApiClient,
        match_id: u64,
        own_account_id: Option<u64>,
        expected_players: usize,
    ) -> Result<Roster, ApiError> {
        let cached = self.cache.lock().expect("lock").get(&match_id).cloned();
        if let Some(roster) = cached.filter(|r| is_complete(r, expected_players)) {
            return Ok(roster);
        }

        if let Some(account_id) = own_account_id {
            match from_active_matches(api, match_id, account_id).await {
                Ok(Some(roster)) => {
                    self.keep(&roster);
                    return Ok(roster);
                }
                Ok(None) => {}
                // The list only covers the top matches anyway; the broadcast may still answer.
                Err(error) => crate::log_line(format_args!("[roster] active matches: {error}")),
            }
        }

        self.take_spectate_slot(api.has_api_key(), match_id).await?;
        let roster = from_live_broadcast(api, match_id, expected_players, LIVE_STREAM_TIMEOUT).await?;
        self.keep(&roster);
        Ok(roster)
    }

    fn keep(&self, roster: &Roster) {
        self.cache.lock().expect("lock").insert(roster.match_id, roster.clone());
    }

    async fn take_spectate_slot(&self, has_key: bool, match_id: u64) -> Result<(), ApiError> {
        if has_key {
            return Ok(());
        }
        let mut spectates = self.spectates.lock().await;
        let hour = Duration::from_secs(3600);
        while spectates.front().is_some_and(|(t, _)| t.elapsed() > hour) {
            spectates.pop_front();
        }
        if spectates.iter().any(|(_, id)| *id == match_id) {
            return Ok(());
        }
        if spectates.len() >= KEYLESS_SPECTATES_PER_HOUR {
            let wait = hour.saturating_sub(spectates.front().map(|(t, _)| t.elapsed()).unwrap_or_default());
            return Err(ApiError {
                status: Some(429),
                message: "local spectate budget used up (5 matches per hour without API key)".into(),
                retry_after_s: Some(wait.as_secs()),
            });
        }
        spectates.push_back((Instant::now(), match_id));
        Ok(())
    }

    /// Called for every "[DeadlockStats] ..." line of console.log; the tracker picks the roster up
    /// within a second.
    pub fn on_mod_line(&self, line: &str) {
        if !line.contains("[DeadlockStats] players ") {
            return;
        }
        match parse_hud_line(line) {
            Some(hud) => *self.hud.lock().expect("lock") = Some((Instant::now(), hud)),
            None => crate::log_line(format_args!("[roster] unreadable players line from the mod")),
        }
    }

    pub async fn live(&self) -> LiveRoster {
        self.live.lock().await.clone()
    }

    /// Asks the tracker for a new attempt now, even if the roster looks complete.
    pub async fn request_refresh(&self) {
        if let Some(match_id) = self.live.lock().await.match_id {
            self.cache.lock().expect("lock").remove(&match_id);
        }
        self.refresh.store(true, Ordering::Relaxed);
    }
}

/// Complete for the mode known now. While players load in, eight of them look like Street
/// Brawl; a roster of 8 is not complete once the match turns out to have 12.
fn is_complete(roster: &Roster, expected_players: usize) -> bool {
    roster.complete && roster.players.len() >= expected_players
}

/// Delay before attempt `n + 1` while the roster is incomplete.
fn retry_delay(attempts: u32) -> Duration {
    Duration::from_secs(match attempts {
        0..=2 => 15,
        3..=5 => 30,
        _ => 60,
    })
}
const MAX_ATTEMPTS: u32 = 15;
/// How long one live query may run. The server retries Valve's relay for a minute before it
/// sends its verdict, so a shorter wait never sees why a broadcast failed.
const LIVE_STREAM_TIMEOUT: Duration = Duration::from_secs(80);
/// The start of the error for a broadcast Valve assigned but never started. The server keeps
/// the broadcast for the match, so trying again cannot help.
pub const NEVER_STARTED: &str = "Valve never started the live broadcast of this match";
/// The first spectate waits this long after the game state turns to GameInProgress. The API
/// keeps a match's broadcast address for an hour; one asked for while the lobby was still
/// loading never starts, which left the player list empty for whole matches.
const FIRST_TRY_AFTER_START: Duration = Duration::from_secs(30);

/// How often the tracker looks at the game state and the mod's roster line.
const TICK: Duration = Duration::from_secs(1);
/// A roster line and the match it belongs to are read in either order, so a line this much older
/// than the match still counts for it.
const HUD_LEAD: Duration = Duration::from_secs(2);

/// Follows the game state and keeps the live roster of the current match up to date, so
/// every window shows the same roster without fetching it itself.
pub async fn track(
    service: Arc<RosterService>,
    api: Arc<ApiClient>,
    game: Arc<RwLock<GameState>>,
    emit: impl Fn(&LiveRoster) + Send + 'static,
) {
    let mut tracker = Tracker {
        service: service.clone(),
        game,
        emit,
        next_try: Instant::now(),
        in_progress_since: None,
        gave_up: false,
        match_since: Instant::now(),
        last_match_accounts: Vec::new(),
        hud: None,
    };
    loop {
        let now = tracker.round().await;
        // A click before the game runs is kept until it does.
        let manual = now.started && service.refresh.swap(false, Ordering::Relaxed);
        let due = now.started && !now.complete && !tracker.gave_up && now.attempts < MAX_ATTEMPTS && Instant::now() >= tracker.next_try;
        if let Some(match_id) = now.match_id.filter(|_| due || manual) {
            tracker.set_loading().await;
            // The broadcast can take over a minute. The HUD's list is read meanwhile, and once it is
            // complete, or the match is over, the request is dropped, which closes the stream.
            let request = service.roster(&api, match_id, now.account_id, now.expected);
            tokio::pin!(request);
            let result = loop {
                tokio::select! {
                    result = &mut request => break Some(result),
                    () = tokio::time::sleep(TICK) => {
                        let later = tracker.round().await;
                        if later.match_id != Some(match_id) || (later.complete && !now.complete) {
                            break None;
                        }
                    }
                }
            };
            tracker.finish(match_id, now.expected, result).await;
        }
        tokio::time::sleep(TICK).await;
    }
}

/// What the tracker remembers between two rounds.
struct Tracker<F> {
    service: Arc<RosterService>,
    game: Arc<RwLock<GameState>>,
    emit: F,
    next_try: Instant,
    in_progress_since: Option<Instant>,
    /// Set when Valve never started the match's broadcast; only "Load now" tries again.
    gave_up: bool,
    /// When the current match was first seen, and the account ids of the one before it: the HUD
    /// can still show the last match (or the hideout) for a moment.
    match_since: Instant,
    last_match_accounts: Vec<u64>,
    /// The mod's latest list, until it can be used: the match id or the own account may follow it.
    hud: Option<(Instant, HudRoster)>,
}

/// The current match as one round saw it.
struct Round {
    /// None outside a match.
    match_id: Option<u64>,
    account_id: Option<u64>,
    expected: usize,
    /// The game has been running long enough for the first spectate.
    started: bool,
    complete: bool,
    attempts: u32,
}

impl<F: Fn(&LiveRoster)> Tracker<F> {
    /// Looks at the game state once: starts over for a new match and takes the mod's roster line.
    async fn round(&mut self) -> Round {
        let (in_progress, match_id, account_id, expected) = {
            let g = self.game.read().await;
            (g.phase == GamePhase::InMatch, g.match_id.filter(|_| g.in_match()), g.local_account_id, g.expected_players())
        };
        if !in_progress {
            self.in_progress_since = None;
        } else if self.in_progress_since.is_none() {
            self.in_progress_since = Some(Instant::now());
        }
        // Not before the game runs: neither by itself nor by "Load now".
        let started = self.in_progress_since.is_some_and(|since| since.elapsed() >= FIRST_TRY_AFTER_START);

        let service = self.service.clone();
        let mut live = service.live.lock().await;
        if match_id.is_some() && live.match_id != match_id {
            if let Some(old) = &live.roster {
                self.last_match_accounts = accounts_of(&old.players);
            }
            self.match_since = Instant::now();
            self.next_try = Instant::now();
            self.gave_up = false;
            *live = LiveRoster { match_id, ..LiveRoster::default() };
            (self.emit)(&live);
        }
        if let Some(match_id) = match_id {
            self.take_hud(&mut live, match_id, account_id, expected, started);
        }
        Round {
            match_id,
            account_id,
            expected,
            started,
            complete: live.roster.as_ref().is_some_and(|r| is_complete(r, expected)),
            attempts: live.attempts,
        }
    }

    /// The mod's roster from the HUD: free and early, so it is taken whenever it is there.
    fn take_hud(&mut self, live: &mut LiveRoster, match_id: u64, account_id: Option<u64>, expected: usize, started: bool) {
        if let Some(newer) = self.service.hud.lock().expect("lock").take() {
            self.hud = Some(newer);
        }
        let Some((received, mut hud)) = self.hud.take() else { return };
        if received + HUD_LEAD < self.match_since || hud.players.is_empty() {
            return;
        }
        // The last match can still be on screen while the new one loads. Once this one runs, the
        // same players mean a rematch.
        let last_match = !started && accounts_of(&hud.players) == self.last_match_accounts;
        if last_match || !hud.orient(account_id) {
            self.hud = Some((received, hud));
            return;
        }
        let wanted = expected.max(hud.total);
        // A complete list (heroes and all, e.g. from the broadcast) is never replaced by the HUD's,
        // unless it counted as complete while the match was taken for a smaller one.
        if live.roster.as_ref().is_some_and(|old| is_complete(old, wanted) || fullness(&hud.players) < fullness(&old.players)) {
            return;
        }
        let roster = Roster {
            match_id,
            source: RosterSource::Hud,
            // Without heroes the broadcast is still asked; the HUD list shows meanwhile.
            complete: hud.players.len() >= wanted && hud.players.iter().all(|p| p.hero_id != 0),
            players: hud.players,
            elapsed_ms: 0,
            bytes_read: 0,
        };
        crate::log_line(format_args!(
            "[roster] {} players from the HUD{}",
            roster.players.len(),
            if roster.complete { ", complete" } else { "" }
        ));
        self.service.keep(&roster);
        if is_complete(&roster, expected) {
            live.next_retry_s = None;
        }
        live.roster = Some(roster);
        live.error = None;
        (self.emit)(live);
    }

    async fn set_loading(&self) {
        let mut live = self.service.live.lock().await;
        live.loading = true;
        live.next_retry_s = None;
        (self.emit)(&live);
    }

    /// Takes the answer of an attempt; `None` means it was dropped because nobody needs it anymore.
    async fn finish(&mut self, match_id: u64, expected: usize, result: Option<Result<Roster, ApiError>>) {
        let mut live = self.service.live.lock().await;
        if live.match_id != Some(match_id) {
            return;
        }
        live.loading = false;
        let Some(result) = result else {
            crate::log_line(format_args!("[roster] attempt dropped: the list is complete or the match is over"));
            (self.emit)(&live);
            return;
        };
        live.attempts += 1;
        let mut delay = retry_delay(live.attempts);
        match result {
            Ok(roster) => {
                crate::log_line(format_args!(
                    "[roster] attempt {}: {} players from {:?}{} ({} KiB in {} ms)",
                    live.attempts,
                    roster.players.len(),
                    roster.source,
                    if roster.complete { ", complete" } else { "" },
                    roster.bytes_read / 1024,
                    roster.elapsed_ms
                ));
                // A later, smaller answer must not replace a fuller one.
                if live.roster.as_ref().is_none_or(|old| fullness(&roster.players) >= fullness(&old.players)) {
                    live.roster = Some(roster);
                }
                live.error = None;
            }
            Err(error) => {
                crate::log_line(format_args!("[roster] attempt {}: {} ({:?})", live.attempts, error.message, error.status));
                self.gave_up = error.message.starts_with(NEVER_STARTED);
                if let Some(wait) = error.retry_after_s {
                    delay = delay.max(Duration::from_secs(wait));
                }
                live.error = Some(error);
            }
        }
        let complete = live.roster.as_ref().is_some_and(|r| is_complete(r, expected));
        live.next_retry_s = (!complete && !self.gave_up && live.attempts < MAX_ATTEMPTS).then_some(delay.as_secs());
        self.next_try = Instant::now() + delay;
        (self.emit)(&live);
    }
}

/// More players first, then more known heroes.
fn fullness(players: &[RosterPlayer]) -> (usize, usize) {
    (players.len(), players.iter().filter(|p| p.hero_id != 0).count())
}

fn accounts_of(players: &[RosterPlayer]) -> Vec<u64> {
    let mut ids: Vec<u64> = players.iter().map(|p| p.account_id).collect();
    ids.sort_unstable();
    ids
}

async fn from_active_matches(
    api: &ApiClient,
    match_id: u64,
    account_id: u64,
) -> Result<Option<Roster>, ApiError> {
    let started = Instant::now();
    let body = api
        .get_json(&format!("/v1/matches/active?account_id={account_id}"))
        .await?;
    let Some(found) = body
        .as_array()
        .and_then(|matches| matches.iter().find(|m| m["match_id"].as_u64() == Some(match_id)))
    else {
        return Ok(None);
    };
    let players: Vec<RosterPlayer> = found["players"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|p| {
            Some(RosterPlayer {
                account_id: p["account_id"].as_u64()?,
                name: None,
                team: p["team"].as_u64().unwrap_or(0) as u8,
                hero_id: p["hero_id"].as_u64().unwrap_or(0) as u32,
            })
        })
        .collect();
    Ok(Some(Roster {
        match_id,
        source: RosterSource::ActiveMatches,
        complete: !players.is_empty(),
        players,
        elapsed_ms: started.elapsed().as_millis() as u64,
        bytes_read: 0,
    }))
}

/// Streams the live roster query until `expected_players` players with a hero are known,
/// the stream ends, or `timeout` passes. Returns what was collected.
pub async fn from_live_broadcast(
    api: &ApiClient,
    match_id: u64,
    expected_players: usize,
    timeout: Duration,
) -> Result<Roster, ApiError> {
    api.check_blocked(LIVE_QUERY_PATH).await?;
    let started = Instant::now();
    let url = format!(
        "{LIVE_QUERY_PATH}?match_id={match_id}&query={}",
        encode_query_value(ROSTER_SQL)
    );
    let request = api.request(&url).header(reqwest::header::ACCEPT, "text/event-stream").send();
    let mut response = tokio::time::timeout(timeout, request)
        .await
        .map_err(|_| ApiError::new("deadlock-api.com did not answer the live query"))?
        .map_err(|error| ApiError::new(format!("network: {error}")))?;

    if !response.status().is_success() {
        return Err(api.fail(LIVE_QUERY_PATH, response, Duration::from_secs(60)).await);
    }

    let mut parser = SseRosterParser::default();
    let mut bytes_read = 0usize;
    loop {
        if parser.complete(expected_players) || bytes_read > MAX_STREAM_BYTES {
            break;
        }
        let remaining = timeout.saturating_sub(started.elapsed());
        if remaining.is_zero() {
            break;
        }
        match tokio::time::timeout(remaining, response.chunk()).await {
            Ok(Ok(Some(chunk))) => {
                bytes_read += chunk.len();
                parser.push(&chunk);
                if let Some(error) = parser.error.take() {
                    if error.status == Some(429) {
                        api.block(LIVE_QUERY_PATH, Duration::from_secs(LIVE_BUSY_WAIT_S)).await;
                    }
                    return Err(explain_server_error(error));
                }
            }
            // End of stream or timeout: return what is known.
            Ok(Ok(None)) | Err(_) => break,
            Ok(Err(error)) => return Err(ApiError::new(format!("stream: {error}"))),
        }
    }
    // Dropping the response closes the stream, which frees the server-side query slot.
    drop(response);

    let players = parser.players();
    if players.is_empty()
        && let Some(status) = &parser.status
        && status.contains("not ready")
    {
        crate::log_line(format_args!("[roster] server: {status}"));
        return Err(ApiError::new("Valve's broadcast of this match is not ready yet"));
    }
    if players.is_empty() {
        return Err(ApiError::new(format!(
            "the broadcast sent no players ({} KiB in {:.0} s)",
            bytes_read / 1024,
            started.elapsed().as_secs_f32()
        )));
    }
    Ok(Roster {
        match_id,
        source: RosterSource::LiveBroadcast,
        complete: parser.complete(expected_players),
        players,
        elapsed_ms: started.elapsed().as_millis() as u64,
        bytes_read,
    })
}

/// Puts the server's error for a broadcast Valve never started into words for the player list.
fn explain_server_error(error: ApiError) -> ApiError {
    // The server's words: "Valve's relay never started this match's broadcast …".
    if !error.message.contains("never started") {
        return error;
    }
    crate::log_line(format_args!("[roster] server: {}", error.message));
    ApiError {
        status: error.status,
        message: format!(
            "{NEVER_STARTED}. This happens for some matches on Valve's side, so the player list stays empty. \
             Enemy heroes still show if the in-game mod is installed."
        ),
        retry_after_s: None,
    }
}

/// Collects `data:` rows of the live query, keyed by controller entity, latest row wins.
#[derive(Default)]
pub struct SseRosterParser {
    /// The line the last chunk ended in. Bytes: a chunk can also end inside a character.
    buffer: Vec<u8>,
    event: String,
    data: String,
    by_entity: BTreeMap<i64, RosterPlayer>,
    pub error: Option<ApiError>,
    /// The server's last `status` event, e.g. while Valve's broadcast relay is not ready yet.
    pub status: Option<String>,
}

impl SseRosterParser {
    pub fn push(&mut self, chunk: impl AsRef<[u8]>) {
        self.buffer.extend_from_slice(chunk.as_ref());
        let mut lines = std::mem::take(&mut self.buffer);
        let complete = lines.iter().rposition(|&b| b == b'\n').map_or(0, |pos| pos + 1);
        self.buffer = lines.split_off(complete);
        for line in String::from_utf8_lossy(&lines).lines() {
            if line.is_empty() {
                self.dispatch();
            } else if let Some(value) = line.strip_prefix("event:") {
                self.event = value.trim().to_string();
            } else if let Some(value) = line.strip_prefix("data:") {
                if !self.data.is_empty() {
                    self.data.push('\n');
                }
                self.data.push_str(value.trim_start());
            }
        }
    }

    fn dispatch(&mut self) {
        let event = std::mem::take(&mut self.event);
        let data = std::mem::take(&mut self.data);
        if data.is_empty() {
            return;
        }
        let Ok(value) = serde_json::from_str::<serde_json::Value>(&data) else {
            return;
        };
        // The server also reports errors as plain data rows after a 200, e.g. when too many
        // live queries run: {"status":429,"error":"Too many live queries ..."}.
        if event == "error" || (value.get("error").is_some() && value.get("entity_index").is_none()) {
            let status = value["status"].as_u64().map(|s| s as u16);
            self.error = Some(ApiError {
                status,
                message: value["error"].as_str().unwrap_or("live query failed").to_string(),
                retry_after_s: (status == Some(429)).then_some(LIVE_BUSY_WAIT_S),
            });
            return;
        }
        if event == "status" {
            self.status = value["message"].as_str().map(str::to_string);
            return;
        }
        if !event.is_empty() && event != "message" && event != "row" {
            return;
        }
        let (Some(entity), Some(steam_id)) = (value["entity_index"].as_i64(), value["m_steamID"].as_u64())
        else {
            return;
        };
        let Some(account_id) = account_id_from_steam_id64(steam_id) else {
            return; // bots have no Steam id
        };
        let team_num = value["m_iTeamNum"].as_u64().unwrap_or(0);
        self.by_entity.insert(
            entity,
            RosterPlayer {
                account_id,
                name: value["m_iszPlayerName"].as_str().map(str::to_string),
                team: if team_num == 3 { 1 } else { 0 },
                hero_id: value["m_PlayerDataGlobal__m_nHeroID"].as_u64().unwrap_or(0) as u32,
            },
        );
    }

    pub fn complete(&self, expected_players: usize) -> bool {
        let with_hero = self.by_entity.values().filter(|p| p.hero_id > 0).count();
        expected_players > 0 && with_hero >= expected_players
    }

    pub fn players(&self) -> Vec<RosterPlayer> {
        let mut players: Vec<_> = self.by_entity.values().cloned().collect();
        players.sort_by_key(|p| (p.team, p.account_id));
        players
    }
}

/// Percent-encodes a query string value (RFC 3986 unreserved characters stay).
pub fn encode_query_value(value: &str) -> String {
    let mut out = String::with_capacity(value.len() * 3);
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(byte as char),
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collects_players_and_keeps_the_latest_row() {
        let mut parser = SseRosterParser::default();
        parser.push("data: {\"entity_index\":1,\"m_steamID\":76561198000000001,\"m_iszPlayerName\":\"a\",\"m_iTeamNum\":2,\"m_PlayerDataGlobal__m_nHeroID\":0}\n\n");
        parser.push("data: {\"entity_index\":1,\"m_steamID\":76561198000000001,\"m_iszPlayerName\":\"a\",\"m_iTeamNum\":2,\"m_PlayerDataGlobal__m_nHer");
        parser.push("oID\":7}\n\ndata: {\"entity_index\":2,\"m_steamID\":76561198000000002,\"m_iszPlayerName\":\"b\",\"m_iTeamNum\":3,\"m_PlayerDataGlobal__m_nHeroID\":13}\n\n");
        let players = parser.players();
        assert_eq!(players.len(), 2);
        assert_eq!(players[0].hero_id, 7);
        assert_eq!(players[0].team, 0);
        assert_eq!(players[1].team, 1);
        assert_eq!(players[0].account_id, 76561198000000001 - crate::steam::STEAM_ID64_BASE);
        assert!(parser.complete(2));
        assert!(!parser.complete(12));
    }

    #[test]
    fn keeps_names_whole_across_chunks() {
        let row = "data: {\"entity_index\":1,\"m_steamID\":76561198000000001,\"m_iszPlayerName\":\"Zoë\",\"m_iTeamNum\":2,\"m_PlayerDataGlobal__m_nHeroID\":7}\r\n\r\n".as_bytes();
        let cut = row.iter().position(|&b| b == 0xC3).unwrap() + 1;
        let mut parser = SseRosterParser::default();
        parser.push(&row[..cut]);
        parser.push(&row[cut..]);
        assert_eq!(parser.players()[0].name.as_deref(), Some("Zoë"));
    }

    /// A tracker in match `match_id` for account 11, and the service it feeds.
    async fn tracker_in_match(match_id: u64, account: Option<u64>) -> (Arc<RosterService>, Tracker<impl Fn(&LiveRoster)>) {
        let service = Arc::new(RosterService::default());
        let mut state = GameState::new();
        state.phase = GamePhase::InMatch;
        state.match_id = Some(match_id);
        state.local_account_id = account;
        let tracker = Tracker {
            service: service.clone(),
            game: Arc::new(RwLock::new(state)),
            emit: |_: &LiveRoster| {},
            next_try: Instant::now(),
            in_progress_since: None,
            gave_up: false,
            match_since: Instant::now(),
            last_match_accounts: Vec::new(),
            hud: None,
        };
        (service, tracker)
    }

    fn hud_line(first_account: u64) -> String {
        let players: Vec<String> = (0..12).map(|i| format!("{}{}:{}", if i < 6 { 'a' } else { 'b' }, i + 1, first_account + i)).collect();
        format!("[DeadlockStats] players 12/12: {}", players.join(" "))
    }

    #[tokio::test]
    async fn keeps_the_hud_line_until_the_own_account_is_known() {
        let (service, mut tracker) = tracker_in_match(1, None).await;
        service.on_mod_line(&hud_line(11));
        assert!(!tracker.round().await.complete);
        tracker.game.write().await.local_account_id = Some(11);
        assert!(tracker.round().await.complete, "the line is used once the sides are clear");
    }

    #[tokio::test]
    async fn a_full_hud_line_replaces_one_from_when_the_top_bar_was_half_filled() {
        let (service, mut tracker) = tracker_in_match(1, Some(11)).await;
        tracker.game.write().await.match_mode = crate::log::state::MatchMode::StreetBrawl;
        let eight: Vec<String> = (0..8).map(|i| format!("{}{}:{}", if i < 4 { 'a' } else { 'b' }, i + 1, 11 + i)).collect();
        service.on_mod_line(&format!("[DeadlockStats] players 8/8: {}", eight.join(" ")));
        assert!(tracker.round().await.complete);
        service.on_mod_line(&hud_line(11));
        tracker.round().await;
        assert_eq!(service.live.lock().await.roster.as_ref().map(|r| r.players.len()), Some(12));
    }

    #[tokio::test]
    async fn tells_a_rematch_from_the_last_match_still_on_screen() {
        let (service, mut tracker) = tracker_in_match(1, Some(11)).await;
        service.on_mod_line(&hud_line(11));
        assert!(tracker.round().await.complete);
        tracker.game.write().await.match_id = Some(2);
        service.on_mod_line(&hud_line(11));
        assert!(!tracker.round().await.complete, "could still be the last match");
        tracker.in_progress_since = Instant::now().checked_sub(FIRST_TRY_AFTER_START);
        assert!(tracker.round().await.complete, "the same players once the match runs");
    }

    #[tokio::test]
    async fn drops_a_hud_line_from_long_before_the_match() {
        let (service, mut tracker) = tracker_in_match(1, Some(11)).await;
        let old = Instant::now().checked_sub(Duration::from_secs(60)).unwrap();
        *service.hud.lock().unwrap() = Some((old, parse_hud_line(&hud_line(11)).unwrap()));
        assert!(!tracker.round().await.complete);
        assert!(tracker.hud.is_none());
    }

    #[test]
    fn surfaces_error_events() {
        let mut parser = SseRosterParser::default();
        parser.push("event: error\ndata: {\"status\":400,\"error\":\"bad query\"}\n\n");
        let error = parser.error.take().expect("error event");
        assert_eq!(error.status, Some(400));
        assert_eq!(error.message, "bad query");
    }

    #[test]
    fn surfaces_errors_sent_as_plain_rows() {
        let mut parser = SseRosterParser::default();
        parser.push("data: {\"status\":429,\"error\":\"Too many live queries are running on the server, try again later\"}\n\n");
        let error = parser.error.take().expect("error row");
        assert_eq!(error.status, Some(429));
        assert_eq!(error.retry_after_s, Some(LIVE_BUSY_WAIT_S));
        assert!(parser.players().is_empty());
    }

    #[test]
    fn keeps_the_last_status_message() {
        let mut parser = SseRosterParser::default();
        parser.push("event: status\ndata: {\"message\":\"Broadcast relay not ready yet (attempt 1), retrying...\"}\n\n");
        parser.push("event: status\ndata: {\"message\":\"Broadcast relay not ready yet (attempt 2), retrying...\"}\n\n");
        assert!(parser.players().is_empty());
        assert!(parser.error.is_none());
        assert_eq!(parser.status.as_deref(), Some("Broadcast relay not ready yet (attempt 2), retrying..."));
    }

    #[test]
    fn explains_a_broadcast_valve_never_started() {
        let mut parser = SseRosterParser::default();
        parser.push("event: error\ndata: {\"status\":502,\"error\":\"Valve's relay never started this match's broadcast (still \\\"Broadcast has not started yet\\\" after 60s).\"}\n\n");
        let error = explain_server_error(parser.error.take().expect("error"));
        assert!(error.message.starts_with(NEVER_STARTED));
        let busy = ApiError { status: Some(429), message: "Too many live queries".into(), retry_after_s: Some(60) };
        assert_eq!(explain_server_error(busy).message, "Too many live queries");
    }

    #[test]
    fn parses_the_hud_players_line() {
        let hud = parse_hud_line("12/18 13:15:28 [PanoramaScript] [DeadlockStats] players 3/12: f12:111 e7:222 e0:333 f12:111").unwrap();
        assert_eq!(hud.total, 12);
        assert_eq!(hud.players.len(), 3, "a repeated account counts once");
        assert_eq!((hud.players[0].team, hud.players[0].hero_id, hud.players[0].account_id), (0, 12, 111));
        assert_eq!((hud.players[1].team, hud.players[1].hero_id), (1, 7));
        assert_eq!(hud.players[2].hero_id, 0, "hero 0 means not known yet");
        assert_eq!(parse_hud_line("[DeadlockStats] players 0/12: ").unwrap().players.len(), 0);
        assert!(parse_hud_line("[DeadlockStats] players 1/12: x1:2").is_none(), "unknown team marker");
        assert!(parse_hud_line("[DeadlockStats] enemies 6/6: Haze").is_none());
    }

    #[test]
    fn orients_the_games_own_teams() {
        let mut hud = parse_hud_line("[DeadlockStats] players 4/12: a0:11 a0:12 b5:21 b0:22").unwrap();
        assert!(hud.raw_teams);
        assert!(!hud.orient(Some(99)), "without the local player the sides stay unknown");
        assert!(!hud.orient(None));
        assert!(hud.orient(Some(22)));
        let team_of = |id: u64| hud.players.iter().find(|p| p.account_id == id).unwrap().team;
        assert_eq!((team_of(21), team_of(22), team_of(11), team_of(12)), (0, 0, 1, 1));
        assert!(hud.orient(Some(1)), "already oriented");
    }

    #[test]
    fn hud_line_waits_for_the_tracker() {
        let service = RosterService::default();
        service.on_mod_line("[DeadlockStats] want build (auto)");
        assert!(service.hud.lock().unwrap().is_none());
        service.on_mod_line("[DeadlockStats] players 1/12: f12:111");
        assert_eq!(service.hud.lock().unwrap().as_ref().unwrap().1.players.len(), 1);
    }

    #[test]
    fn ignores_bots_without_steam_id() {
        let mut parser = SseRosterParser::default();
        parser.push("data: {\"entity_index\":5,\"m_steamID\":0,\"m_iTeamNum\":2,\"m_PlayerDataGlobal__m_nHeroID\":3}\n\n");
        assert!(parser.players().is_empty());
    }

    #[test]
    fn encodes_sql_for_the_query_string() {
        assert_eq!(encode_query_value("a b\"=*"), "a%20b%22%3D%2A");
    }
}
