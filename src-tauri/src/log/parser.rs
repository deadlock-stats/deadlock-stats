// Ported from deadlock-mod-manager, packages/deadlock-discord-presence/src-rs/log_parser.rs
// (GPL-3.0). Changes: no HeroDataStore (the frontend resolves hero codenames against the
// API assets), no Silver Wolf form tracking, and the parser records the match id from
// `Lobby … for Match … created` in the state.

use super::patterns::PATTERNS;
use super::state::{GamePhase, GameState, MatchMode};
use std::collections::{HashSet, VecDeque};

const HIDEOUT_MAPS: &[&str] = &["dl_hideout"];

const MAP_TO_MODE: &[(&str, MatchMode)] = &[
    ("street_test", MatchMode::Unranked),
    ("street_test_bridge", MatchMode::Unranked),
    ("new_player_basics", MatchMode::Sandbox),
    ("dl_midtown", MatchMode::Unknown),
];

const MAX_PARTY_SIZE: u32 = 6;
// A Street Brawl lobby holds 8 players, so anything above that is a 6v6 lobby.
const STREET_BRAWL_PLAYERS: u32 = 8;
// Dedicated servers report a bot or two of their own ("Players: 7 (1 bots)", two in a party's
// hideout), so only about a team of them means the match is played against bots.
const MIN_BOT_TEAM: u32 = 4;
const TEAM_SIZE: u32 = 6;

// EGameState from client.dll: Invalid, Init, WaitingForPlayersToJoin, HeroSelection,
// MatchIntro, WaitForMapToLoad, PreGameWait, GameInProgress, PostGame,
// PostGame_PlayOfTheGame, Abandoned, End.
const GAME_STATE_MATCH_INTRO: u32 = 4;
const GAME_STATE_IN_PROGRESS: u32 = 7;
const GAME_STATE_POST_GAME: u32 = 8;
const GAME_STATE_END: u32 = 11;

// Hideout Lobby Connection State values; the number is a state, not a lobby id.
const HIDEOUT_LOBBY_NO_LOBBY: i64 = 0;

pub struct LogParser {
    hero_window_open: bool,
    hideout_loaded: bool,
    local_account_id: Option<u64>,
    party_id: Option<u64>,
    // Other members named by party events; the local player is always counted separately.
    party_members: HashSet<u64>,
    // Members the hideout headcount proves exist but no party event named.
    party_unnamed_members: u32,
    match_peak_players: u32,
    /// The match whose lobby is open: created and not yet destroyed. A failed connect or a lost
    /// connection drops the player into the hideout, and the log does not name the match again
    /// when they rejoin.
    open_match: Option<u64>,
    /// One read can hold several: the first one after the app starts covers the game's whole session.
    ended: VecDeque<EndedMatchInfo>,
    /// Why the connection to a match that still runs broke off.
    lost: Option<String>,
    reported_match_id: Option<u64>,
    /// Wall-clock time of the latest line, see [`log_clock`].
    last_clock: Option<i64>,
    match_start_clock: Option<i64>,
}

/// What the log said about a match when its lobby closed.
#[derive(Debug, Clone, PartialEq)]
pub struct EndedMatchInfo {
    pub match_id: u64,
    pub hero_key: Option<String>,
    pub match_mode: MatchMode,
    /// [`log_clock`] values of the lobby's creation and destruction.
    pub start_clock: Option<i64>,
    pub end_clock: Option<i64>,
}

const DAYS_BEFORE_MONTH: [i64; 12] = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];

/// Seconds since new year (local time, leap days ignored) from a line's `MM/DD hh:mm:ss`
/// prefix. Only differences between two values are meaningful: the log has no year and
/// no time zone, but the distance between two lines is exact.
pub fn log_clock(line: &str) -> Option<i64> {
    let b = line.as_bytes();
    if b.len() < 14 || b[2] != b'/' || b[5] != b' ' || b[8] != b':' || b[11] != b':' {
        return None;
    }
    let num = |range: std::ops::Range<usize>| -> Option<i64> { line.get(range)?.parse().ok() };
    let (month, day) = (num(0..2)?, num(3..5)?);
    let (h, m, sec) = (num(6..8)?, num(9..11)?, num(12..14)?);
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || h > 23 || m > 59 || sec > 60 {
        return None;
    }
    Some((DAYS_BEFORE_MONTH[(month - 1) as usize] + day - 1) * 86_400 + h * 3600 + m * 60 + sec)
}

