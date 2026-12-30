//! Build loading, the app's half. In a match Deadlock Stats keeps the live build ready. When the build
//! loader mod (`buildmod`) is about to load, it logs "[DeadlockStats] want build (auto)" or
//! "(button)" to console.log; Deadlock Stats then puts the build on the clipboard for that one load,
//! the mod pastes it and logs "[DeadlockStats] done ok" (or "done failed"), and Deadlock Stats puts back
//! what the player had on the clipboard. So the clipboard is borrowed for a few seconds only.
//! When no build is ready yet, Deadlock Stats remembers the request for a few seconds and answers it
//! as soon as the build is offered.
//!
//! The mod also logs the enemy team's heroes from the game's top bar ("[DeadlockStats] enemies 6/6:
//! Abrams, Haze, ..."); Deadlock Stats uses them for the counters, long before the live broadcast
//! names the players. At the start of a match the top bar can still show the hideout (its bot)
//! or the previous match; a team seen there is not taken for the new match.
//!
//! "Load in game" in the app is an order: any build, also a published one, for the shop the player opens
//! next. The mod logs "[DeadlockStats] shop opened"; Deadlock Stats then puts `SIGNAL` on the
//! clipboard, the mod sees it and asks with "want build (app)". An order goes before the live build,
//! also when the mod asks by itself. `LoadStatus` tells the windows how far it got.
//!
//! On Linux only text can be put back, so a clipboard holding anything else (an image, files) is
//! left alone there and nothing is loaded.

use crate::clipboard::{self, Content};
use crate::heronames;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

/// The longest the clipboard stays borrowed when the mod never reports back.
const LEND_TIMEOUT: Duration = Duration::from_secs(45);
/// How long a request without a ready build is remembered; the mod waits up to 30 s.
const WANT_TIMEOUT: Duration = Duration::from_secs(30);

/// What makes the mod ask for an ordered build; `load_build.js` looks for the same text.
const SIGNAL: &str = "deadlock-stats:load-build";
/// The answer to a mod that asks by itself while automatic loading is off: it stops for this match.
const OFF: &str = "deadlock-stats:auto-off";

/// A build in the game's paste format. `id` tells the windows which one it is.
#[derive(Clone, PartialEq)]
struct Build {
    id: String,
    code: String,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LoadPhase {
    #[default]
    Idle,
    /// Ordered, the shop is closed.
    Waiting,
    Loading,
    Loaded,
    Failed,
}

/// The last build on its way into the game in this match.
#[derive(Clone, Debug, Default, PartialEq, serde::Serialize)]
pub struct LoadStatus {
    pub id: Option<String>,
    pub phase: LoadPhase,
}

type Notify = Box<dyn Fn(LoadStatus) + Send + Sync>;

/// The enemy team as the mod read it from the top bar: hero names as the game shows them.
#[derive(Clone, Debug, Default, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModTeam {
    pub enemies: Vec<String>,
    /// Enemy players in the top bar, also those whose hero is not shown yet.
    pub total: u32,
}

fn is_target_dummy(name: &str) -> bool {
    let plain: String = name.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase();
    plain.starts_with("targetdummy")
}

impl ModTeam {
    /// The team as a comparable key: names ignore case (the game shows "Abrams" and "ABRAMS").
    fn key(&self) -> String {
        let mut names: Vec<String> = self.enemies.iter().map(|n| n.to_lowercase()).collect();
        names.sort();
        format!("{}:{}", self.total, names.join(","))
    }
}

/// Parses "[DeadlockStats] enemies 5/6: Abrams, Haze, ..." (the part after "enemies").
pub fn parse_team(line: &str) -> Option<ModTeam> {
    let rest = line.split("[DeadlockStats] enemies ").nth(1)?;
    let (count, names) = rest.split_once(':')?;
    let (_, total) = count.trim().split_once('/')?;
    let total = total.trim().parse().ok()?;
    let enemies = names.split(',').map(str::trim).filter(|n| !n.is_empty()).map(String::from).collect();
    Some(ModTeam { enemies, total })
}

/// When the mod asked for a build, and whether it did so by itself.
#[derive(Clone, Copy)]
struct Asked {
    at: Instant,
    by_itself: bool,
}

