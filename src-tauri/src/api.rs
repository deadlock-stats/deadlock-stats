//! Client for https://api.deadlock-api.com. Every response is cached in memory, as the text it came
//! in: parsed into a tree it would take several times the space, and the page parses it anyway. Uncached
//! requests are limited to a few at a time, and a 429/503/504 with Retry-After blocks
//! that path until the time is up instead of retrying.

use reqwest::header::HeaderValue;
use serde::Serialize;
use serde_json::value::RawValue;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};
use tokio::sync::{Mutex, Semaphore};

pub const API_BASE: &str = "https://api.deadlock-api.com";
const API_KEY_HEADER: &str = "X-API-KEY";
/// A route that answers only with a key; the others ignore one they cannot read.
const KEY_CHECK_PATH: &str = "/v1/patron/steam-accounts";
/// Uncached requests at a time, in two lanes: statistics can take the server ten seconds and more,
/// and the names and ranks of a match must not wait behind them. The API runs at most 16 per user at
/// once and counts what they read, so waiting in line here would save nothing.
const PARALLEL_STATS: usize = 8;
const PARALLEL_OTHER: usize = 6;
const DEFAULT_BLOCK: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApiError {
    pub status: Option<u16>,
    pub message: String,
    pub retry_after_s: Option<u64>,
}

impl ApiError {
    pub fn new(message: impl Into<String>) -> Self {
        Self {
            status: None,
            message: message.into(),
            retry_after_s: None,
        }
    }
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self.status {
            Some(status) => write!(f, "HTTP {status}: {}", self.message),
            None => write!(f, "{}", self.message),
        }
    }
}

struct CacheEntry {
    stored: Instant,
    ttl: Duration,
    body: Arc<str>,
}

pub struct ApiClient {
    pub http: reqwest::Client,
    /// Ready to send; Settings can change it while the app runs.
    api_key: RwLock<Option<HeaderValue>>,
    cache: Mutex<HashMap<String, CacheEntry>>,
    blocked_until: Mutex<HashMap<String, Instant>>,
    /// One lock per path being fetched: a second caller for the same path waits and then
    /// reads the cache instead of sending the same request again (main window and overlay
    /// ask for the same data at match start).
    in_flight: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    stats_lane: Semaphore,
    other_lane: Semaphore,
    /// Where finished matches' metadata is kept between runs (`matchcache`).
    match_dir: Option<PathBuf>,
    /// Where statistics are kept between runs (`statcache`).
    stat_dir: Option<PathBuf>,
}

/// Marked sensitive, so no debug output of a request shows it.
fn key_header(key: &str) -> Option<HeaderValue> {
    let mut value = HeaderValue::from_str(key).ok()?;
    value.set_sensitive(true);
    Some(value)
}

fn check_path(path_and_query: &str) -> Result<(), ApiError> {
    if !path_and_query.starts_with("/v1/") || path_and_query.contains("://") {
        return Err(ApiError::new(format!("path not allowed: {path_and_query}")));
    }
    Ok(())
}

impl ApiClient {
    pub fn from_env() -> Self {
        let client = Self {
            http: reqwest::Client::builder()
                .user_agent(concat!("deadlock-stats/", env!("CARGO_PKG_VERSION")))
                .connect_timeout(Duration::from_secs(10))
                .build()
                .expect("HTTP client"),
            api_key: RwLock::new(None),
            cache: Mutex::new(HashMap::new()),
            blocked_until: Mutex::new(HashMap::new()),
            in_flight: Mutex::new(HashMap::new()),
            stats_lane: Semaphore::new(PARALLEL_STATS),
            other_lane: Semaphore::new(PARALLEL_OTHER),
            match_dir: None,
            stat_dir: None,
        };
        client.set_api_key(crate::apikey::from_env().as_deref());
        client
    }

    /// Uses `key` from the next request on; None goes back to the limits without a key.
    pub fn set_api_key(&self, key: Option<&str>) {
        *self.api_key.write().expect("lock") = key.and_then(key_header);
    }

    /// Asks deadlock-api.com whether it accepts `key`, without using it for anything else.
    pub async fn check_api_key(&self, key: &str) -> Result<(), String> {
        let header = key_header(key).ok_or("This does not look like an API key.")?;
        let response = self
            .http
            .get(format!("{API_BASE}{KEY_CHECK_PATH}"))
            .header(API_KEY_HEADER, header)
            .timeout(Duration::from_secs(20))
            .send()
            .await
            .map_err(|_| "deadlock-api.com did not answer, so the key was not checked or saved. Try again when you are online.")?;
        let status = response.status().as_u16();
        crate::log_line(format_args!("[api] key check -> {status}"));
        // A good key's answer is about its owner's Patreon and of no interest here.
        let body = if response.status().is_success() { String::new() } else { response.text().await.unwrap_or_default() };
        crate::apikey::verdict(status, &body)
    }