impl LogParser {
    pub fn new() -> Self {
        Self {
            hero_window_open: true,
            hideout_loaded: false,
            local_account_id: None,
            party_id: None,
            party_members: HashSet::new(),
            party_unnamed_members: 0,
            match_peak_players: 0,
            open_match: None,
            ended: VecDeque::new(),
            lost: None,
            reported_match_id: None,
            last_clock: None,
            match_start_clock: None,
        }
    }

    /// Feeds one log line. Returns true when a field the UI shows changed.
    pub fn process_line(&mut self, line: &str, state: &mut GameState) -> bool {
        let before = state.clone();
        if let Some(clock) = log_clock(line) {
            self.last_clock = Some(clock);
        }

        let current_map = state.map_name.as_deref().unwrap_or("").to_lowercase();
        let in_hideout_map = HIDEOUT_MAPS.contains(&current_map.as_str());
        let p = &*PATTERNS;

        if let Some(caps) = p.local_steam_id.captures(line)
            && let Ok(steam_id) = caps[1].parse::<u64>()
            && let Some(id) = crate::steam::account_id_from_steam_id64(steam_id)
        {
            self.set_local_account_id(state, id);
        } else if self.local_account_id.is_none()
            && let Some(caps) = p.local_account_id.captures(line)
            && let Ok(id) = caps[1].parse::<u64>()
        {
            self.set_local_account_id(state, id);
        }

        if let Some(caps) = p.party_event.captures(line) {
            let party_id: u64 = caps[1].parse().unwrap_or(0);
            let account_id: u64 = caps[3].parse().unwrap_or(0);
            self.apply_party_event(state, party_id, &caps[2], account_id);
        } else if let Some(caps) = p.map_info.captures(line) {
            self.apply_map(state, &caps[1]);
        } else if let Some(caps) = p.map_created_physics.captures(line) {
            self.apply_map(state, &caps[1]);
        } else if p.mm_start.is_match(line) {
            if matches!(
                state.phase,
                GamePhase::Hideout | GamePhase::PartyHideout | GamePhase::MainMenu
            ) {
                state.enter_queue();
            }
        } else if p.mm_stop.is_match(line) {
            if state.phase == GamePhase::InQueue {
                state.leave_queue();
            }
        } else if let Some(caps) = p.lobby_created.captures(line) {
            // The queue goes on while the player tests a hero, and the match starts from there.
            if state.match_mode == MatchMode::Sandbox {
                state.end_match();
            }
            self.prepare_match_hero_tracking(state);
            if matches!(
                state.phase,
                GamePhase::MainMenu
                    | GamePhase::Hideout
                    | GamePhase::PartyHideout
                    | GamePhase::InQueue
                    | GamePhase::PostMatch
            ) {
                self.begin_match(state);
            }
            if let Ok(match_id) = caps[2].parse::<u64>() {
                if state.match_id != Some(match_id) {
                    self.match_start_clock = self.last_clock;
                }
                state.match_id = Some(match_id);
                self.open_match = Some(match_id);
            }
        } else if let Some(caps) = p.lobby_destroyed.captures(line) {
            self.open_match = None;
            if let Ok(match_id) = caps[1].parse::<u64>()
                && self.reported_match_id != Some(match_id)
            {
                self.reported_match_id = Some(match_id);
                let same_match = state.match_id == Some(match_id);
                self.ended.push_back(EndedMatchInfo {
                    match_id,
                    hero_key: state.hero_key.clone().filter(|_| same_match),
                    match_mode: if same_match { state.match_mode } else { MatchMode::Unknown },
                    start_clock: self.match_start_clock.filter(|_| same_match),
                    end_clock: self.last_clock,
                });
            }
            state.end_match();
        } else if p.spectate_broadcast.is_match(line) {
            state.enter_spectating();
            self.hideout_loaded = false;
        } else if let Some(caps) = p.server_connect.captures(line) {
            let addr_lower = caps[1].to_lowercase();
            // The local hideout server is reached over loopback or 127.0.0.1.
            let is_real_server =
                !addr_lower.contains("loopback") && !addr_lower.starts_with("127.0.0.1");

            if is_real_server {
                self.prepare_match_hero_tracking(state);
                if matches!(
                    state.phase,
                    GamePhase::MainMenu
                        | GamePhase::Hideout
                        | GamePhase::PartyHideout
                        | GamePhase::InQueue
                ) {
                    self.begin_match(state);
                }
            }
        } else if let Some(caps) = p.loaded_hero.captures(line) {
            let is_hideout = matches!(state.phase, GamePhase::Hideout | GamePhase::PartyHideout);
            if !is_hideout || self.hideout_loaded {
                self.apply_hero_signal(state, &caps[1]);
            }
        } else if let Some(caps) = p.client_hero_vmdl.captures(line) {
            self.apply_hero_signal(state, &caps[1]);
        } else if let Some(caps) = p.server_disconnect.captures(line) {
            let reason_upper = caps[1].to_uppercase();
            // Every match begins with a LOOPDEACTIVATE: the game leaves the hideout for it.
            if self.open_match.is_some() && !reason_upper.contains("LOOPDEACTIVATE") {
                self.lost = Some(format!("{reason_upper} ({})", if state.loaded { "in the match" } else { "while loading" }));
            }
            if reason_upper.contains("EXITING") {
                self.open_hero_window();
                state.reset();
            } else if !reason_upper.contains("LOOPDEACTIVATE")
                && matches!(
                    state.phase,
                    GamePhase::InMatch | GamePhase::MatchIntro | GamePhase::Spectating
                )
            {
                state.end_match();
            }
        } else if p.loop_mode_menu.is_match(line)
            && matches!(
                state.phase,
                GamePhase::InMatch | GamePhase::MatchIntro | GamePhase::Spectating
            )
        {
            state.end_match();
        } else if let Some(caps) = p.change_game_state.captures(line) {
            // The game reports its states only once it is through loading the server's map.
            state.loaded |= state.phase.in_match() && !in_hideout_map;
            if state.phase != GamePhase::Spectating && !in_hideout_map && !self.hideout_loaded {
                let state_name = caps[1].to_lowercase();
                let state_id: u32 = caps[2].parse().unwrap_or(0);

                if state_name == "matchintro" || state_id == GAME_STATE_MATCH_INTRO {
                    state.enter_match_intro();
                } else if state_name == "gameinprogress" || state_id == GAME_STATE_IN_PROGRESS {
                    state.start_match(MatchMode::Unknown);
                } else if state_name.starts_with("postgame")
                    || (GAME_STATE_POST_GAME..=GAME_STATE_END).contains(&state_id)
                {
                    state.played_out |= state_name.starts_with("postgame");
                    state.end_match();
                }
            }
        } else if let Some(caps) = p.hideout_lobby_state.captures(line) {
            // The hideout lobby is dropped when a match starts, so only trust NoLobby
            // as "solo" while the player is actually in the hideout.
            let connection_state: i64 = caps[2].parse().unwrap_or(-1);
            if connection_state == HIDEOUT_LOBBY_NO_LOBBY
                && matches!(state.phase, GamePhase::Hideout | GamePhase::PartyHideout)
            {
                self.clear_party_tracking(state);
            }
        } else if p.bot_init.is_match(line) {
            if state.phase != GamePhase::Spectating
                && !in_hideout_map
                && state.match_mode == MatchMode::Unknown
            {
                state.match_mode = MatchMode::BotMatch;
            }
        } else if let Some(caps) = p.host_activate.captures(line) {
            if HIDEOUT_MAPS.contains(&caps[1].to_lowercase().trim()) {
                self.hideout_loaded = true;
            }
        } else if let Some(caps) = p.server_shutdown.captures(line) {
            if caps[1].to_uppercase().contains("EXITING") {
                self.clear_party_tracking(state);
                self.open_hero_window();
                state.reset();
            }
        } else if p.app_shutdown.is_match(line) || p.source2_shutdown.is_match(line) {
            self.clear_party_tracking(state);
            self.open_hero_window();
            state.reset();
        } else if let Some(caps) = p.player_info.captures(line) {
            // Bots are reported separately and are not part of the player count.
            let players: u32 = caps[1].parse().unwrap_or(0);
            let bots: u32 = caps[2].parse().unwrap_or(0);

            if in_hideout_map && matches!(state.phase, GamePhase::Hideout | GamePhase::PartyHideout)
            {
                // Only party members can enter the shared hideout, so its headcount is
                // the party size.
                if players > 0 {
                    self.apply_hideout_headcount(state, players);
                }
            } else if state.phase.in_match() {
                self.apply_match_player_count(state, players, bots);
            }
        } else if let Some(caps) = p.precaching_heroes.captures(line)
            && caps[1].parse::<u32>().unwrap_or(0) > 0
        {
            self.hideout_loaded = false;
        }

        *state != before
    }