/// The clipboard while it holds `text` for the mod: the build, the signal for it or `OFF`.
/// `build` is the build's id, empty for `OFF`.
struct Lent {
    nr: u64,
    text: String,
    build: String,
    original: clipboard::Saved,
}

#[derive(Default)]
pub struct AutoLoad {
    /// The build for the current match.
    pending: Mutex<Option<Build>>,
    /// The build the player ordered with "Load in game".
    order: Mutex<Option<Build>>,
    shop_open: AtomicBool,
    status: Mutex<LoadStatus>,
    notify: OnceLock<Notify>,
    lent: Mutex<Option<Lent>>,
    /// Hero names in the language of the game client → English names.
    names: heronames::Translator,
    /// The mod's question for a build, until it reports the end of that load.
    asked: Mutex<Option<Asked>>,
    next_lend: AtomicU64,
    /// Automatic loading is on (the switch on Live and in Settings).
    auto: AtomicBool,
    /// The running game has the mod with the shop button, which never asks by itself.
    button_mod: AtomicBool,
    /// The mod got `OFF` in this match.
    told_off: AtomicBool,
    /// A build was loaded in this match, so none loads by itself any more. The mod knows that only
    /// from the start of the match clock on, and would replace a build ordered before it.
    loaded: AtomicBool,
    /// A match runs; the enemy team is only taken then (the hideout has a top bar too).
    in_match: AtomicBool,
    team: Mutex<ModTeam>,
    /// Teams that belong to no new match: the last one read outside a match (the hideout) and
    /// the last match's. Keys from `ModTeam::key`, before translation.
    stale: Mutex<Stale>,
}

#[derive(Default)]
struct Stale {
    outside: Option<String>,
    previous: Option<String>,
    /// Key of the current match's team, and the last key that was ignored (logged once).
    current: Option<String>,
    ignored: Option<String>,
    /// The match `current` and `previous` belong to.
    match_id: Option<u64>,
    /// The team of a match the player came back to (the game was restarted): never stale.
    resumed: Option<String>,
}

impl AutoLoad {
    /// Takes effect at once, whatever mod the running game has: one that does not ask by itself
    /// gets the signal instead, one that does is told to stop.
    pub fn set_auto(self: &Arc<Self>, enabled: bool) {
        self.auto.store(enabled, Ordering::Relaxed);
        if enabled {
            self.signal(true);
            return;
        }
        if self.order.lock().expect("lock").is_some() {
            return;
        }
        let signal = self.lent.lock().expect("lock").take_if(|l| l.text == SIGNAL);
        if signal.is_some() || self.status().phase == LoadPhase::Waiting {
            self.set_status(None, LoadPhase::Idle);
        }
        if let Some(lent) = signal {
            give_back(lent);
        }
        if self.asked().is_some_and(|a| a.by_itself) && self.lent.lock().expect("lock").is_none() {
            self.tell_off();
        }
    }

    /// A mod that asks by itself gets no build: the player turned that off, or has one already.
    fn keeps_quiet(&self) -> bool {
        (!self.auto() || self.loaded.load(Ordering::Relaxed)) && self.order.lock().expect("lock").is_none()
    }

    fn tell_off(self: &Arc<Self>) {
        self.told_off.store(true, Ordering::Relaxed);
        self.put(OFF.into(), String::new());
    }

    /// The mod's question while it still waits for the answer.
    fn asked(&self) -> Option<Asked> {
        self.asked.lock().expect("lock").filter(|a| a.at.elapsed() < WANT_TIMEOUT)
    }

    pub fn auto(&self) -> bool {
        self.auto.load(Ordering::Relaxed)
    }

    pub fn in_match(&self) -> bool {
        self.in_match.load(Ordering::Relaxed)
    }

    /// Keeps `build` ready for the automatic load and for the shop button. A newer build (the
    /// enemy team became known) replaces the older one; the match end clears it.
    pub fn offer(self: &Arc<Self>, id: String, code: String, enemies: usize) {
        let len = code.len();
        let old = self.pending.lock().expect("lock").replace(Build { id, code });
        let what = if old.is_none() { "ready" } else { "replaced" };
        crate::log_line(format_args!("[autoload] build {what} ({len} characters, against {enemies} enemies)"));
        self.signal(true);
    }

    /// Called with every change of the status.
    pub fn on_status(&self, notify: impl Fn(LoadStatus) + Send + Sync + 'static) {
        let _ = self.notify.set(Box::new(notify));
    }