    /// Keeps finished matches' metadata in `dir`, so a match is downloaded only once.
    pub fn with_match_cache(mut self, dir: PathBuf) -> Self {
        self.match_dir = Some(dir);
        self
    }

    /// Keeps statistics in `dir` for some hours, so they are there at once after a restart.
    pub fn with_stat_cache(mut self, dir: PathBuf) -> Self {
        self.stat_dir = Some(dir);
        self
    }

    /// An answer kept from an earlier run: a finished match or statistics.
    async fn kept_on_disk(&self, path: &str) -> Option<Arc<str>> {
        let (match_dir, stat_dir, key) = (self.match_dir.clone(), self.stat_dir.clone(), path.to_string());
        let body = tokio::task::spawn_blocking(move || match crate::matchcache::match_id_of(&key) {
            Some(id) => crate::matchcache::load(&match_dir?, id),
            None if crate::statcache::applies(&key) => crate::statcache::load(&stat_dir?, &key),
            None => None,
        })
        .await
        .ok()??;
        let body: Arc<str> = body.into();
        self.cache.lock().await.insert(
            path.to_string(),
            CacheEntry {
                stored: Instant::now(),
                ttl: ttl_for(path),
                body: body.clone(),
            },
        );
        Some(body)
    }

    /// For a page: statistics kept from the days before come at once, and the new ones are loaded
    /// behind them for the next time they are asked for.
    pub async fn get_for_page(self: &Arc<Self>, path: &str) -> Result<Arc<str>, ApiError> {
        if self.cached(path).await.is_none() && let Some(older) = self.older(path).await {
            let (client, path) = (self.clone(), path.to_string());
            tauri::async_runtime::spawn(async move { client.get_text(&path).await });
            return Ok(older);
        }
        self.get_text(path).await
    }

    async fn older(&self, path: &str) -> Option<Arc<str>> {
        let (dir, key) = (self.stat_dir.clone().filter(|_| crate::statcache::applies(path))?, path.to_string());
        let body = tokio::task::spawn_blocking(move || crate::statcache::load_older(&dir, &key)).await.ok()??;
        Some(body.into())
    }

    /// Loads what a page will need later, one request after the other so nobody waits behind it.
    /// Stops at the first failure: the API is busy, and all this can wait.
    pub async fn preload(&self, paths: &[String]) {
        for path in paths {
            if self.get_text(path).await.is_err() {
                return;
            }
        }
    }

    /// The last list of the best for `path`, which may be days old.
    pub async fn kept_board(&self, path: String) -> Option<crate::statcache::KeptBoard> {
        let dir = self.stat_dir.clone()?;
        tokio::task::spawn_blocking(move || crate::statcache::load_board(&dir, &path)).await.ok()?
    }

    pub fn has_api_key(&self) -> bool {
        self.api_key.read().expect("lock").is_some()
    }

    pub fn request(&self, path_and_query: &str) -> reqwest::RequestBuilder {
        self.with_key(self.http.get(format!("{API_BASE}{path_and_query}")))
    }

    pub fn post(&self, path: &str) -> reqwest::RequestBuilder {
        self.with_key(self.http.post(format!("{API_BASE}{path}")))
    }

    fn with_key(&self, mut request: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        if let Some(key) = self.api_key.read().expect("lock").clone() {
            request = request.header(API_KEY_HEADER, key);
        }
        request
    }

    /// GETs a JSON endpoint, parsed.
    pub async fn get_json(&self, path_and_query: &str) -> Result<serde_json::Value, ApiError> {
        let text = self.get_text(path_and_query).await?;
        serde_json::from_str(&text).map_err(|error| ApiError::new(format!("invalid JSON: {error}")))
    }

    /// GETs a JSON endpoint as text. Only `/v1/...` paths on the Deadlock API are allowed.
    pub async fn get_text(&self, path_and_query: &str) -> Result<Arc<str>, ApiError> {
        check_path(path_and_query)?;
        if let Some(body) = self.cached(path_and_query).await {
            return Ok(body);
        }
        if let Some(body) = self.kept_on_disk(path_and_query).await {
            return Ok(body);
        }
        self.check_blocked(path_and_query).await?;

        let lock = self.in_flight.lock().await.entry(path_and_query.to_string()).or_default().clone();
        let _same_path = lock.lock().await;
        // Another caller may have filled the cache, or got the path blocked, meanwhile.
        let result = match self.cached(path_and_query).await {
            Some(body) => Ok(body),
            None => self.get_fresh(path_and_query, path_and_query).await,
        };
        self.in_flight.lock().await.remove(path_and_query);
        result
    }