    fn apply_map(&mut self, state: &mut GameState, map_name: &str) {
        if state.phase == GamePhase::Spectating {
            return;
        }
        let map_lower = map_name.to_lowercase();
        let map_trimmed = map_lower.trim();
        if map_trimmed.is_empty() || map_trimmed == "<empty>" {
            return;
        }

        state.map_name = Some(map_trimmed.to_string());

        if HIDEOUT_MAPS.contains(&map_trimmed) {
            state.enter_hideout();
            state.map_name = Some(map_trimmed.to_string());
            self.open_hero_window();
            self.hideout_loaded = false;
            return;
        }

        if let Some((_, mode)) = MAP_TO_MODE.iter().find(|(m, _)| *m == map_trimmed) {
            if !state.phase.in_match() {
                self.begin_match(state);
            }
            // The map only names the mode for maps that host a single mode; otherwise
            // keep whatever the player count already inferred.
            if state.match_mode == MatchMode::Unknown {
                state.match_mode = *mode;
            }
            state.start_match(MatchMode::Unknown);
            self.prepare_match_hero_tracking(state);
            self.hideout_loaded = false;
        }
    }

    fn apply_hero_signal(&mut self, state: &mut GameState, hero_key: &str) {
        let hero_norm = super::state::normalize_hero_key(hero_key);

        if state.phase == GamePhase::Spectating {
            return;
        }

        if state.phase.in_match() {
            if state.match_mode != MatchMode::Sandbox {
                if state.hero_key.is_some() && state.hero_key.as_deref() != Some(&hero_norm) {
                    return;
                }
                if state.hero_key.is_none() && !self.hero_window_open {
                    return;
                }
            }
        } else if matches!(state.phase, GamePhase::MainMenu | GamePhase::PostMatch) {
            return;
        }

        state.set_hero(&hero_norm);
        if state.phase.in_match()
            && state.match_mode != MatchMode::Sandbox
        {
            self.hero_window_open = false;
        }
    }

