//! Souls, level and K/D/A of everyone in the match, as the game's top bar has them.
//!
//! The build loader mod logs "[DeadlockStats] board 754 m15:16:12,345:5/2/7 u8:... e31:..." every
//! five seconds: the match clock in seconds, then per player whose it is (m the player, u their
//! team, e the enemies) with the hero id, level, souls and K/D/A. A field the game left empty is empty
//! here too.

use serde::{Deserialize, Serialize};
use std::sync::Mutex;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Side {
    Own,
    Ally,
    Enemy,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LivePlayer {
    pub side: Side,
    pub hero_id: u32,
    pub level: Option<u32>,
    pub souls: Option<u32>,
    pub kills: Option<u32>,
    pub deaths: Option<u32>,
    pub assists: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveBoard {
    pub clock_s: u32,
    pub players: Vec<LivePlayer>,
}

fn parse_player(token: &str) -> Option<LivePlayer> {
    let side = match token.chars().next()? {
        'm' => Side::Own,
        'u' => Side::Ally,
        'e' => Side::Enemy,
        _ => return None,
    };
    let mut fields = token[1..].split(':');
    let hero_id = fields.next()?.parse().ok().filter(|id| *id > 0)?;
    let mut number = || fields.next().and_then(crate::souls::parse_number);
    let (level, souls) = (number(), number());
    let mut score = fields.next().unwrap_or_default().split('/').map(|n| n.parse().ok());
    let (kills, deaths, assists) = (score.next().flatten(), score.next().flatten(), score.next().flatten());
    Some(LivePlayer { side, hero_id, level, souls, kills, deaths, assists })
}

pub fn parse(line: &str) -> Option<LiveBoard> {
    let (clock, players) = line.split("[DeadlockStats] board ").nth(1)?.split_once(' ')?;
    let players: Vec<LivePlayer> = players.split_whitespace().filter_map(parse_player).collect();
    // The hideout's top bar has an own entry too, but no one to compare it with.
    let sides = |side| players.iter().any(|p| p.side == side);
    (sides(Side::Own) && sides(Side::Enemy)).then_some(LiveBoard { clock_s: clock.parse().ok()?, players })
}

/// The latest values, for a window that opens in the middle of a match.
#[derive(Default)]
pub struct BoardStore(Mutex<Option<LiveBoard>>);

impl BoardStore {
    pub fn get(&self) -> Option<LiveBoard> {
        self.0.lock().expect("lock").clone()
    }

    /// Returns whether there was something else before.
    pub fn set(&self, board: Option<LiveBoard>) -> bool {
        let mut now = self.0.lock().expect("lock");
        let changed = *now != board;
        *now = board;
        changed
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_every_player_and_leaves_gaps_empty() {
        let line = "12/26 10:00:00 [PanoramaScript] [DeadlockStats] board 754 m15:16:12,345:5/2/7 u8:15:11.2k:0/1/3 e31::: e0:3:600:0/0/0";
        let board = parse(line).expect("a board");
        assert_eq!(board.clock_s, 754);
        assert_eq!(board.players.len(), 3); // hero 0 is not known yet
        let own = &board.players[0];
        assert_eq!((own.side, own.hero_id, own.level, own.souls), (Side::Own, 15, Some(16), Some(12_345)));
        assert_eq!((own.kills, own.deaths, own.assists), (Some(5), Some(2), Some(7)));
        assert_eq!(board.players[1].souls, Some(11_200));
        assert_eq!((board.players[2].side, board.players[2].souls, board.players[2].kills), (Side::Enemy, None, None));
    }

    #[test]
    fn a_top_bar_without_enemies_is_no_match() {
        assert_eq!(parse("[DeadlockStats] board 60 m15:1:600:0/0/0"), None);
        assert_eq!(parse("[DeadlockStats] souls 754 12,345"), None);
    }
}