    /// GETs `path_and_query` past the cache and stores the answer under `store_as`, so
    /// later `get_text(store_as)` calls see it. For `force_refetch`-style requests.
    pub async fn get_fresh(&self, path_and_query: &str, store_as: &str) -> Result<Arc<str>, ApiError> {
        check_path(path_and_query)?;
        self.check_blocked(path_and_query).await?;
        let _permit = self.lane(path_and_query).acquire().await.map_err(|_| ApiError::new("client closed"))?;
        self.fetch_and_store(path_and_query, store_as).await
    }

    fn lane(&self, path: &str) -> &Semaphore {
        if path.starts_with("/v1/analytics/") { &self.stats_lane } else { &self.other_lane }
    }

    async fn fetch_and_store(&self, path_and_query: &str, store_as: &str) -> Result<Arc<str>, ApiError> {
        let started = Instant::now();
        let response = self
            .request(path_and_query)
            .timeout(Duration::from_secs(45))
            .send()
            .await
            .map_err(|error| ApiError::new(format!("network: {error}")))?;
        let status = response.status();
        crate::log_line(format_args!(
            "[api] GET {} -> {} ({} ms)",
            path_and_query.split('?').next().unwrap_or(path_and_query),
            status.as_u16(),
            started.elapsed().as_millis()
        ));

        if !status.is_success() {
            let key = block_key(path_and_query, store_as, status.as_u16(), retry_after(&response));
            return Err(self.fail(key, response, DEFAULT_BLOCK).await);
        }

        let invalid = |error: serde_json::Error| ApiError::new(format!("invalid JSON: {error}"));
        let text = response.text().await.map_err(|error| ApiError::new(format!("network: {error}")))?;
        let body: Arc<str> = match (self.match_dir.clone(), crate::matchcache::match_id_of(store_as)) {
            (Some(dir), Some(id)) => {
                let full: serde_json::Value = serde_json::from_str(&text).map_err(invalid)?;
                let trimmed: Arc<str> = crate::matchcache::trim(&full).to_string().into();
                let saved = trimmed.clone();
                tauri::async_runtime::spawn_blocking(move || crate::matchcache::store(&dir, id, &saved));
                trimmed
            }
            _ => {
                // Checks the text without building anything from it.
                serde_json::from_str::<&RawValue>(&text).map_err(invalid)?;
                text.into()
            }
        };
        if let Some(dir) = self.stat_dir.clone().filter(|_| crate::statcache::applies(store_as) || crate::statcache::is_board(store_as)) {
            let (key, saved) = (store_as.to_string(), body.clone());
            tauri::async_runtime::spawn_blocking(move || crate::statcache::store(&dir, &key, &saved));
        }
        let mut cache = self.cache.lock().await;
        // Analytics URLs carry the day, so old entries are never asked for again.
        cache.retain(|_, entry| entry.stored.elapsed() < entry.ttl);
        cache.insert(
            store_as.to_string(),
            CacheEntry {
                stored: Instant::now(),
                ttl: ttl_for(store_as),
                body: body.clone(),
            },
        );
        Ok(body)
    }

    /// Turns a failed answer into an [`ApiError`]. A 429, 503 or 504 blocks `key` for the
    /// answer's Retry-After, or `default_wait` without one.
    pub async fn fail(&self, key: &str, response: reqwest::Response, default_wait: Duration) -> ApiError {
        let status = response.status().as_u16();
        let retry_after_s = retry_after(&response);
        if matches!(status, 429 | 503 | 504) {
            self.block(key, retry_after_s.map(Duration::from_secs).unwrap_or(default_wait)).await;
        }
        let message = response.text().await.unwrap_or_default();
        ApiError {
            status: Some(status),
            message: message.chars().take(300).collect(),
            retry_after_s,
        }
    }

    async fn cached(&self, key: &str) -> Option<Arc<str>> {
        let cache = self.cache.lock().await;
        let entry = cache.get(key)?;
        (entry.stored.elapsed() < entry.ttl).then(|| entry.body.clone())
    }

    /// Whether `key` or its whole endpoint has to wait.
    pub async fn check_blocked(&self, key: &str) -> Result<(), ApiError> {
        let mut blocked = self.blocked_until.lock().await;
        let now = Instant::now();
        for key in [key, endpoint(key)] {
            let Some(until) = blocked.get(key).copied() else { continue };
            if until > now {
                return Err(ApiError {
                    status: Some(429),
                    message: "waiting for Retry-After".into(),
                    retry_after_s: Some((until - now).as_secs().max(1)),
                });
            }
            blocked.remove(key);
        }
        Ok(())
    }