    fn apply_party_event(
        &mut self,
        state: &mut GameState,
        party_id: u64,
        event_name: &str,
        account_id: u64,
    ) {
        let event_lower = event_name.to_lowercase();

        if event_lower.contains("joinedparty") {
            if Some(account_id) == self.local_account_id {
                // The GC never announces members who were in the party before us, so
                // assume at least one until the hideout headcount says how many.
                self.party_id = Some(party_id);
                self.party_members.clear();
                self.party_unnamed_members = 1;
            } else {
                if self.party_id != Some(party_id) {
                    self.party_id = Some(party_id);
                    self.party_members.clear();
                    self.party_unnamed_members = 0;
                }
                self.party_members.insert(account_id);
            }
            self.update_party_size(state);
            return;
        }

        if self.party_id != Some(party_id) {
            return;
        }

        if event_lower.contains("leftparty")
            || event_lower.contains("removedfromparty")
            || event_lower.contains("kickedfromparty")
        {
            if Some(account_id) == self.local_account_id {
                self.clear_party_tracking(state);
            } else {
                if !self.party_members.remove(&account_id) {
                    self.party_unnamed_members = self.party_unnamed_members.saturating_sub(1);
                }
                self.update_party_size(state);
            }
        } else if event_lower.contains("disband") {
            self.clear_party_tracking(state);
        }
    }

