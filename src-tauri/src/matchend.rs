//! How a match stood when it ended, shown until deadlock-api.com has the match.
//!
//! Everything comes from the build loader mod's lines: the last `board` before the match closed, the
//! souls of both teams once a minute, the account ids from `players`, and "[DeadlockStats] result won"
//! or "lost" from the game's end screen. The screen comes after the match counts as over, so the lines
//! of the seconds after it still belong to it. Until then its panel can show the match before. In those
//! seconds the game's clock and souls run on, so of them only the kills, deaths and assists count.

use crate::board::{LiveBoard, LivePlayer, Side};
use crate::log::state::GameState;
use crate::roster::parse_hud_line;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EndPlayer {
    #[serde(flatten)]
    pub values: LivePlayer,
    pub account_id: Option<u64>,
}

/// Both teams' souls at a moment of the match.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamSouls {
    pub clock_s: u32,
    pub own: u32,
    pub enemy: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MatchEnd {
    pub clock_s: u32,
    /// None when the end screen was not read, such as after leaving early.
    pub won: Option<bool>,
    pub players: Vec<EndPlayer>,
    pub souls: Vec<TeamSouls>,
}

/// None while anyone's souls are missing.
fn team_souls(board: &LiveBoard) -> Option<TeamSouls> {
    let mut sum = TeamSouls { clock_s: board.clock_s, own: 0, enemy: 0 };
    for p in &board.players {
        let team = if p.side == Side::Enemy { &mut sum.enemy } else { &mut sum.own };
        *team += p.souls?;
    }
    Some(sum)
}

fn parse_result(line: &str) -> Option<bool> {
    match line.split("[DeadlockStats] result ").nth(1)?.trim() {
        "won" => Some(true),
        "lost" => Some(false),
        _ => None,
    }
}

/// The mod writes a board every 5 seconds.
const BOARD_EVERY: Duration = Duration::from_secs(5);

/// How long after the last line of a match another one can still belong to it.
const AFTER_END: Duration = Duration::from_secs(60);

#[derive(Default)]
struct Current {
    match_id: Option<u64>,
    /// The match is recorded: what changes from now on has to be stored again.
    closed: bool,
    /// Played to the end, so the end screen is about this match.
    finished: bool,
    accounts: HashMap<u32, u64>,
    end: Option<MatchEnd>,
    read_at: Option<Instant>,
}

impl Current {
    fn is_recent(&self, now: Instant) -> bool {
        self.read_at.is_some_and(|at| now.saturating_duration_since(at) <= AFTER_END)
    }

    /// The game reported the end: brings the clock from the last board to it.
    fn finish(&mut self, now: Instant) {
        if !self.finished && let (Some(end), Some(read_at)) = (&mut self.end, self.read_at) {
            end.clock_s += now.saturating_duration_since(read_at).min(BOARD_EVERY).as_secs() as u32;
        }
        self.finished = true;
    }

    /// The top bar brings the last kills, deaths and assists only after the end.
    fn on_late_board(&mut self, board: &LiveBoard) {
        for p in self.end.iter_mut().flat_map(|end| &mut end.players) {
            let Some(now) = board.players.iter().find(|b| (b.hero_id, b.side) == (p.values.hero_id, p.values.side)) else { continue };
            p.values.kills = now.kills.or(p.values.kills);
            p.values.deaths = now.deaths.or(p.values.deaths);
            p.values.assists = now.assists.or(p.values.assists);
        }
    }

    fn on_board(&mut self, board: &LiveBoard, in_match: bool, now: Instant) {
        let clock_s = board.clock_s;
        if in_match {
            // The first lines can still show the match before.
            self.end = self.end.take().filter(|end| end.clock_s <= clock_s);
        } else {
            // The hideout has a top bar too, with a clock that starts again and fewer players.
            let same = self.end.as_ref().is_some_and(|end| {
                (end.clock_s..=end.clock_s + AFTER_END.as_secs() as u32).contains(&clock_s) && board.players.len() >= end.players.len()
            });
            if !same || !self.is_recent(now) {
                return;
            }
            if self.finished {
                return self.on_late_board(board);
            }
        }
        let before = self.end.take();
        let won = before.as_ref().and_then(|end| end.won);
        let mut souls = before.map(|end| end.souls).unwrap_or_default();
        let minute = souls.last().map_or(0, |last| last.clock_s / 60);
        if clock_s / 60 > minute {
            souls.extend(team_souls(board));
        }
        let players = board.players.iter().map(|p| EndPlayer { values: p.clone(), account_id: self.accounts.get(&p.hero_id).copied() }).collect();
        self.end = Some(MatchEnd { clock_s, won, players, souls });
        self.read_at = Some(now);
    }

    fn on_line(&mut self, line: &str, board: Option<&LiveBoard>, in_match: bool, now: Instant) -> Option<(u64, MatchEnd)> {
        let before = self.end.clone().filter(|_| self.closed);
        if let Some(board) = board {
            self.on_board(board, in_match, now);
        } else if let Some(won) = parse_result(line) {
            if self.finished && self.is_recent(now) {
                self.end.as_mut()?.won = Some(won);
            }
        } else if in_match && let Some(roster) = parse_hud_line(line) {
            self.accounts.extend(roster.players.iter().map(|p| (p.hero_id, p.account_id)));
        }
        if !self.closed || self.end == before {
            return None;
        }
        self.match_id.zip(self.end.clone())
    }
}

#[derive(Default)]
pub struct MatchEndTracker(Mutex<Current>);

