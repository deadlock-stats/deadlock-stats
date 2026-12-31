//! The player's own souls during a match, for the overlay's comparison with their rank.
//!
//! The build loader mod logs "[DeadlockStats] souls 754 12,345" every five seconds: the match clock in
//! seconds and the text of the player's entry in the game's top bar.

use std::sync::Mutex;
use std::time::Instant;

/// The player's souls at a moment of the match.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveSouls {
    pub clock_s: u32,
    pub souls: u32,
}

/// Parses the mod's line. The text is what the game shows: "600", "12,345", "12.345" or "12.3k".
pub fn parse(line: &str) -> Option<LiveSouls> {
    let (clock, text) = line.split("[DeadlockStats] souls ").nth(1)?.split_once(' ')?;
    Some(LiveSouls { clock_s: clock.parse().ok()?, souls: parse_number(text.trim())? })
}

/// Before a "k" a dot or comma is the decimal mark, otherwise it only groups the digits.
pub(crate) fn parse_number(text: &str) -> Option<u32> {
    if let Some(thousands) = text.strip_suffix(['k', 'K']) {
        let value: f64 = thousands.replace(',', ".").parse().ok()?;
        return (0.0..1000.0).contains(&value).then(|| (value * 1000.0).round() as u32);
    }
    let digits: String = text.chars().filter(|c| !matches!(c, ',' | '.' | '\'' | '’') && !c.is_whitespace()).collect();
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    digits.parse().ok()
}

/// How often the value goes to the app's log file, in match seconds.
const LOG_EVERY_S: u32 = 300;

#[derive(Default)]
struct Match {
    match_id: Option<u64>,
    last: Option<LiveSouls>,
    highest: u32,
    logged_at: Option<u32>,
    unreliable: bool,
}

/// The hideout has a top bar with a clock and souls too. While the match loads, the mod still reads
/// that one, so a clock that just runs on from the hideout is not the match yet.
#[derive(Clone, Copy)]
struct Hideout {
    clock_s: u32,
    seen: Instant,
}

impl Hideout {
    /// Room for the time between two lines of the mod and for a slow load.
    const SLACK_S: u64 = 10;

    fn runs_on(&self, clock_s: u32, now: Instant) -> bool {
        let latest = u64::from(self.clock_s) + now.saturating_duration_since(self.seen).as_secs() + Self::SLACK_S;
        clock_s >= self.clock_s && u64::from(clock_s) <= latest
    }
}

#[derive(Default)]
pub struct SoulsTracker {
    state: Mutex<Match>,
    hideout: Mutex<Option<Hideout>>,
}

impl SoulsTracker {
    /// Takes a line of the mod while no match runs.
    pub fn on_hideout_line(&self, line: &str) {
        if let Some(LiveSouls { clock_s, .. }) = parse(line) {
            *self.hideout.lock().expect("lock") = Some(Hideout { clock_s, seen: Instant::now() });
        }
    }

    /// Takes the running match's id. Testing a hero counts as a match too, so one can begin with no
    /// hideout in between: then the clock so far is what the mod still reads while the match loads.
    /// Returns whether values from before have to go.
    pub fn on_match(&self, match_id: Option<u64>) -> bool {
        let mut state = self.state.lock().expect("lock");
        if state.match_id == match_id {
            return false;
        }
        let before = std::mem::replace(&mut *state, Match { match_id, ..Match::default() });
        let Some(last) = before.last else { return false };
        *self.hideout.lock().expect("lock") = Some(Hideout { clock_s: last.clock_s, seen: Instant::now() });
        true
    }

    /// Whether this clock is still the hideout's, which the mod reads while the match loads.
    pub fn is_hideout(&self, clock_s: u32) -> bool {
        self.hideout.lock().expect("lock").is_some_and(|h| h.runs_on(clock_s, Instant::now()))
    }

    /// Takes a line of the mod; returns the value when it is new. Only call it during a match.
    pub fn on_mod_line(&self, line: &str) -> Option<LiveSouls> {
        self.at(parse(line)?, Instant::now())
    }

