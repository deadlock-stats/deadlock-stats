//! Spike: can we get the 12 players of a running match?
//!
//! An example, not a bin target, so the installer does not ship it.
//!
//!   cargo run --example roster_spike -- auto        # pick a running 6v6 match from /v1/matches/active
//!   cargo run --example roster_spike -- <match_id>  # a specific match
//!
//! Uses the live-broadcast path only (the expensive one). Each new match costs one
//! spectate: without DEADLOCK_API_KEY that is 6 per hour per IP. Players' names and
//! account ids are not printed unless --names is given.

use deadlock_stats_lib::api::ApiClient;
use deadlock_stats_lib::roster::from_live_broadcast;
use std::time::Duration;

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let show_names = args.iter().any(|a| a == "--names");
    let target = args.iter().find(|a| !a.starts_with("--")).cloned().unwrap_or_else(|| "auto".into());
    let api = ApiClient::from_env();

    let (match_id, expected) = if target == "auto" {
        let active = api.get_json("/v1/matches/active").await.unwrap_or_else(|e| fail(&e.to_string()));
        let found = active
            .as_array()
            .and_then(|all| all.iter().find(|m| m["players"].as_array().is_some_and(|p| p.len() == 12)))
            .unwrap_or_else(|| fail("no running 6v6 match in /v1/matches/active"));
        (found["match_id"].as_u64().unwrap_or_else(|| fail("match without id")), 12)
    } else {
        (target.parse().unwrap_or_else(|_| fail("match id must be a number")), 12)
    };

    println!("match {match_id}: streaming live roster (api key: {})", api.has_api_key());
    match from_live_broadcast(&api, match_id, expected, Duration::from_secs(60)).await {
        Ok(roster) => {
            println!(
                "players: {} | complete: {} | {} ms | {} KiB read",
                roster.players.len(),
                roster.complete,
                roster.elapsed_ms,
                roster.bytes_read / 1024
            );
            for p in &roster.players {
                let who = if show_names { format!("account {:>10} {}", p.account_id, p.name.as_deref().unwrap_or_default()) } else { "<hidden>".into() };
                println!("  team {} hero {:>3} {who}", p.team, p.hero_id);
            }
            if !roster.complete {
                std::process::exit(2);
            }
        }
        Err(error) => fail(&error.to_string()),
    }
}

fn fail(message: &str) -> ! {
    eprintln!("error: {message}");
    std::process::exit(1);
}