    pub fn status(&self) -> LoadStatus {
        self.status.lock().expect("lock").clone()
    }

    fn set_status(&self, id: Option<String>, phase: LoadPhase) {
        let next = LoadStatus { id, phase };
        {
            let mut status = self.status.lock().expect("lock");
            if *status == next {
                return;
            }
            *status = next.clone();
        }
        if let Some(notify) = self.notify.get() {
            notify(next);
        }
    }

    /// The player's "Load in game": loads now, or as soon as the shop opens.
    pub fn order(self: &Arc<Self>, id: String, code: String) {
        crate::log_line(format_args!("[autoload] build ordered ({id}), shop {}", if self.shop_open.load(Ordering::Relaxed) { "open" } else { "closed" }));
        *self.order.lock().expect("lock") = Some(Build { id: id.clone(), code });
        self.set_status(Some(id), LoadPhase::Waiting);
        self.signal(false);
    }

    /// Gets the next build into the open shop: the ordered one, or with `live` also the live one.
    fn signal(self: &Arc<Self>, live: bool) {
        if let Some((text, id)) = self.next(live) {
            self.put(text, id);
        }
    }

    /// What belongs on the clipboard now, and for which build: the build when the mod already asks,
    /// else the signal that makes it ask. A load that already runs is left alone: its end signals again.
    fn next(&self, live: bool) -> Option<(String, String)> {
        let asked = self.asked();
        if self.lent.lock().expect("lock").is_some() || (asked.is_none() && !self.shop_open.load(Ordering::Relaxed)) {
            return None;
        }
        let ordered = self.order.lock().expect("lock").clone();
        let build = ordered.or_else(|| {
            let wanted = match asked {
                Some(a) => !a.by_itself || !self.keeps_quiet(),
                None => {
                    let asks_itself = !self.button_mod.load(Ordering::Relaxed) && !self.told_off.load(Ordering::Relaxed);
                    live && self.auto() && !asks_itself && !self.loaded.load(Ordering::Relaxed)
                }
            };
            self.pending.lock().expect("lock").clone().filter(|_| wanted)
        })?;
        Some((if asked.is_some() { build.code } else { SIGNAL.into() }, build.id))
    }

    /// The build being loaded is not the live one, so its end says nothing about that.
    pub fn loads_other(&self) -> bool {
        let live = self.pending.lock().expect("lock").as_ref().map(|b| b.id.clone());
        self.lent.lock().expect("lock").as_ref().is_some_and(|l| Some(&l.build) != live.as_ref())
    }

    /// The enemy team the mod reported for this match (empty before it did).
    pub fn team(&self) -> ModTeam {
        self.team.lock().expect("lock").clone()
    }

    /// Called on every game state change.
    pub fn set_in_match(&self, in_match: bool, match_id: Option<u64>) {
        let was_in_match = self.in_match.swap(in_match, Ordering::Relaxed);
        if !in_match || match_id.is_none() {
            return;
        }
        let mut stale = self.stale.lock().expect("lock");
        if stale.match_id != match_id {
            stale.match_id = match_id;
            stale.resumed = None;
        } else if !was_in_match && stale.current.is_none() && stale.previous.is_some() {
            // Back in the same match: its team is this match's team, not the last one's.
            stale.resumed = stale.previous.take();
            crate::log_line(format_args!("[autoload] back in the same match"));
        }
    }