    fn set_local_account_id(&mut self, state: &mut GameState, id: u64) {
        state.local_account_id = Some(id);
        if self.local_account_id == Some(id) {
            return;
        }
        self.local_account_id = Some(id);
        // An event may have named us before we knew our own id. That was our own join,
        // so keep assuming one earlier member unless a peer was named.
        if self.party_members.remove(&id) {
            if self.party_members.is_empty() {
                self.party_unnamed_members = self.party_unnamed_members.max(1);
            }
            self.update_party_size(state);
        }
    }

    fn named_party_size(&self) -> u32 {
        1 + self.party_members.len() as u32
    }

    fn update_party_size(&self, state: &mut GameState) {
        let size = self.named_party_size() + self.party_unnamed_members;
        state.set_party_size(size.min(MAX_PARTY_SIZE));
    }

    fn apply_hideout_headcount(&mut self, state: &mut GameState, humans: u32) {
        let headcount = humans.min(MAX_PARTY_SIZE);
        self.party_unnamed_members = headcount.saturating_sub(self.named_party_size());
        self.update_party_size(state);
    }

    fn clear_party_tracking(&mut self, state: &mut GameState) {
        self.party_id = None;
        self.party_members.clear();
        self.party_unnamed_members = 0;
        state.set_party_size(1);
    }

    fn begin_match(&mut self, state: &mut GameState) {
        // Modes and ids are per match; values from the previous match must not leak. An open
        // lobby means the player is back in the same one.
        state.match_mode = MatchMode::Unknown;
        state.match_id = self.open_match;
        state.loaded = false;
        self.match_peak_players = 0;
        state.enter_match_intro();
    }

    fn apply_match_player_count(&mut self, state: &mut GameState, players: u32, bots: u32) {
        // The count is a snapshot taken when we connect, while others may still be loading in:
        // more than 8 players are a 6v6 match, fewer say nothing. Street Brawl only shows in
        // the HUD, see `apply_hud_count`.
        self.match_peak_players = self.match_peak_players.max(players);

        match state.match_mode {
            MatchMode::Unknown if bots >= MIN_BOT_TEAM && players <= TEAM_SIZE => {
                state.match_mode = MatchMode::BotMatch;
            }
            MatchMode::Unknown if self.match_peak_players > STREET_BRAWL_PLAYERS => {
                state.match_mode = MatchMode::Unranked;
            }
            _ => {}
        }
    }

    /// The players the build loader mod counts in the game's HUD: `humans` with an account, of
    /// `total` shown. It follows the match, so it corrects a mode guessed from the log.
    pub fn apply_hud_count(&mut self, state: &mut GameState, humans: usize, total: usize) {
        if !state.in_match()
            || !matches!(
                state.match_mode,
                MatchMode::Unknown | MatchMode::Unranked | MatchMode::BotMatch | MatchMode::StreetBrawl
            )
        {
            return;
        }
        let (humans, total) = (humans as u32, total as u32);
        self.match_peak_players = self.match_peak_players.max(total);
        // Bots have no account; against them at most one team is human.
        if humans <= TEAM_SIZE {
            return;
        }
        if self.match_peak_players > STREET_BRAWL_PLAYERS {
            state.match_mode = MatchMode::Unranked;
        } else if humans == STREET_BRAWL_PLAYERS {
            state.match_mode = MatchMode::StreetBrawl;
        }
    }

