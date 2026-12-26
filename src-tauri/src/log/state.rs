// Ported from deadlock-mod-manager, packages/deadlock-discord-presence/src-rs/state.rs
// (GPL-3.0). Changes: tracks the current match id and the local account id, drops the
// Discord-only fields, serializes for the frontend.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum GamePhase {
    NotRunning,
    MainMenu,
    Hideout,
    PartyHideout,
    InQueue,
    MatchIntro,
    InMatch,
    PostMatch,
    Spectating,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum MatchMode {
    Unknown,
    Unranked,
    Ranked,
    HeroLabs,
    PrivateLobby,
    BotMatch,
    Tutorial,
    Sandbox,
    Calibration,
    StreetBrawl,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameState {
    pub phase: GamePhase,
    /// In the match and done loading. The lobby alone is not: until then the game still connects.
    pub loaded: bool,
    /// The game reported its end of the match. Leaving early also leads to `PostMatch`, but not to this.
    #[serde(skip)]
    pub played_out: bool,
    pub match_mode: MatchMode,
    /// Hero codename as the log names it, without the `hero_` prefix (e.g. `inferno`).
    pub hero_key: Option<String>,
    pub party_size: u32,
    pub map_name: Option<String>,
    /// Match id from `Lobby … for Match … created`, kept until the next match begins.
    pub match_id: Option<u64>,
    /// SteamID3 account id of the local player.
    pub local_account_id: Option<u64>,
    pub match_start_time: Option<f64>,
}

impl GamePhase {
    /// From the hero intro until the match ends.
    pub fn in_match(self) -> bool {
        matches!(self, GamePhase::MatchIntro | GamePhase::InMatch)
    }
}

impl GameState {
    pub fn new() -> Self {
        Self {
            phase: GamePhase::NotRunning,
            loaded: false,
            played_out: false,
            match_mode: MatchMode::Unknown,
            hero_key: None,
            party_size: 1,
            map_name: None,
            match_id: None,
            local_account_id: None,
            match_start_time: None,
        }
    }

    pub fn in_match(&self) -> bool {
        self.phase.in_match()
    }

    /// Players in a full match: 8 in Street Brawl, else 12.
    pub fn expected_players(&self) -> usize {
        if self.match_mode == MatchMode::StreetBrawl { 8 } else { 12 }
    }

    pub fn in_party(&self) -> bool {
        self.party_size > 1
    }

    pub fn enter_main_menu(&mut self) {
        self.phase = GamePhase::MainMenu;
        self.clear_match();
    }

    pub fn enter_hideout(&mut self) {
        self.phase = if self.in_party() {
            GamePhase::PartyHideout
        } else {
            GamePhase::Hideout
        };
        self.clear_match();
    }

    pub fn enter_queue(&mut self) {
        self.phase = GamePhase::InQueue;
    }

    pub fn leave_queue(&mut self) {
        self.enter_hideout();
    }

    pub fn enter_spectating(&mut self) {
        self.phase = GamePhase::Spectating;
        self.hero_key = None;
        self.match_start_time = None;
    }

    pub fn enter_match_intro(&mut self) {
        self.played_out = false;
        self.phase = GamePhase::MatchIntro;
    }

    pub fn start_match(&mut self, mode: MatchMode) {
        self.played_out = false;
        self.phase = GamePhase::InMatch;
        if mode != MatchMode::Unknown {
            self.match_mode = mode;
        }
        if self.match_start_time.is_none() {
            self.match_start_time = Some(now_epoch());
        }
    }

    pub fn end_match(&mut self) {
        self.phase = GamePhase::PostMatch;
        self.loaded = false;
        self.match_start_time = None;
    }

    pub fn set_hero(&mut self, hero_key: &str) {
        let normalized = normalize_hero_key(hero_key);
        if self.hero_key.as_deref() != Some(&normalized) {
            self.hero_key = Some(normalized);
        }
    }

    pub fn set_party_size(&mut self, size: u32) {
        self.party_size = size.max(1);
        if matches!(self.phase, GamePhase::Hideout | GamePhase::PartyHideout) {
            self.phase = if self.in_party() {
                GamePhase::PartyHideout
            } else {
                GamePhase::Hideout
            };
        }
    }

    fn clear_match(&mut self) {
        self.loaded = false;
        self.match_mode = MatchMode::Unknown;
        self.match_start_time = None;
        self.map_name = None;
    }

    pub fn reset(&mut self) {
        let account = self.local_account_id;
        *self = Self::new();
        // The account does not change while the app runs; the log names it once at startup.
        self.local_account_id = account;
    }
}

impl Default for GameState {
    fn default() -> Self {
        Self::new()
    }
}

/// `hero_inferno` → `inferno`. Variant suffixes such as `mirage_v2` stay; the frontend
/// resolves them against the hero assets by prefix, like the fork's HeroDataStore did.
pub fn normalize_hero_key(raw: &str) -> String {
    let lower = raw.trim().to_lowercase();
    lower.strip_prefix("hero_").unwrap_or(&lower).to_string()
}

pub(crate) fn now_epoch() -> f64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs_f64()
}