    /// Called for every "[DeadlockStats] ..." line of console.log. Returns the enemy team when the
    /// line changed it.
    /// `game` is the game folder; its localization files turn hero names from a client in another
    /// language into the English names the API uses.
    pub fn on_mod_line(self: &Arc<Self>, line: &str, game: Option<&Path>) -> Option<ModTeam> {
        if line.contains("[DeadlockStats] enemies ") {
            let mut team = parse_team(line)?;
            // The hideout's and the practice range's target dummies are no enemy team.
            if !team.enemies.is_empty() && team.enemies.iter().all(|n| is_target_dummy(n)) {
                return None;
            }
            let key = team.key();
            {
                let mut stale = self.stale.lock().expect("lock");
                if !self.in_match.load(Ordering::Relaxed) {
                    stale.outside = Some(key);
                    return None;
                }
                let known_stale = stale.outside.as_ref() == Some(&key) || stale.previous.as_ref() == Some(&key);
                if known_stale && stale.resumed.as_ref() != Some(&key) {
                    if stale.ignored.as_ref() != Some(&key) {
                        crate::log_line(format_args!(
                            "[autoload] ignored the top bar of the hideout or the last match ({}/{})",
                            team.enemies.len(),
                            team.total
                        ));
                        stale.ignored = Some(key);
                    }
                    return None;
                }
                stale.current = Some(key);
            }
            team.enemies = self.names.to_english(game, team.enemies);
            let mut current = self.team.lock().expect("lock");
            if *current == team {
                return None;
            }
            *current = team.clone();
            crate::log_line(format_args!(
                "[autoload] enemy team from the game: {}/{}: {}",
                team.enemies.len(),
                team.total,
                team.enemies.join(", ")
            ));
            return Some(team);
        }
        if line.contains("[DeadlockStats] want build") {
            let by_itself = line.contains("(auto)");
            *self.asked.lock().expect("lock") = Some(Asked { at: Instant::now(), by_itself });
            if by_itself && self.keeps_quiet() {
                self.tell_off();
            } else {
                self.lend();
            }
        } else if line.contains("[DeadlockStats] ready ") {
            self.button_mod.store(line.contains(" button:"), Ordering::Relaxed);
        } else if line.contains("[DeadlockStats] done ") {
            *self.asked.lock().expect("lock") = None;
            let ok = line.contains("done ok");
            if ok && self.in_match() {
                self.loaded.store(true, Ordering::Relaxed);
            }
            self.close(if ok {
                LoadPhase::Loaded
            } else if line.contains("the shop was closed") {
                LoadPhase::Waiting
            } else {
                LoadPhase::Failed
            });
            self.signal(false);
        } else if line.contains("[DeadlockStats] shop opened") {
            self.shop_open.store(true, Ordering::Relaxed);
            self.signal(true);
        } else if line.contains("[DeadlockStats] shop closed") {
            self.shop_open.store(false, Ordering::Relaxed);
            // The order stays for the next time.
            let signal = self.lent.lock().expect("lock").take_if(|l| l.text == SIGNAL);
            if let Some(lent) = signal {
                self.set_status(Some(lent.build.clone()), LoadPhase::Waiting);
                give_back(lent);
            }
        }
        None
    }

    /// The match is over (or the game closed): no build is kept for it any more. Returns true
    /// when this cleared a reported enemy team.
    pub fn on_match_over(&self) -> bool {
        if self.pending.lock().expect("lock").take().is_some() {
            crate::log_line(format_args!("[autoload] match over, build dropped"));
        }
        *self.asked.lock().expect("lock") = None;
        *self.order.lock().expect("lock") = None;
        self.shop_open.store(false, Ordering::Relaxed);
        self.told_off.store(false, Ordering::Relaxed);
        self.loaded.store(false, Ordering::Relaxed);
        self.take_back();
        self.set_status(None, LoadPhase::Idle);
        {
            let mut stale = self.stale.lock().expect("lock");
            if let Some(current) = stale.current.take() {
                stale.previous = Some(current);
            }
            stale.ignored = None;
        }
        let mut team = self.team.lock().expect("lock");
        let had = *team != ModTeam::default();
        *team = ModTeam::default();
        had
    }

    /// Hands the mod the build it asked for: the ordered one, else the live one.
    fn lend(self: &Arc<Self>) {
        let ordered = self.order.lock().expect("lock").clone();
        let Some(build) = ordered.or_else(|| self.pending.lock().expect("lock").clone()) else {
            crate::log_line(format_args!("[autoload] the mod asked for a build, none is ready yet"));
            return;
        };
        self.put(build.code, build.id);
    }