    fn prepare_match_hero_tracking(&mut self, state: &mut GameState) {
        state.hero_key = None;
        self.hero_window_open = true;
    }

    fn open_hero_window(&mut self) {
        self.hero_window_open = true;
    }

    pub fn reset_tracking(&mut self) {
        let account = self.local_account_id;
        *self = Self::new();
        self.local_account_id = account;
    }

    /// The next match whose lobby closed, oldest first, with what the log said about it.
    pub fn take_ended(&mut self) -> Option<EndedMatchInfo> {
        self.ended.pop_front()
    }

    /// Why the connection to the running match broke off, once per time.
    pub fn take_lost(&mut self) -> Option<String> {
        self.lost.take()
    }

    pub fn last_clock(&self) -> Option<i64> {
        self.last_clock
    }
}

impl Default for LogParser {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::{log_clock, LogParser};
    use crate::log::state::{GamePhase, GameState, MatchMode};

    fn feed(parser: &mut LogParser, state: &mut GameState, lines: &[&str]) {
        for line in lines {
            parser.process_line(line, state);
        }
    }

    const LOCAL_AUTH: &str = "09/16 23:08:09 [SteamNetSockets] AuthStatus (steamid:76561198371579856):  Attempting  (Requesting cert)";
    const LOCAL_ID: u64 = 411_314_128;

    fn enter_hideout(parser: &mut LogParser, state: &mut GameState, humans: u32) {
        let players = format!("[Client] Players: {humans} (0 bots) / 31 humans");
        feed(
            parser,
            state,
            &[
                "[Client] CL:  Connected to '=[A:1:123:4567]'",
                "[Client] Map: \"dl_hideout\"",
                &players,
            ],
        );
    }

    fn start_online_match(parser: &mut LogParser, state: &mut GameState, players: u32) {
        let players = format!("[Client] Players: {players} (0 bots) / 31 humans");
        feed(
            parser,
            state,
            &[
                "Lobby 101893467646487792 for Match 81374442 created",
                "[Client] CL:  Connected to '=[A:1:987:6543]'",
                "[Client] Map: \"dl_midtown\"",
                &players,
            ],
        );
    }

    #[test]
    fn reads_local_account_id_from_steam_auth_status() {
        let mut parser = LogParser::new();
        let mut state = GameState::new();
        feed(&mut parser, &mut state, &[LOCAL_AUTH]);
        assert_eq!(state.local_account_id, Some(LOCAL_ID));
    }

    #[test]
    fn records_match_id_when_the_lobby_is_created() {
        let mut parser = LogParser::new();
        let mut state = GameState::new();
        enter_hideout(&mut parser, &mut state, 1);
        start_online_match(&mut parser, &mut state, 12);
        assert_eq!(state.match_id, Some(81_374_442));
        assert_eq!(state.phase, GamePhase::InMatch);
        assert_eq!(state.match_mode, MatchMode::Unranked);
    }

    #[test]
    fn next_match_replaces_the_match_id() {
        let mut parser = LogParser::new();
        let mut state = GameState::new();
        start_online_match(&mut parser, &mut state, 12);
        feed(
            &mut parser,
            &mut state,
            &[
                "Lobby 101893467646487792 for Match 81374442 destroyed",
                "Lobby 174141136703762847 for Match 106401183 created",
            ],
        );
        assert_eq!(state.match_id, Some(106_401_183));
        assert_eq!(state.phase, GamePhase::MatchIntro);
    }

    #[test]
    fn counts_members_who_were_in_the_party_before_us() {
        let mut parser = LogParser::new();
        let mut state = GameState::new();
        feed(
            &mut parser,
            &mut state,
            &[
                LOCAL_AUTH,
                "CMsgGCToClientPartyEvent: { party_id: 555 event: k_eJoinedParty initiator_account_id: 411314128 }",
            ],
        );
        assert_eq!(state.party_size, 2);

        enter_hideout(&mut parser, &mut state, 4);
        assert_eq!(state.party_size, 4);
        assert_eq!(state.phase, GamePhase::PartyHideout);
    }