    pub async fn block(&self, key: &str, wait: Duration) {
        self.blocked_until
            .lock()
            .await
            .insert(key.to_string(), Instant::now() + wait);
    }
}

fn endpoint(path_and_query: &str) -> &str {
    path_and_query.split('?').next().unwrap_or(path_and_query)
}

/// What a failed request blocks: with a 429 and its Retry-After the whole endpoint, since the limit
/// counts every query of it, else only this request. A request past the cache (`store_as` differs,
/// such as `force_refetch`) has a scarcer limit of its own and never holds up the plain one.
fn block_key<'a>(path_and_query: &'a str, store_as: &str, status: u16, retry_after_s: Option<u64>) -> &'a str {
    if status == 429 && retry_after_s.is_some() && path_and_query == store_as { endpoint(path_and_query) } else { path_and_query }
}

pub fn retry_after(response: &reqwest::Response) -> Option<u64> {
    response
        .headers()
        .get(reqwest::header::RETRY_AFTER)?
        .to_str()
        .ok()?
        .trim()
        .parse()
        .ok()
}

/// How long a response stays fresh. Analytics are cached server-side for an hour anyway.
pub fn ttl_for(path: &str) -> Duration {
    const MIN: u64 = 60;
    let secs = if path.starts_with("/v1/assets/") {
        24 * 60 * MIN
    } else if path.starts_with("/v1/analytics/") || path.starts_with("/v1/builds") || path.starts_with("/v1/players/rank/distribution") {
        60 * MIN
    } else if path.starts_with("/v1/matches/active") {
        20
    } else if path.starts_with("/v1/info/") || path.contains("/steam-search") {
        // A player search answers with about 1 MB, so it does not stay in memory for long.
        MIN
    } else if path.contains("/match-history") || path.contains("/rank") {
        5 * MIN
    } else {
        10 * MIN
    };
    Duration::from_secs(secs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn assets_live_longer_than_player_data() {
        assert!(ttl_for("/v1/assets/heroes") > ttl_for("/v1/players/1/match-history"));
        assert!(ttl_for("/v1/analytics/hero-stats") > ttl_for("/v1/matches/active"));
    }

    #[test]
    fn slow_statistics_do_not_hold_up_player_data() {
        let client = ApiClient::from_env();
        let _busy: Vec<_> = (0..PARALLEL_STATS).map(|_| client.lane("/v1/analytics/item-stats?hero_id=1").try_acquire().expect("free")).collect();
        assert!(client.lane("/v1/analytics/hero-stats").try_acquire().is_err());
        assert!(client.lane("/v1/players/steam?account_ids=1").try_acquire().is_ok());
    }

    #[test]
    fn a_changed_key_counts_from_the_next_request() {
        let client = ApiClient::from_env();
        let sent = |client: &ApiClient| {
            let request = client.request("/v1/info/health").build().expect("request");
            request.headers().get(API_KEY_HEADER).map(|v| v.to_str().expect("text").to_string())
        };
        client.set_api_key(Some("made-up"));
        assert!(client.has_api_key());
        assert_eq!(sent(&client).as_deref(), Some("made-up"));
        let request = client.request("/v1/info/health").build().expect("request");
        assert!(!format!("{request:?}").contains("made-up"));
        client.set_api_key(None);
        assert!(!client.has_api_key());
        assert_eq!(sent(&client), None);
    }

    #[tokio::test]
    async fn too_many_requests_hold_up_the_whole_endpoint() {
        let client = ApiClient::from_env();
        let (first, second) = ("/v1/analytics/item-stats?hero_id=1", "/v1/analytics/item-stats?hero_id=2");
        let minute = Duration::from_secs(60);

        client.block(block_key(first, first, 503, Some(60)), minute).await;
        assert!(client.check_blocked(first).await.is_err());
        assert!(client.check_blocked(second).await.is_ok());

        client.block(block_key(first, first, 429, Some(60)), minute).await;
        assert!(client.check_blocked(second).await.is_err());
        assert!(client.check_blocked("/v1/analytics/hero-stats").await.is_ok());

        let (forced, plain) = ("/v1/players/1/match-history?force_refetch=true", "/v1/players/1/match-history");
        client.block(block_key(forced, plain, 429, Some(3600)), minute).await;
        assert!(client.check_blocked(forced).await.is_err());
        assert!(client.check_blocked(plain).await.is_ok());
    }

    #[tokio::test]
    async fn rejects_paths_outside_the_api() {
        let client = ApiClient::from_env();
        assert!(client.get_text("https://evil.example/v1/x").await.is_err());
        assert!(client.get_text("/v2/patches").await.is_err());
    }
}