impl MatchEndTracker {
    pub fn on_game_state(&self, state: &GameState) {
        let match_id = state.match_id;
        let mut current = self.0.lock().expect("lock");
        if state.in_match() && match_id.is_some() && current.match_id != match_id {
            *current = Current { match_id, ..Current::default() };
        }
        if state.played_out && current.match_id == match_id {
            current.finish(Instant::now());
        }
    }

    /// Takes a line of the mod and its board, if it is one. Returns what a match recorded before
    /// looks like now, when this line changed it.
    pub fn on_mod_line(&self, line: &str, board: Option<&LiveBoard>, in_match: bool) -> Option<(u64, MatchEnd)> {
        self.0.lock().expect("lock").on_line(line, board, in_match, Instant::now())
    }

    /// The match is over; its last lines can still come.
    pub fn close(&self, match_id: u64) -> Option<MatchEnd> {
        let mut current = self.0.lock().expect("lock");
        if current.match_id != Some(match_id) {
            return None;
        }
        current.closed = true;
        current.end.clone()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::board;
    use crate::log::state::MatchMode;

    fn playing(match_id: u64) -> GameState {
        let mut state = GameState { match_id: Some(match_id), ..GameState::new() };
        state.start_match(MatchMode::Unknown);
        state
    }

    /// `played_out`: the game reported the end, else the player left.
    fn over(match_id: u64, played_out: bool) -> GameState {
        let mut state = playing(match_id);
        state.end_match();
        GameState { played_out, ..state }
    }

    fn feed(tracker: &MatchEndTracker, in_match: bool, line: &str) -> Option<(u64, MatchEnd)> {
        tracker.on_mod_line(line, board::parse(line).as_ref(), in_match)
    }

    fn played() -> MatchEndTracker {
        let tracker = MatchEndTracker::default();
        tracker.on_game_state(&playing(7));
        feed(&tracker, true, "[DeadlockStats] players 2/2: a15:111 b31:222");
        for line in ["board 58 m15:3:900:0/0/0 e31:3:800:0/0/0", "board 63 m15:3:1,000:0/0/0 e31:3:900:0/0/0", "board 68 m15:3:1,100:0/0/0 e31:3:950:0/0/0", "board 1800 m15:30:40k:5/2/7 e31:29:38k:2/5/3"] {
            assert_eq!(feed(&tracker, true, &format!("[DeadlockStats] {line}")), None);
        }
        tracker
    }

    #[test]
    fn keeps_the_last_values_and_one_souls_point_a_minute() {
        let end = played().close(7).expect("an end");
        assert_eq!((end.clock_s, end.won), (1800, None));
        assert_eq!(end.players[0].values.kills, Some(5));
        assert_eq!(end.players.iter().map(|p| p.account_id).collect::<Vec<_>>(), [Some(111), Some(222)]);
        assert_eq!(end.souls.iter().map(|s| (s.clock_s, s.own, s.enemy)).collect::<Vec<_>>(), [(63, 1000, 900), (1800, 40_000, 38_000)]);
        assert_eq!(played().close(8), None, "another match");
    }

    #[test]
    fn the_end_screen_comes_after_the_match() {
        let tracker = played();
        tracker.on_game_state(&over(7, true));
        tracker.close(7);
        let (id, end) = feed(&tracker, false, "[DeadlockStats] result won").expect("a change");
        assert_eq!((id, end.won), (7, Some(true)));
        assert_eq!(feed(&tracker, false, "[DeadlockStats] result won"), None, "nothing new");
        let (_, end) = feed(&tracker, false, "[DeadlockStats] board 1805 m15:30:41k:6/2/9 e31:29:38k:2/6/3").expect("later values");
        let own = &end.players[0].values;
        assert_eq!((end.won, end.clock_s, own.souls), (Some(true), 1800, Some(40_000)), "clock and souls run on after the end");
        assert_eq!((own.kills, own.assists), (Some(6), Some(9)), "the last kills come late");
        // The hideout: its clock starts again.
        assert_eq!(feed(&tracker, false, "[DeadlockStats] board 13 m64:0:600:4/8/12 e6:0:600:0/0/0"), None);
        assert_eq!(tracker.close(7).unwrap().players[0].values.hero_id, 15);
    }

    #[test]
    fn the_clock_goes_on_from_the_last_board_to_the_end() {
        let at = Instant::now();
        let ended = |after_s| {
            let end = Some(MatchEnd { clock_s: 1797, won: None, players: Vec::new(), souls: Vec::new() });
            let mut current = Current { end, read_at: Some(at), ..Current::default() };
            current.finish(at + Duration::from_secs(after_s));
            current.finish(at + Duration::from_secs(after_s + 3));
            current.end.unwrap().clock_s
        };
        assert_eq!(ended(4), 1801);
        assert_eq!(ended(40), 1802, "no longer than until the next board");
    }

    #[test]
    fn the_end_screen_of_the_match_before_does_not_count() {
        let tracker = played();
        feed(&tracker, true, "[DeadlockStats] result lost");
        assert_eq!(tracker.close(7).unwrap().won, None);
        // Left before the end: the hideout still says how the match before went.
        tracker.on_game_state(&over(7, false));
        assert_eq!(feed(&tracker, false, "[DeadlockStats] result lost"), None);
        assert_eq!(tracker.close(7).unwrap().won, None);
        tracker.on_game_state(&playing(8));
        assert_eq!(tracker.close(8), None, "nothing carries over to the next match");
    }

    #[test]
    fn reads_back_what_it_stored() {
        let end = played().close(7).unwrap();
        let text = serde_json::to_string(&end).unwrap();
        assert!(text.contains(r#""side":"own","heroId":15"#), "{text}");
        assert_eq!(serde_json::from_str::<MatchEnd>(&text).unwrap(), end);
    }
}
