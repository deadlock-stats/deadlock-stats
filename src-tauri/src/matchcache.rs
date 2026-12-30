//! A finished match never changes, so its metadata (`/v1/matches/{id}/metadata`) is kept on disk
//! in Deadlock Stats' own folder and asked for only once. Only the parts the app shows are kept: the
//! full answer is about 1.5 MB, the kept part about a third of that. The newest `KEEP` matches
//! stay; older files are deleted.

use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::path::{Path, PathBuf};

const KEEP: usize = 60;

const MATCH_FIELDS: &[&str] = &["match_id", "start_time", "duration_s", "winning_team", "game_mode", "match_mode", "not_scored", "damage_matrix", "objectives", "mid_boss", "match_pauses"];
const PLAYER_FIELDS: &[&str] = &[
    "account_id",
    "hero_id",
    "team",
    "kills",
    "deaths",
    "assists",
    "net_worth",
    "last_hits",
    "denies",
    "level",
    "player_slot",
    "assigned_lane",
    "items",
    "stats",
    "death_details",
    "abandon_match_time_s",
];
const SNAPSHOT_FIELDS: &[&str] = &[
    "time_stamp_s",
    "net_worth",
    "deaths",
    "player_damage",
    "player_damage_taken",
    "player_healing",
    "boss_damage",
    "neutral_damage",
    "shots_hit",
    "shots_missed",
    "hero_bullets_hit",
    "hero_bullets_hit_crit",
];
/// Counted up when more is kept: files from before are asked for once more.
const FORMAT: u64 = 3;

/// Half the side of the square the minimap shows, in game units (`radius` of `/v1/assets/map`).
const MAP_RADIUS: f64 = 10752.0;
/// Positions are kept as steps from 0 to this along the map's side, about 21 game units each.
const MAP_STEPS: f64 = 1023.0;

/// The match id of a `/v1/matches/{id}/metadata` path (any query), else None.
pub fn match_id_of(path: &str) -> Option<u64> {
    let path = path.split('?').next()?;
    let id = path.strip_prefix("/v1/matches/")?.strip_suffix("/metadata")?;
    id.parse().ok()
}

fn pick(object: &Map<String, Value>, fields: &[&str]) -> Map<String, Value> {
    fields.iter().filter_map(|f| object.get(*f).map(|v| ((*f).to_string(), v.clone()))).collect()
}

/// `match_paths` for the map replay: one point per second and player on the minimap's square,
/// x to the right and y down, -1 where the player is dead (the API gives the corner 0,0 then).
/// Null when the match has no usable positions.
fn replay(info: &Map<String, Value>) -> Value {
    let number = |object: &Value, key: &str| object.get(key).and_then(Value::as_f64);
    let Some(paths) = info.get("match_paths").filter(|p| number(p, "interval_s") == Some(1.0)) else {
        return Value::Null;
    };
    let axis = |path: &Value, name: &str, side: f64| -> Option<Vec<i64>> {
        let (min, max) = (number(path, &format!("{name}_min"))?, number(path, &format!("{name}_max"))?);
        let resolution = number(paths, &format!("{name}_resolution")).filter(|r| *r > 0.0)?;
        let step = |raw: f64| {
            let at = side * (min + (max - min) * raw / resolution);
            (((at + MAP_RADIUS) / (2.0 * MAP_RADIUS)).clamp(0.0, 1.0) * MAP_STEPS).round() as i64
        };
        path.get(format!("{name}_pos"))?.as_array()?.iter().map(|raw| raw.as_f64().map(step)).collect()
    };
    let track = |path: &Value| -> Option<Value> {
        let (mut x, mut y) = (axis(path, "x", 1.0)?, axis(path, "y", -1.0)?);
        let raw = |key: &str| path.get(key).and_then(Value::as_array);
        for (i, (rx, ry)) in raw("x_pos")?.iter().zip(raw("y_pos")?).enumerate() {
            if rx.as_f64() == Some(0.0) && ry.as_f64() == Some(0.0) {
                (x[i], y[i]) = (-1, -1);
            }
        }
        Some(json!({ "player_slot": path.get("player_slot")?.as_i64()?, "x": x, "y": y }))
    };
    let players: Vec<Value> = paths.get("paths").and_then(Value::as_array).into_iter().flatten().filter_map(track).collect();
    if players.is_empty() {
        return Value::Null;
    }
    json!({ "radius": MAP_RADIUS, "steps": MAP_STEPS, "players": players })
}