    fn at(&self, now: LiveSouls, time: Instant) -> Option<LiveSouls> {
        {
            let mut hideout = self.hideout.lock().expect("lock");
            if hideout.is_some_and(|h| h.runs_on(now.clock_s, time)) {
                return None;
            }
            *hideout = None;
        }
        let mut state = self.state.lock().expect("lock");
        if state.last.is_some_and(|last| now.clock_s < last.clock_s) {
            *state = Match { match_id: state.match_id, ..Match::default() };
        }
        let known = state.last.replace(now) == Some(now);
        if state.unreliable || known {
            return None;
        }
        // Souls earned over the match only dip a little (a death drops the unsecured ones). A
        // number that falls to half is something else, such as the souls left to spend.
        if state.highest >= 3000 && now.souls < state.highest / 2 {
            state.unreliable = true;
            crate::log_line(format_args!(
                "[souls] fell from {} to {} at {} s: not the souls earned, not shown in this match",
                state.highest, now.souls, now.clock_s
            ));
            return None;
        }
        state.highest = state.highest.max(now.souls);
        if state.logged_at.is_none_or(|at| now.clock_s >= at + LOG_EVERY_S) {
            state.logged_at = Some(now.clock_s);
            crate::log_line(format_args!("[souls] {} at {} s", now.souls, now.clock_s));
        }
        Some(now)
    }

    /// The match is over: nothing carries over to the next one.
    pub fn reset(&self) {
        *self.state.lock().expect("lock") = Match::default();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn reads_the_numbers_the_game_shows() {
        let line = |text: &str| parse(&format!("12/23 10:00:00 [PanoramaScript] [DeadlockStats] souls 754 {text}")).map(|s| s.souls);
        assert_eq!(line("600"), Some(600));
        assert_eq!(line("12,345"), Some(12_345));
        assert_eq!(line("12.345"), Some(12_345));
        assert_eq!(line("12\u{a0}345"), Some(12_345));
        assert_eq!(line("12.3k"), Some(12_300));
        assert_eq!(line("12,3k"), Some(12_300));
        assert_eq!(line("abc"), None);
        assert_eq!(line("-5"), None);
        assert_eq!(parse("[DeadlockStats] souls"), None);
        assert_eq!(parse("[DeadlockStats] enemies 6/6: Abrams"), None);
    }

    #[test]
    fn new_values_only_and_no_souls_to_spend() {
        let tracker = SoulsTracker::default();
        let at = |clock: u32, souls: u32| tracker.on_mod_line(&format!("[DeadlockStats] souls {clock} {souls}")).map(|s| s.souls);
        assert_eq!(at(5, 600), Some(600));
        assert_eq!(at(5, 600), None);
        assert_eq!(at(600, 6000), Some(6000));
        assert_eq!(at(605, 5200), Some(5200)); // a death
        assert_eq!(at(610, 900), None); // spent in the shop
        assert_eq!(at(615, 7000), None); // and hidden for the rest of the match
        assert_eq!(at(3, 600), Some(600)); // the clock went back: a new match
        tracker.reset();
        assert_eq!(at(3, 600), Some(600));
    }

    #[test]
    fn the_hideout_clock_is_not_the_match() {
        let tracker = SoulsTracker::default();
        tracker.on_hideout_line("[DeadlockStats] souls 135 620");
        let start = Instant::now();
        let at = |clock_s: u32, souls: u32, after: u64| tracker.at(LiveSouls { clock_s, souls }, start + Duration::from_secs(after)).map(|s| s.souls);
        assert_eq!(at(140, 620, 5), None); // the match loads, the mod still reads the hideout
        assert_eq!(at(4, 600, 90), Some(600)); // the match started
        assert_eq!(at(140, 1500, 226), Some(1500)); // and reaches the hideout's clock later

        tracker.reset();
        tracker.on_hideout_line("[DeadlockStats] souls 30 600");
        assert_eq!(at(1200, 9000, 20), Some(9000)); // back in a running match
    }

    #[test]
    fn a_match_out_of_a_hero_test_starts_without_its_souls() {
        let tracker = SoulsTracker::default();
        let start = Instant::now();
        let at = |clock_s: u32, souls: u32, after: u64| tracker.at(LiveSouls { clock_s, souls }, start + Duration::from_secs(after)).map(|s| s.souls);
        assert!(!tracker.on_match(Some(1))); // the hero test keeps the last match's id
        assert_eq!(at(163, 1200, 0), Some(1200));
        assert!(!tracker.on_match(Some(1)));
        assert!(tracker.on_match(Some(2)));
        assert!(tracker.is_hideout(164));
        assert_eq!(at(164, 1200, 5), None);
        assert_eq!(at(3, 600, 70), Some(600));
        assert!(!tracker.is_hideout(4));
        assert!(!tracker.on_match(Some(2)));
        assert_eq!(at(165, 1500, 232), Some(1500));
    }
}