    #[test]
    fn an_early_player_count_does_not_name_the_mode() {
        let mut parser = LogParser::new();
        let mut state = GameState::new();
        enter_hideout(&mut parser, &mut state, 1);
        start_online_match(&mut parser, &mut state, 7);
        assert_eq!(state.match_mode, MatchMode::Unknown);
        assert_eq!(state.expected_players(), 12);

        // The server's own bots do not make it a bot match.
        feed(&mut parser, &mut state, &["[Client] Players: 4 (2 bots) / 31 humans"]);
        assert_eq!(state.match_mode, MatchMode::Unknown);

        feed(&mut parser, &mut state, &["[Client] Players: 12 (0 bots) / 31 humans"]);
        assert_eq!(state.match_mode, MatchMode::Unranked);
    }

    #[test]
    fn the_hud_count_names_the_mode() {
        let mut parser = LogParser::new();
        let mut state = GameState::new();
        // In the hideout the HUD's players say nothing about a match.
        enter_hideout(&mut parser, &mut state, 1);
        parser.apply_hud_count(&mut state, 8, 8);
        assert_eq!(state.match_mode, MatchMode::Unknown);

        start_online_match(&mut parser, &mut state, 5);
        parser.apply_hud_count(&mut state, 8, 8);
        assert_eq!(state.match_mode, MatchMode::StreetBrawl);
        // Only eight of twelve were there yet; a player who leaves later changes nothing.
        parser.apply_hud_count(&mut state, 12, 12);
        assert_eq!(state.match_mode, MatchMode::Unranked);
        parser.apply_hud_count(&mut state, 8, 8);
        assert_eq!(state.match_mode, MatchMode::Unranked);
    }

    #[test]
    fn bot_matches_stay_bot_matches() {
        let mut parser = LogParser::new();
        let mut state = GameState::new();
        start_online_match(&mut parser, &mut state, 1);
        feed(&mut parser, &mut state, &["[Client] Players: 6 (6 bots) / 31 humans"]);
        assert_eq!(state.match_mode, MatchMode::BotMatch);
        parser.apply_hud_count(&mut state, 6, 12);
        assert_eq!(state.match_mode, MatchMode::BotMatch);
        // Twelve accounts are twelve people, whatever the log said.
        parser.apply_hud_count(&mut state, 12, 12);
        assert_eq!(state.match_mode, MatchMode::Unranked);
    }

    #[test]
    fn reports_the_ended_match_once() {
        let mut parser = LogParser::new();
        let mut state = GameState::new();
        start_online_match(&mut parser, &mut state, 12);
        assert_eq!(parser.take_ended().map(|e| e.match_id), None);

        feed(
            &mut parser,
            &mut state,
            &["Lobby 101893467646487792 for Match 81374442 destroyed"],
        );
        assert_eq!(parser.take_ended().map(|e| e.match_id), Some(81_374_442));
        assert_eq!(parser.take_ended().map(|e| e.match_id), None);
    }

    #[test]
    fn every_match_that_ended_in_one_read_is_reported() {
        let mut parser = LogParser::new();
        let mut state = GameState::new();
        feed(
            &mut parser,
            &mut state,
            &[
                "12/15 18:05:40 Lobby 1 for Match 70 created",
                "12/15 18:38:20 Lobby 1 for Match 70 destroyed",
                "12/15 18:45:00 Lobby 2 for Match 71 created",
                "12/15 19:20:00 Lobby 2 for Match 71 destroyed",
                "12/15 19:20:00 Lobby 2 for Match 71 destroyed",
            ],
        );
        let ended: Vec<_> = std::iter::from_fn(|| parser.take_ended()).map(|e| (e.match_id, e.end_clock.unwrap() - e.start_clock.unwrap())).collect();
        assert_eq!(ended, [(70, 32 * 60 + 40), (71, 35 * 60)]);
    }