/// The metadata with only the fields the app reads.
pub fn trim(body: &Value) -> Value {
    let Some(info) = body.get("match_info").and_then(Value::as_object) else {
        return body.clone();
    };
    let mut kept = pick(info, MATCH_FIELDS);
    let players: Vec<Value> = info
        .get("players")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(Value::as_object)
                .map(|p| {
                    let mut player = pick(p, PLAYER_FIELDS);
                    if let Some(stats) = p.get("stats").and_then(Value::as_array) {
                        let snaps = stats.iter().filter_map(Value::as_object).map(|s| Value::Object(pick(s, SNAPSHOT_FIELDS))).collect();
                        player.insert("stats".into(), Value::Array(snaps));
                    }
                    Value::Object(player)
                })
                .collect()
        })
        .unwrap_or_default();
    kept.insert("players".into(), Value::Array(players));
    kept.insert("replay".into(), replay(info));
    json!({ "format": FORMAT, "match_info": kept })
}

fn file(dir: &Path, id: u64) -> PathBuf {
    dir.join(format!("{id}.json"))
}

/// None also for a file with less in it, so its match is asked for once more.
pub fn load(dir: &Path, id: u64) -> Option<String> {
    #[derive(Deserialize)]
    struct Stored {
        format: Option<u64>,
    }
    let text = std::fs::read_to_string(file(dir, id)).ok()?;
    let stored: Stored = serde_json::from_str(&text).ok()?;
    (stored.format == Some(FORMAT)).then_some(text)
}

/// Writes the trimmed metadata and deletes the oldest files beyond `KEEP`.
pub fn store(dir: &Path, id: u64, trimmed: &str) {
    if std::fs::create_dir_all(dir).is_err() {
        return;
    }
    if std::fs::write(file(dir, id), trimmed).is_err() {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    let mut files: Vec<(std::time::SystemTime, PathBuf)> = entries
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .filter_map(|p| Some((std::fs::metadata(&p).ok()?.modified().ok()?, p)))
        .collect();
    if files.len() <= KEEP {
        return;
    }
    files.sort();
    for (_, old) in &files[..files.len() - KEEP] {
        let _ = std::fs::remove_file(old);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn match_ids() {
        assert_eq!(match_id_of("/v1/matches/123/metadata?disable_steam=true"), Some(123));
        assert_eq!(match_id_of("/v1/matches/123/metadata"), Some(123));
        assert_eq!(match_id_of("/v1/matches/metadata?match_ids=1,2"), None);
        assert_eq!(match_id_of("/v1/matches/active"), None);
    }

    #[test]
    fn keeps_only_what_the_app_reads() {
        let body = json!({"match_info": {
            "match_id": 1, "duration_s": 1800, "match_paths": {"interval_s": 2}, "damage_matrix": {"x": 1},
            "players": [{"account_id": 5, "abandon_match_time_s": 539, "pings": [1], "stats": [{"time_stamp_s": 180, "net_worth": 900, "gold_player": 4}]}]
        }});
        let trimmed = trim(&body);
        let info = &trimmed["match_info"];
        assert!(info.get("match_paths").is_none());
        assert!(info["replay"].is_null());
        assert_eq!(info["damage_matrix"]["x"], 1);
        assert_eq!(info["players"][0]["account_id"], 5);
        assert_eq!(info["players"][0]["abandon_match_time_s"], 539);
        assert!(info["players"][0].get("pings").is_none());
        assert_eq!(info["players"][0]["stats"][0], json!({"time_stamp_s": 180, "net_worth": 900}));
        assert_eq!(trimmed["format"], FORMAT);
    }

    #[test]
    fn positions_on_the_minimap() {
        let body = json!({"match_info": {"players": [], "match_paths": {
            "interval_s": 1, "x_resolution": 100, "y_resolution": 100,
            "paths": [{"player_slot": 4, "x_min": -10752.0, "x_max": 10752.0, "y_min": -10752.0, "y_max": 0.0,
                "x_pos": [50, 100, 0, 0], "y_pos": [100, 0, 0, 100], "health": [100, 100, 0, 100]}]
        }}});
        // World y points up, the picture's down; 0,0 is a dead player, not the corner.
        let expected = json!({"player_slot": 4, "x": [512, 1023, -1, 0], "y": [512, 1023, -1, 512]});
        assert_eq!(trim(&body)["match_info"]["replay"]["players"][0], expected);
    }

    #[test]
    fn stores_and_prunes() {
        let dir = std::env::temp_dir().join(format!("deadlock-stats-matchcache-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        for id in 0..(KEEP as u64 + 3) {
            store(&dir, id, &json!({"format": FORMAT, "match_info": {"match_id": id}}).to_string());
        }
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), KEEP);
        store(&dir, 7, &json!({"match_info": {"match_id": 7}}).to_string());
        assert!(load(&dir, 7).is_none(), "stored with less in it");
        let stored = json!({"format": FORMAT, "match_info": {"match_id": 7}}).to_string();
        store(&dir, 7, &stored);
        assert_eq!(load(&dir, 7), Some(stored));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