    /// Puts `text` on the clipboard for the mod and remembers what the player had there.
    fn put(self: &Arc<Self>, text: String, build: String) {
        let mut lent = self.lent.lock().expect("lock");
        if lent.as_ref().is_some_and(|l| l.text == text) {
            return; // Still on the clipboard from an earlier request.
        }
        let original = match lent.take() {
            Some(old) => old.original,
            None => match clipboard::save() {
                Ok(saved) => saved,
                Err(error) => {
                    drop(lent);
                    crate::log_line(format_args!("[autoload] saving the clipboard: {error}; the build is not loaded"));
                    self.end(&build, LoadPhase::Failed);
                    return;
                }
            },
        };
        if let Err(error) = clipboard::write(&text) {
            drop(lent);
            crate::log_line(format_args!("[autoload] copying the build: {error}"));
            let _ = clipboard::put_back(&original);
            self.end(&build, LoadPhase::Failed);
            return;
        }
        let nr = self.next_lend.fetch_add(1, Ordering::Relaxed);
        let what = match text.as_str() {
            SIGNAL => "signal",
            OFF => "\"automatic loading is off\"",
            _ => "build",
        };
        crate::log_line(format_args!("[autoload] {what} on the clipboard for the mod"));
        *lent = Some(Lent { nr, text, build: build.clone(), original });
        drop(lent);
        if !build.is_empty() {
            self.set_status(Some(build), LoadPhase::Loading);
        }

        // Takes the clipboard back if the mod never reports.
        let this = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(LEND_TIMEOUT).await;
            let expired = this.lent.lock().expect("lock").take_if(|l| l.nr == nr);
            if let Some(lent) = expired {
                crate::log_line(format_args!("[autoload] no answer from the mod"));
                this.end(&lent.build, LoadPhase::Failed);
                give_back(lent);
            }
        });
    }

    /// The mod reported back: the clipboard goes back to the player.
    fn close(&self, phase: LoadPhase) {
        let lent = self.lent.lock().expect("lock").take();
        if let Some(lent) = lent {
            // Only the signal was there: the report is about an earlier load, the order still waits.
            if lent.text != SIGNAL {
                self.end(&lent.build, phase);
            }
            give_back(lent);
        }
    }

    /// The load of build `id` ended in `phase`. `Waiting` keeps its order for the next open shop, and
    /// one made in the meantime stays in any case.
    fn end(&self, id: &str, phase: LoadPhase) {
        if id.is_empty() {
            return;
        }
        let next = {
            let mut order = self.order.lock().expect("lock");
            if phase != LoadPhase::Waiting {
                order.take_if(|b| b.id == id);
            }
            order.as_ref().map(|b| b.id.clone())
        };
        match next {
            Some(next) => self.set_status(Some(next), LoadPhase::Waiting),
            // The mod's own load: it tries again by itself.
            None if phase == LoadPhase::Waiting => self.set_status(None, LoadPhase::Idle),
            None => self.set_status(Some(id.to_string()), phase),
        }
    }

    /// Gives the player's clipboard back now, also when the app ends.
    pub fn take_back(&self) {
        let lent = self.lent.lock().expect("lock").take();
        if let Some(lent) = lent {
            give_back(lent);
        }
    }
}