    #[test]
    fn ended_match_keeps_hero_mode_and_clock() {
        let mut parser = LogParser::new();
        let mut state = GameState::new();
        feed(
            &mut parser,
            &mut state,
            &[
                "12/15 18:02:16 [Client] Map: \"dl_hideout\"",
                "12/15 18:02:19 [Hideout] Hideout Lobby Connection State: Connected (5)",
                "12/15 18:05:40 Lobby 101893467646487792 for Match 81374442 created",
                "12/15 18:05:45 [Client] Map: \"dl_midtown\"",
                "12/15 18:05:47 [Client] Players: 12 (0 bots) / 31 humans",
                "12/15 18:06:01 [Client] VMDL Camera Pose Success! models/heroes/inferno/inferno.vmdl",
                "12/15 18:06:30 OnGameStateChanged: GameInProgress (7)",
                "12/15 18:38:20 Lobby 101893467646487792 for Match 81374442 destroyed",
                "12/15 18:38:32 [Client] Map: \"dl_hideout\"",
            ],
        );
        let ended = parser.take_ended().expect("ended match");
        assert_eq!(ended.match_id, 81_374_442);
        assert_eq!(ended.hero_key.as_deref(), Some("inferno"));
        assert_eq!(ended.match_mode, MatchMode::Unranked);
        let (start, end) = (ended.start_clock.unwrap(), ended.end_clock.unwrap());
        assert_eq!(end - start, 32 * 60 + 40);
        assert_eq!(parser.last_clock().unwrap() - end, 12);
    }

    #[test]
    fn log_clock_reads_the_line_prefix() {
        assert_eq!(log_clock("01/01 00:00:05 x"), Some(5));
        assert_eq!(log_clock("02/01 00:00:00 x"), Some(31 * 86_400));
        assert_eq!(log_clock("Lobby 1 for Match 2 created"), None);
        assert_eq!(log_clock("13/01 00:00:00 x"), None);
    }

    #[test]
    fn pre_game_wait_does_not_end_the_match() {
        let mut parser = LogParser::new();
        let mut state = GameState::new();
        start_online_match(&mut parser, &mut state, 12);
        feed(&mut parser, &mut state, &["OnGameStateChanged: PreGameWait (6)"]);
        assert_eq!(state.phase, GamePhase::InMatch);

        assert!(!state.played_out);
        feed(&mut parser, &mut state, &["OnGameStateChanged: PostGame (8)"]);
        assert_eq!((state.phase, state.played_out), (GamePhase::PostMatch, true));
    }

    /// Recorded 2026-12-30: the match counted as Sandbox and was not recorded.
    #[test]
    fn a_match_found_while_testing_a_hero_is_a_match_of_its_own() {
        let mut parser = LogParser::new();
        let mut state = GameState::new();
        feed(
            &mut parser,
            &mut state,
            &[
                "[Client] CL:  Connected to '127.0.0.1:27015'",
                "[Client] Map: \"new_player_basics\"",
                "OnGameStateChanged: GameInProgress (7)",
                "[Client] vmdl camera pose success! models/heroes/inferno/inferno.vmdl",
            ],
        );
        assert_eq!((state.match_mode, state.loaded), (MatchMode::Sandbox, true));
        feed(&mut parser, &mut state, &["Lobby 101893467646487792 for Match 81374442 created"]);
        assert_eq!((state.match_mode, state.loaded, state.match_id), (MatchMode::Unknown, false, Some(81374442)));
        assert_eq!((state.hero_key.as_deref(), state.match_start_time), (None, None));
        start_online_match(&mut parser, &mut state, 12);
        assert_eq!((state.phase.in_match(), state.match_mode), (true, MatchMode::Unranked));
    }

    #[test]
    fn normalizes_hero_codenames() {
        let mut parser = LogParser::new();
        let mut state = GameState::new();
        state.phase = GamePhase::InMatch;
        state.match_mode = MatchMode::Sandbox;
        feed(
            &mut parser,
            &mut state,
            &["[client] vmdl camera pose success! models/heroes/gigawatt_prisoner/model.vmdl"],
        );
        assert_eq!(state.hero_key.as_deref(), Some("gigawatt_prisoner"));
    }
}