/// Puts the player's clipboard back, unless they copied something new in the meantime.
fn give_back(lent: Lent) {
    match clipboard::read() {
        Ok(Content::Text(text)) if text == lent.text => {
            match clipboard::put_back(&lent.original) {
                Ok(()) => crate::log_line(format_args!("[autoload] clipboard given back")),
                Err(error) => crate::log_line(format_args!("[autoload] putting the clipboard back: {error}")),
            }
        }
        Ok(_) => {}
        Err(error) => crate::log_line(format_args!("[autoload] reading the clipboard: {error}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_the_enemy_team() {
        let team = parse_team("12/16 18:59:41 [PanoramaScript] [DeadlockStats] enemies 2/6: Abrams, Mo & Krill").unwrap();
        assert_eq!(team, ModTeam { enemies: vec!["Abrams".into(), "Mo & Krill".into()], total: 6 });
        let none = parse_team("[DeadlockStats] enemies 0/6: ").unwrap();
        assert_eq!(none, ModTeam { enemies: vec![], total: 6 });
        assert!(parse_team("[DeadlockStats] want build (auto)").is_none());
    }

    #[test]
    fn takes_the_team_only_in_a_match() {
        let load = Arc::new(AutoLoad::default());
        assert!(load.on_mod_line("[DeadlockStats] enemies 1/1: Abrams", None).is_none());
        load.set_in_match(true, Some(1));
        assert!(load.on_mod_line("[DeadlockStats] enemies 2/6: Haze, Abrams", None).is_some());
        assert!(load.on_mod_line("[DeadlockStats] enemies 2/6: Haze, Abrams", None).is_none());
        assert!(load.on_match_over());
        assert_eq!(load.team(), ModTeam::default());
    }

    #[test]
    fn ignores_the_hideout_and_the_last_match() {
        let load = Arc::new(AutoLoad::default());
        // The hideout's bot, then a match against six heroes.
        assert!(load.on_mod_line("[DeadlockStats] enemies 1/1: Abrams", None).is_none());
        load.set_in_match(true, Some(1));
        assert!(load.on_mod_line("[DeadlockStats] enemies 1/1: ABRAMS", None).is_none());
        let six = "[DeadlockStats] enemies 6/6: Graves, Bebop, Grey Talon, Mirage, Rat King, Seven";
        assert_eq!(load.on_mod_line(six, None).unwrap().enemies.len(), 6);
        load.set_in_match(false, None);
        load.on_match_over();
        // The next match starts while the top bar still shows the last one.
        load.set_in_match(true, Some(2));
        assert!(load.on_mod_line(&six.to_uppercase().replace("[DEADLOCKSTATS] ENEMIES", "[DeadlockStats] enemies"), None).is_none());
        let next = load.on_mod_line("[DeadlockStats] enemies 6/6: Dynamo, Haze, Calico, Vindicta, Yamato, Graves", None);
        assert_eq!(next.unwrap().enemies[0], "Dynamo");
    }

    #[test]
    fn takes_the_same_team_again_after_a_reconnect() {
        let load = Arc::new(AutoLoad::default());
        let six = "[DeadlockStats] enemies 6/6: Graves, Bebop, Grey Talon, Mirage, Rat King, Seven";
        load.set_in_match(true, Some(1));
        assert!(load.on_mod_line(six, None).is_some());
        // The game closes and starts again; its top bar is read before the app knows the match runs.
        load.set_in_match(false, None);
        assert!(load.on_match_over());
        assert!(load.on_mod_line(six, None).is_none());
        load.set_in_match(true, Some(1));
        assert_eq!(load.on_mod_line(six, None).unwrap().enemies.len(), 6);
        // The match after that must not take it over.
        load.set_in_match(false, None);
        load.on_match_over();
        load.set_in_match(true, Some(2));
        assert!(load.on_mod_line(six, None).is_none());
    }

    fn build(id: &str) -> (String, String) {
        (id.to_string(), format!("code of {id}"))
    }

    fn lent(load: &AutoLoad, text: &str, id: &str) {
        *load.lent.lock().unwrap() = Some(Lent { nr: 0, text: text.into(), build: id.into(), original: clipboard::Saved::default() });
    }

    #[test]
    fn an_order_waits_for_the_shop_and_ends_with_the_mods_report() {
        let load = Arc::new(AutoLoad::default());
        load.set_in_match(true, Some(1));
        let (id, code) = build("a");
        load.order(id, code);
        assert_eq!(load.status(), LoadStatus { id: Some("a".into()), phase: LoadPhase::Waiting });
        lent(&load, "code of a", "a");
        load.on_mod_line("[DeadlockStats] done failed: the shop was closed | selected '' editing=false", None);
        assert_eq!(load.status(), LoadStatus { id: Some("a".into()), phase: LoadPhase::Waiting });
        lent(&load, "code of a", "a");
        load.on_mod_line("[DeadlockStats] done ok: Deadlock Stats build updated", None);
        assert_eq!(load.status(), LoadStatus { id: Some("a".into()), phase: LoadPhase::Loaded });
        assert!(load.order.lock().unwrap().is_none());
        load.on_match_over();
        assert_eq!(load.status(), LoadStatus::default());
    }

    #[test]
    fn an_order_made_during_a_load_stays() {
        let load = Arc::new(AutoLoad::default());
        load.set_in_match(true, Some(1));
        lent(&load, "code of live", "live");
        let (id, code) = build("b");
        load.order(id, code);
        load.on_mod_line("[DeadlockStats] done ok: Deadlock Stats build updated", None);
        assert_eq!(load.status(), LoadStatus { id: Some("b".into()), phase: LoadPhase::Waiting });
        assert!(load.order.lock().unwrap().is_some());
    }

    #[test]
    fn a_closed_shop_takes_only_the_signal_back() {
        let load = Arc::new(AutoLoad::default());
        load.set_in_match(true, Some(1));
        lent(&load, SIGNAL, "a");
        load.on_mod_line("[DeadlockStats] shop closed", None);
        assert_eq!(load.status().phase, LoadPhase::Waiting);
        lent(&load, "code of a", "a");
        load.on_mod_line("[DeadlockStats] shop closed", None);
        assert!(load.lent.lock().unwrap().is_some());
    }

    /// A match with the live build ready, the shop still closed.
    fn with_live_build(auto: bool, ready: &str) -> Arc<AutoLoad> {
        let load = Arc::new(AutoLoad::default());
        load.set_auto(auto);
        load.on_mod_line(ready, None);
        load.set_in_match(true, Some(1));
        let (id, code) = build("live");
        load.offer(id, code, 6);
        load
    }

    const READY_AUTO: &str = "[DeadlockStats] ready v34 auto: selected ''";
    const READY_BUTTON: &str = "[DeadlockStats] ready v34 button: selected ''";

    #[test]
    fn automatic_loading_turned_on_reaches_a_mod_that_never_asks() {
        let load = with_live_build(false, READY_BUTTON);
        load.shop_open.store(true, Ordering::Relaxed);
        assert_eq!(load.next(true), None);
        load.auto.store(true, Ordering::Relaxed);
        assert_eq!(load.next(true), Some((SIGNAL.into(), "live".into())));
        // A load that failed is not repeated at once, and one is enough.
        assert_eq!(load.next(false), None);
        load.on_mod_line("[DeadlockStats] done ok: Deadlock Stats build updated", None);
        assert_eq!(load.next(true), None);
    }

    #[test]
    fn a_mod_that_asks_by_itself_gets_no_signal_until_it_was_told_to_stop() {
        let load = with_live_build(true, READY_AUTO);
        load.shop_open.store(true, Ordering::Relaxed);
        assert_eq!(load.next(true), None);
        load.told_off.store(true, Ordering::Relaxed);
        assert_eq!(load.next(true), Some((SIGNAL.into(), "live".into())));
    }

    #[test]
    fn a_mod_that_already_asks_gets_the_build_and_not_the_signal() {
        let load = with_live_build(false, READY_AUTO);
        *load.asked.lock().unwrap() = Some(Asked { at: Instant::now(), by_itself: true });
        assert_eq!(load.next(true), None);
        *load.order.lock().unwrap() = Some(Build { id: "a".into(), code: "code of a".into() });
        assert_eq!(load.next(false), Some(("code of a".into(), "a".into())));
    }

    #[test]
    fn a_build_ordered_before_the_clock_starts_is_not_replaced() {
        let load = with_live_build(true, READY_AUTO);
        assert!(!load.keeps_quiet());
        load.on_mod_line("[DeadlockStats] done ok: Deadlock Stats build updated", None);
        assert!(load.keeps_quiet());
        // A build loaded in the hideout says nothing about the next match.
        load.on_match_over();
        load.set_in_match(false, None);
        load.on_mod_line("[DeadlockStats] done ok: Deadlock Stats build updated", None);
        assert!(!load.keeps_quiet());
    }

    #[test]
    fn turning_it_off_forgets_a_live_build_that_waits_but_no_order() {
        let load = with_live_build(true, READY_BUTTON);
        load.set_status(Some("live".into()), LoadPhase::Waiting);
        load.set_auto(false);
        assert_eq!(load.status(), LoadStatus::default());
        let (id, code) = build("a");
        load.order(id, code);
        load.set_auto(false);
        assert_eq!(load.status(), LoadStatus { id: Some("a".into()), phase: LoadPhase::Waiting });
    }

    #[test]
    fn the_mod_looks_for_the_same_signal() {
        let script = include_str!("../buildmod/load_build.js");
        assert!(script.contains(&format!("var APP_SIGNAL = \"{SIGNAL}\";")));
        assert!(script.contains(&format!("var APP_OFF = \"{OFF}\";")));
    }

    #[test]
    fn ignores_target_dummies() {
        let load = Arc::new(AutoLoad::default());
        load.set_in_match(true, Some(1));
        assert!(load.on_mod_line("[DeadlockStats] enemies 3/3: TargetDummy, TargetDummy, Target Dummy", None).is_none());
        let team = load.on_mod_line("[DeadlockStats] enemies 5/6: Drifter, Mo & Krill, Graves, Silver, Seven", None);
        assert_eq!(team.unwrap().enemies.len(), 5);
    }
}
