// Deadlock Stats build loader: a Panorama script for Deadlock's shop (citadel_shop_mods_build).
// Deadlock Stats packs it into a mod and installs it from its settings page (src-tauri/src/buildmod.rs).
//
// Panorama cannot reach the network, and the game takes a build only from the clipboard, so
// the two talk like this: the script logs "[DeadlockStats] want build (auto|button|app)" to console.log, which
// Deadlock Stats reads; Deadlock Stats puts the build on the clipboard; the script sees it there (through
// a hidden TextEntry), presses the game's own buttons (it fires the same events they fire):
// edit or create a build, Paste, Save, and logs "[DeadlockStats] done ok" or "done failed".
// Deadlock Stats then puts the player's own clipboard back, a few seconds after it took it.
// - One Deadlock Stats build per hero, like a rune page: the build whose name ends in "(Deadlock Stats)"
//   is overwritten. The game keeps the name when a build is overwritten, so one with an old name
//   (see isOutdated) is renamed in the editor. The shop cannot delete a build: that event only
//   works in the game's build browser (seen in the match of 2026-12-24).
// - Automatic: once per match, as soon as the shop is open (checked every AUTO_TICK_S). It asks
//   for the build and opens the build list at the same time. A try that gets no build is
//   repeated after RETRY_S seconds. Not with the shop closed: creating a build opens the editor
//   on screen then, and the closed shop may still show the previous hero's builds (tested in v4/v5).
// - The button is only there while automatic loading is off. It does the same; when Deadlock Stats does not answer, it uses a build code that is
//   already on the clipboard (copied by hand).
// - From the app: "Load in game" in Deadlock Stats works with automatic loading on or off. The script logs
//   "[DeadlockStats] shop opened" and "shop closed"; with the shop open Deadlock Stats puts
//   APP_SIGNAL on the clipboard, and the script then asks for the build as above (see watchApp).
// - The enemy team: the script reads the hero names of the enemy team from the top bar and logs
//   "[DeadlockStats] enemies 6/6: Abrams, Haze, ..." (hero names only, never player names), so
//   Deadlock Stats can add counter items before the first purchase. A shop that opens before the
//   build is ready waits up to AUTO_WAIT_S and says so next to the button.
// - Automatic loading turned off while the game runs: Deadlock Stats answers "want build (auto)" with
//   APP_OFF, and the script stops asking for this match.
// - The player's own souls from the top bar, logged as "[DeadlockStats] souls <clock> <text>" for
//   the overlay's comparison with the player's rank (see watchSouls).
// - Everyone's souls, level and K/D/A from the top bar, logged every five seconds as
//   "[DeadlockStats] board ..." (see watchBoard). Kills between two looks at the scoreboard come
//   from the kill feed, each logged as "[DeadlockStats] kill ..." with hero ids only (see watchFeed).
// - How the match ended, from the end screen's panel, logged as "[DeadlockStats] result won" or
//   "lost" (see watchResult).
// - Both teams' players: account ids and heroes from the HUD, logged as
//   "[DeadlockStats] players ..." (see watchPlayers), so the player list needs no broadcast.
// - Every step is logged to console.log as "[DeadlockStats] ...".
(function () {
"use strict";

var TAG = "[DeadlockStats]";
var VERSION = "34";
var AUTO = true;                      // buildmod.rs packs false here when automatic loading is off
var RETRY_S = [2];                    // pause after the 1st, 2nd, ... failed automatic try; the last repeats
var AUTO_TICK_S = 0.1;
var WANT_WAIT_S = 5;                  // how long Deadlock Stats gets to put the build on the clipboard (button)
var AUTO_WAIT_S = 30;                 // ... with the shop open, while Deadlock Stats still works out the counters
var TEAM_LOG_S = 30;                  // the enemy list is logged when it changes, and again this often
var BUSY_MS = 45000;
var APP_SIGNAL = "deadlock-stats:load-build";   // autoload.rs writes the same text
var APP_OFF = "deadlock-stats:auto-off";        // and this one, when the player turned automatic loading off
var start = $.GetContextPanel();

function msg(s) { $.Msg(TAG + " " + s); }

function root() {
    var p = start;
    while (p.GetParent()) p = p.GetParent();
    return p;
}

// The HUD has 40,000 to 50,000 panels, and a search from the root visits them: 12 to 21 ms, one
// or two dropped frames. Panels are therefore kept once found. While something is still missing
// they are looked up again every FIND_AGAIN_MS, in case the game built a second one, and at most
// once per second (every five in the running match) while there is none. Once everything is known, only a new match looks again.
var FIND_AGAIN_MS = 30000;
var found = {};

function hudPanel(id) {
    var f = found[id];
    var now = Date.now();
    if (f && f.panel && f.panel.IsValid() && (settled() || now - f.at < FIND_AGAIN_MS)) return f.panel;
    if (f && !f.panel && now - f.at < (lastClock > 0 ? 5000 : 1000)) return null;
    var panel = root().FindChildTraverse(id) || null;
    found[id] = { panel: panel, at: now };
    return panel;
}

// The shop's build panel. The game rebuilds the shop while a build is edited, so while a load
// runs the panels are looked up every time; otherwise the found ones are kept for a few seconds,
// and only which of them is on screen is checked each time.
var SHOPS_KEPT_MS = 5000;
var shopsKept = [];
var shopsAt = 0;

function shopPanels() {
    var fresh = !busy() && shopsKept.length && Date.now() - shopsAt < SHOPS_KEPT_MS;
    if (fresh && shopsKept.every(function (p) { return p.IsValid(); })) return shopsKept;
    shopsKept = [];
    try { shopsKept = root().FindChildrenWithClassTraverse("shopModsBuild"); } catch (e) { msg("shop lookup failed: " + e); }
    shopsAt = Date.now();
    return shopsKept;
}

function shop() {
    var list = shopPanels();
    var fallback = null;
    for (var i = 0; i < list.length; i++) {
        var p = list[i];
        if (!p.IsValid()) continue;
        if (p.visible && p.FindChildTraverse("ControlButtons")) return p;
        if (!fallback) fallback = p;
    }
    return fallback || (start.IsValid() ? start : null);
}

function child(id) {
    var s = shop();
    return s ? s.FindChildTraverse(id) : null;
}

function fire(name, source) {
    try {
        $.DispatchEvent(name, source || shop() || start);
        msg("dispatched " + name);
    } catch (e) {
        msg("dispatch " + name + " failed: " + e);
    }
}

function editing() {
    var p = child("PasteFromClipboardButton");
    return !!(p && p.visible);
}

function labelText(panel, cls) {
    if (!panel) return "";
    try {
        var labels = panel.FindChildrenWithClassTraverse(cls);
        for (var i = 0; i < labels.length; i++) {
            if (labels[i].text) return String(labels[i].text);
        }
    } catch (e) { msg("label lookup failed: " + e); }
    return "";
}

function selectedName() { return labelText(child("SelectedBuildOuter"), "SelectedBuildName"); }

// Builds made before the rename end in "(Statlock)"; they still count as ours.
function isOwnBuild(name) { return /\((Deadlock Stats|Statlock)\)\s*$/.test(name || ""); }

// Up to v23 the name said whom the build was against ("Venator vs any team (Statlock)"), and
// kept saying so after it was overwritten with a build against another team.
function isOutdated(name) { return /( vs (this|any) team \(Deadlock Stats\)|\(Statlock\))\s*$/.test(name || ""); }

// "Venator vs any team (Statlock)" -> "Venator (Deadlock Stats)", as gameBuildName in buildCode.ts names it.
function currentName(name) { return name.replace(/( vs (this|any) team)?\s*\([^()]*\)\s*$/, "") + " (Deadlock Stats)"; }

// The game's own build for the hero ("Default Venator Build"), which the list never shows.
function isDefault(name) { return /^Default\b.*\bBuild$/.test(name || ""); }

function shared(key, value) {
    var r = root();
    if (value === undefined) return r.GetAttributeString("deadlock_stats_" + key, "");
    r.SetAttributeString("deadlock_stats_" + key, String(value));
    return value;
}

function waitFor(test, seconds, next) {
    var left = Math.round(seconds * 10);
    (function poll() {
        if (test()) { next(true); return; }
        if (left-- <= 0) { next(false); return; }
        $.Schedule(0.1, poll);
    })();
}

// ---------------------------------------------------------------- match clock

// Seconds on the match clock (TopBar GameTime, "m:ss" or "-m:ss"), null outside a match. The
// label is looked up again when it has not moved for FIND_AGAIN_MS: a pause, or an old top bar.
var clockLabel = null;
var clockAt = 0;                      // when the label was found or last changed
var clockText = "";

function gameSeconds() {
    try {
        if (!clockLabel || !clockLabel.IsValid() || Date.now() - clockAt > FIND_AGAIN_MS) {
            if (clockLabel) delete found.TopBar;
            var bar = hudPanel("TopBar");
            clockLabel = bar && bar.FindChildTraverse("GameTime");
            clockAt = Date.now();
        }
        var text = clockLabel ? String(clockLabel.text || "") : "";
        if (text !== clockText) {
            clockText = text;
            clockAt = Date.now();
        }
        var m = /^\s*(-?)(\d+):(\d{2})\s*$/.exec(text);
        if (!m) return null;
        var s = parseInt(m[2], 10) * 60 + parseInt(m[3], 10);
        return m[1] === "-" ? -s : s;
    } catch (e) { return null; }
}

// When the current match started, in wall-clock ms. Stays the same for the whole match.
function matchStart() {
    var t = gameSeconds();
    return t === null ? 0 : Date.now() - t * 1000;
}

function sameMatch(a, b) { return a > 0 && b > 0 && Math.abs(a - b) < 5 * 60 * 1000; }

// The clock runs backwards only when a new match starts, also when the player leaves the
// hideout (which has a clock and a shop too) for a match. Then the match state is reset and a
// load that waits for Deadlock Stats stops (see requestBuild).
var lastClock = null;

function watchClock() {
    var t = gameSeconds();
    if (t === null) return;
    if (lastClock !== null && t < lastClock - 3) {
        shared("epoch", (Number(shared("epoch")) || 0) + 1);
        shared("loaded_match", 0);
        lastTeam = "";
        lastPlayers = "";
        teamDone = false;
        playersDone = false;
        playersNoted = false;
        found = {};
        soulsEntry = null;
        boardEntries = [];
        feedSeen = {};
        sinceTab = {};
        feedNames = null;
        readingSince = Date.now();
        shared("auto_match", 0);
        shared("auto_fails", 0);
        shared("auto_try", 0);
        msg("clock went back from " + lastClock + " to " + t + ": new match");
    }
    lastClock = t;
}

// ---------------------------------------------------------------- one load at a time

// A load counts as running for BUSY_MS at most, so a reloaded layout never blocks forever.
function busy() { return Date.now() - (Number(shared("busy")) || 0) < BUSY_MS; }

function finish(ok, reason) {
    shared("busy", "0");
    if (ok) shared("loaded_match", matchStart());
    status(ok ? "Deadlock Stats build loaded" : reason === TURNED_OFF ? "" : "Deadlock Stats: " + reason);
    msg("done " + (ok ? "ok" : "failed") + ": " + reason + " | selected '" + selectedName() + "' editing=" + editing());
}

// ---------------------------------------------------------------- the clipboard

var clipBox = null;
var CLIP_MAX = 60000;                 // a build code has about 22,000 at most

// The clipboard's text, read by pasting it into a hidden TextEntry ("" when it holds no text).
function clipboardText() {
    try {
        if (!clipBox || !clipBox.IsValid()) {
            clipBox = $.CreatePanel("Panel", start, "DeadlockStatsClipboard");
            clipBox.style.width = "4px";
            clipBox.style.height = "4px";
            clipBox.style.opacity = "0.01";
            clipBox.hittest = false;
        }
        var entry = $.CreatePanel("TextEntry", clipBox, "");
        if (entry.SetMaxChars) entry.SetMaxChars(CLIP_MAX);
        entry.text = "";
        $.DispatchEvent("TextEntryInsertFromClipboard", entry);
        var text = String(entry.text || "");
        entry.DeleteAsync(0);
        return text;
    } catch (e) {
        msg("clipboard read failed: " + e);
        return "";
    }
}

// A build code as the game's Paste button takes it: base64, a few hundred characters.
function isBuildCode(text) { return /^[A-Za-z0-9+\/]{40,}={0,2}$/.test(String(text).trim()); }

// Asks Deadlock Stats for the build and waits until it is on the clipboard. next(true, source) when
// a build code is there, next(false, reason) when none came.
// While it waits the load stays busy, and the shop button only asks Deadlock Stats again.
var waiting = false;
var TURNED_OFF = "automatic loading is off";

function requestBuild(why, seconds, next, stillWanted) {
    var before = clipboardText();
    var waited = 0;
    var epoch = shared("epoch");
    waiting = true;
    msg("want build (" + why + ")");
    (function poll() {
        if (shared("epoch") !== epoch) { waiting = false; next(false, "a new match started"); return; }
        if (stillWanted && !stillWanted()) { waiting = false; next(false, "the shop was closed"); return; }
        shared("busy", Date.now());
        var now = clipboardText();
        if (now.trim() === APP_OFF) {
            waiting = false;
            shared("auto_off", matchStart());
            next(false, TURNED_OFF);
            return;
        }
        if (now !== before && isBuildCode(now)) { waiting = false; next(true, "Deadlock Stats"); return; }
        if (waited >= seconds * 1000) {
            waiting = false;
            if (isBuildCode(now)) { next(true, "the clipboard"); return; }
            next(false);
            return;
        }
        waited += 100;
        $.Schedule(0.1, poll);
    })();
}

// ---------------------------------------------------------------- the build list

// The player's builds for this hero, from the list behind the build name.
function entries() {
    var list = child("FavoriteBuildList");
    if (!list) return [];
    var out = [];
    try {
        var rows = list.FindChildrenWithClassTraverse("FavoriteBuildEntryContainer");
        for (var i = 0; i < rows.length; i++) {
            out.push({ panel: rows[i], name: labelText(rows[i], "FavoriteBuildEntryLabel") });
        }
    } catch (e) { msg("list lookup failed: " + e); }
    return out;
}

function names(list) { return list.map(function (e) { return "'" + e.name + "'"; }).join(", "); }

function listOpen() {
    var list = child("FavoriteBuildList");
    return !!(list && list.visible && entries().length > 0);
}

// Opens the list and waits until it shows builds. A list that is shown but stays empty for
// 0.3 s means the hero has no builds of the player's own (only the game's default).
function openList(next) {
    if (listOpen()) { next(entries(), false); return; }
    fire("CitadelHudHeroBuildsToggleFavoriteSelector", child("SelectedBuildOuter"));
    var shownEmpty = 0;
    waitFor(function () {
        if (listOpen()) return true;
        var list = child("FavoriteBuildList");
        shownEmpty = list && list.visible ? shownEmpty + 1 : 0;
        return shownEmpty >= 3;
    }, 1.0, function () { next(entries(), true); });
}

function closeList(opened) {
    if (opened && listOpen()) fire("CitadelHudHeroBuildsToggleFavoriteSelector", child("SelectedBuildOuter"));
}

// Picks a build from the list the way a click does.
function pick(entry, next) {
    var target = entry.panel;
    for (var i = 0; i < 3 && target; i++) {
        try { $.DispatchEvent("Activated", target, "mouse"); } catch (e) { msg("activate failed: " + e); }
        if (selectedName() === entry.name) break;
        target = target.GetParent();
    }
    waitFor(function () { return selectedName() === entry.name; }, 1.5, next);
}

// Selects the Deadlock Stats build of this hero, one with a current name first. next(true) when one
// is selected, next(false) when there is none yet, next(null) when it could not be selected.
function selectOwn(next, again) {
    openList(function (list, opened) {
        // The first time the shop opens the game may still be filling the list. With the
        // game's default build selected an empty list is normal, so it is not tried again.
        if (list.length === 0 && selectedName() && !isDefault(selectedName()) && !again) {
            msg("build list empty while '" + selectedName() + "' is selected, trying again");
            closeList(opened);
            $.Schedule(0.5, function () { selectOwn(next, true); });
            return;
        }
        var own = list.filter(function (e) { return isOwnBuild(e.name); });
        var current = own.filter(function (e) { return !isOutdated(e.name); })[0];
        msg("builds: " + list.length + " [" + names(list) + "], Deadlock Stats: " + own.length);
        if (isOwnBuild(selectedName()) && !current) { closeList(opened); next(true); return; }
        if (own.length === 0) { closeList(opened); next(false); return; }
        pick(current || own[0], function (ok) {
            closeList(opened);
            next(ok ? true : null);
        });
    });
}

// ---------------------------------------------------------------- edit, paste, save

function discard(reason) {
    fire("CitadelHudHeroBuildsDiscardEdits", child("PasteFromClipboardButton"));
    $.Schedule(0.2, function () {
        if (editing()) fire("CitadelHudHeroBuildsDiscardEditsConfirmed", child("PasteFromClipboardButton"));
        waitFor(function () { return !editing(); }, 2, function (closed) {
            finish(false, reason + (closed ? ", editor closed" : ", editor STILL OPEN"));
        });
    });
}

function save(reason, next) {
    fire("CitadelHudHeroBuildsSaveEdits", child("PasteFromClipboardButton"));
    waitFor(function () { return !editing(); }, 2, function (closed) {
        if (closed) { next(); return; }
        discard(reason + ", but save did not close the editor");
    });
}

// Types the current name into the editor's name field.
function rename(name, next) {
    var entry = root().FindChildTraverse("BuildNameTextEntry");
    if (!entry) { msg("no name field in the editor"); next(); return; }
    var wanted = currentName(name);
    msg("renaming '" + entry.text + "' to '" + wanted + "'");
    entry.text = wanted;
    function shown() { return selectedName() === wanted; }
    waitFor(shown, 0.3, function (ok) {
        if (ok) { next(); return; }
        fire("TextEntryChanged", entry);
        waitFor(shown, 0.3, next);
    });
}

function pasteAndSave(existing) {
    fire("CitadelHudHeroBuildsPasteBuildFromClipboard", child("PasteFromClipboardButton"));
    waitFor(function () { return isOwnBuild(selectedName()); }, 1.0, function () {
        var name = selectedName();
        msg("after paste: '" + name + "' editing=" + editing());
        if (!isOwnBuild(name)) { discard("clipboard held no Deadlock Stats build"); return; }
        if (!existing || !isOutdated(name)) {
            var reason = existing ? "Deadlock Stats build updated" : "Deadlock Stats build created";
            save(reason, function () { finish(true, reason); });
            return;
        }
        rename(name, function () {
            save("Deadlock Stats build renamed", function () {
                waitFor(function () { return !isOutdated(selectedName()); }, 1.5, function (ok) {
                    if (ok) { finish(true, "Deadlock Stats build renamed"); return; }
                    // The build on the clipboard brings its own name into a new build.
                    msg("the old name stayed, creating a new build");
                    edit(false);
                });
            });
        });
    });
}

function edit(existing) {
    fire(existing ? "CitadelHudHeroBuildsEditSelectedBuild" : "CitadelHudHeroBuildsCreateNewBuild",
        child(existing ? "EditHeroBuildButton" : "ControlButtons"));
    waitFor(editing, 3, function (ok) {
        if (!ok) { finish(false, "the editor did not open"); return; }
        pasteAndSave(existing);
    });
}

function load(why, seconds) {
    if (busy()) {
        if (waiting && why === "button") { msg("want build (button)"); return; }
        msg("busy, skipped (" + why + ")");
        return;
    }
    shared("busy", Date.now());
    msg("load (" + why + "): selected '" + selectedName() + "' editing=" + editing());
    status("Deadlock Stats: waiting for the build ...");
    // A load nobody clicked for in the shop only runs while the shop is open: closed, the editor would open mid-game.
    var shopStays = why !== "button" ? function () { return shopOpen() !== false; } : null;

    // The build request and the build list run at the same time; edit once both are done. An automatic
    // load touches the list only after the answer, which may be that automatic loading is off.
    var got = null;
    var own;                          // see selectOwn: true, false or null
    var left = 2;
    function both() {
        if (--left > 0) return;
        if (!got.ok) { finish(false, got.source || "no build from Deadlock Stats (is it running?)"); return; }
        if (shopStays && !shopStays()) { finish(false, "the shop was closed"); return; }
        msg("build from " + got.source);
        if (editing()) { pasteAndSave(isOwnBuild(selectedName())); return; }
        if (own === null) { finish(false, "the Deadlock Stats build could not be selected"); return; }
        edit(own);
    }
    function select() {
        if (editing() || (isOwnBuild(selectedName()) && !isOutdated(selectedName()))) {
            // Already on the Deadlock Stats build: no need for the list.
            own = isOwnBuild(selectedName());
            both();
        } else {
            selectOwn(function (state) { own = state; both(); });
        }
    }
    requestBuild(why, seconds, function (ok, source) {
        got = { ok: ok, source: source };
        if (why === "auto") {
            if (ok) select();
            else left = 1;
        }
        both();
    }, shopStays);
    if (why !== "auto") select();
}

// ---------------------------------------------------------------- button and automatic load

function addButton() {
    var bar = start.FindChildTraverse("ControlButtons");
    if (!bar) { msg("ControlButtons not found, no button"); return; }
    var old = bar.FindChildTraverse("DeadlockStatsLoadBuild");
    if (old) old.DeleteAsync(0);
    var btn = $.CreatePanel("Button", bar, "DeadlockStatsLoadBuild");
    btn.style.backgroundColor = "#e8cf9a";
    btn.style.borderRadius = "4px";
    btn.style.marginRight = "6px";
    btn.style.verticalAlign = "center";
    var lbl = $.CreatePanel("Label", btn, "");
    lbl.text = "Load Deadlock Stats build";
    lbl.style.color = "#1b150c";
    lbl.style.fontSize = "15px";
    lbl.style.fontWeight = "bold";
    lbl.style.margin = "7px 12px";
    btn.SetPanelEvent("onactivate", function () { load("button", WANT_WAIT_S); });
    btn.SetPanelEvent("onmouseover", function () { btn.style.backgroundColor = "#f3dfb3"; });
    btn.SetPanelEvent("onmouseout", function () { btn.style.backgroundColor = "#e8cf9a"; });
    var anchor = bar.FindChildTraverse("PasteFromClipboardButton");
    if (anchor) bar.MoveChildBefore(btn, anchor);
}

// A short line next to the button: what the last load did, or that it still waits.
function status(text) {
    var bar = child("ControlButtons");
    if (!bar) return;
    var lbl = bar.FindChildTraverse("DeadlockStatsStatus");
    if (!lbl) {
        lbl = $.CreatePanel("Label", bar, "DeadlockStatsStatus");
        lbl.style.color = "#e8cf9a";
        lbl.style.fontSize = "14px";
        lbl.style.verticalAlign = "center";
        lbl.style.marginRight = "8px";
        var anchor = bar.FindChildTraverse("PasteFromClipboardButton");
        if (anchor) bar.MoveChildBefore(lbl, anchor);
    }
    lbl.text = text;
}

// ---------------------------------------------------------------- "Load in game" in the app

// This shop on screen, by its own panel: shop() searches the whole HUD every few seconds.
function onScreen() {
    var open = false;
    for (var p = start; p; p = p.GetParent()) {
        if (!p.visible) return false;
        if (p.BHasClass("gShopOpen")) open = true;
    }
    return open;
}

// Looks for the app's signal once per second while the shop is open. Anything else on the
// clipboard is neither used nor logged. A read that costs a frame (a slow clipboard) makes the next ones rarer.
var APP_EVERY_MS = 1000;
var APP_SLOW_MS = 10000;
var appShop = false;
var appNext = 0;

function watchApp(now) {
    var open = onScreen();
    if (open !== appShop) {
        appShop = open;
        appNext = 0;
        msg(open ? "shop opened" : "shop closed");
    }
    if (!open || now < appNext || busy()) return;
    var signal = clipboardText().trim() === APP_SIGNAL;
    appNext = now + (Date.now() - now > 4 ? APP_SLOW_MS : APP_EVERY_MS);
    if (signal && !editing()) load("app", WANT_WAIT_S);
}

// ---------------------------------------------------------------- the enemy team

var lastTeam = "";
var lastTeamAt = 0;
var teamDone = false;                 // every enemy hero is known

// The hero name of one player in the top bar: the last label of the panel below
// PlayerNameNWContainer (the label before it holds the player's name, which is not read here).
function heroOf(player) {
    var box = player.FindChildTraverse("PlayerNameNWContainer");
    if (!box) return "";
    for (var i = 0; i < box.GetChildCount(); i++) {
        var row = box.GetChild(i);
        var labels = [];
        for (var j = 0; j < row.GetChildCount(); j++) {
            if (row.GetChild(j).paneltype === "Label") labels.push(row.GetChild(j));
        }
        // Player name, then hero name. An empty hero label gives "", never the player name;
        // before the names arrive the label shows "#" and the like. The name is in the client's
        // language (Cyrillic, CJK, ...); Deadlock Stats maps it to English with the game's own files.
        if (labels.length >= 2) {
            var hero = String(labels[labels.length - 1].text || "").trim();
            return !/[#{]/.test(hero) && /[A-Za-z]|[^\x00-\x7F]/.test(hero) ? hero : "";
        }
    }
    return "";
}

// The lists of players in the top bar, one per team.
function teamHolders() {
    var bar = hudPanel("TopBar");
    return ["TeamFriendly", "TeamEnemy"].map(function (id) {
        var team = bar && bar.FindChildTraverse(id);
        return team && team.FindChildTraverse("PlayersContainer");
    }).filter(Boolean);
}

function shownPlayers(holder) {
    var list = [];
    for (var i = 0; i < holder.GetChildCount(); i++) if (holder.GetChild(i).visible) list.push(holder.GetChild(i));
    return list;
}

// Logs the enemy team's heroes when they change. The team whose top bar list holds the
// LocalPlayer entry is the player's own; its side (TeamFriendly or TeamEnemy) varies.
function watchTeam() {
    var lists = teamHolders();
    if (lists.length !== 2) return;
    var mine = -1;
    lists.forEach(function (holder, i) {
        try { if (holder.FindChildrenWithClassTraverse("LocalPlayer").length) mine = i; } catch (e) { /* */ }
    });
    if (mine < 0) return;
    var enemies = shownPlayers(lists[1 - mine]);
    var total = enemies.length;
    if (!total) return;
    var heroes = enemies.map(heroOf).filter(Boolean);
    // The top bar reorders its players all the time; sorted, only a real change is a new line.
    heroes.sort();
    teamDone = heroes.length === total && total >= 4;
    var line = "enemies " + heroes.length + "/" + total + ": " + heroes.join(", ");
    if (line === lastTeam && Date.now() - lastTeamAt < TEAM_LOG_S * 1000) return;
    lastTeam = line;
    lastTeamAt = Date.now();
    msg(line);
}

// ---------------------------------------------------------------- players
// Two places in the HUD know half of it each:
// - The ranked summary (CitadelHudRankedPlayerSummary#RankedPlayerSummary) lists both teams,
//   Team1Players and Team2Players, with readable `accountid` properties (found by the v13-v15
//   probes), but without heroes.
// - The top bar holds a CitadelHeroBadge with a readable `heroid` per player (learned from the
//   GameBanana mod "Match Intro" by atrupb; no code taken), but no account ids.
// Both show the player's name, so the names join them. They are compared here and nowhere else:
// a name is never logged or passed on. Two players with the same name stay without a hero.
// Logged as "[DeadlockStats] players 12/12: a<hero>:<account> b<hero>:<account> ...", a for
// Team1, b for Team2, hero 0 if unknown; Deadlock Stats works out which team is the player's.

function walk(panel, depth, visit, limit) {
    if (!panel || depth > limit) return;
    visit(panel, depth);
    for (var i = 0; i < panel.GetChildCount(); i++) walk(panel.GetChild(i), depth + 1, visit, limit);
}

function numProp(panel, key) {
    var v;
    try { v = panel[key]; } catch (e) { return 0; }
    var n = Number(v);
    return isFinite(n) && n > 0 ? n : 0;
}

// A player name as a key for comparing; "" for an empty label or one not filled in yet.
function nameKey(text) {
    var name = String(text || "").trim().toLowerCase();
    return /^[#{]/.test(name) ? "" : name;
}

// The first name in the labels at or below a panel.
function nameBelow(panel) {
    var name = "";
    walk(panel, 0, function (d) { if (!name && d.text) name = nameKey(d.text); }, 4);
    return name;
}

// { name key: hero id } of the top bar's players; 0 for a name that is there twice.
function topBarHeroes(players) {
    var heroes = {};
    players.forEach(function (player) {
        var labels = player.FindChildrenWithClassTraverse("PlayerName");
        var name = "";
        for (var i = 0; i < labels.length && !name; i++) name = nameKey(labels[i].text);
        // The intro before the match fills in the name next to the hero name first.
        if (!name && heroOf(player)) name = nameBelow(player.FindChildTraverse("PlayerNameNWContainer"));
        if (!name) return;
        var hero = 0;
        walk(player, 0, function (d) {
            if (!hero && d.paneltype === "CitadelHeroBadge") hero = numProp(d, "heroid");
        }, 12);
        heroes["n:" + name] = ("n:" + name) in heroes ? 0 : hero;
    });
    return heroes;
}

// [{ hero, account, named }] of one team list.
function teamPlayers(team, heroes) {
    var rows = [];
    var at = {};
    walk(team, 0, function (d) {
        if (!/UserName|AvatarImage/.test(d.paneltype || "")) return;
        var account = numProp(d, "accountid");
        if (!account) return;
        var row = at[account];
        if (!row) rows.push(row = at[account] = { hero: 0, account: account, named: false });
        if (row.named || !/UserName/.test(d.paneltype)) return;
        var name = nameBelow(d);
        row.named = !!name;
        row.hero = heroes["n:" + name] || 0;
    }, 10);
    // A team has every hero once; the same one twice means a wrong match.
    var all = rows.map(function (r) { return r.hero; });
    rows.forEach(function (r) { if (all.indexOf(r.hero) !== all.lastIndexOf(r.hero)) r.hero = 0; });
    return rows;
}

var lastPlayers = "";
var lastPlayersAt = 0;
var playersDone = false;              // every player of the match is known
var playersNoted = false;

function watchPlayers() {
    var clock = gameSeconds();
    if (clock === null) return;
    var summary = hudPanel("RankedPlayerSummary");
    var t1 = summary && summary.FindChildTraverse("Team1Players");
    var t2 = summary && summary.FindChildTraverse("Team2Players");
    if (!t1 || !t2) return;
    var shown = [].concat.apply([], teamHolders().map(shownPlayers));    // both teams
    var heroes = topBarHeroes(shown);
    var a = teamPlayers(t1, heroes);
    var b = teamPlayers(t2, heroes);
    var tokens = a.map(function (p) { return "a" + p.hero + ":" + p.account; })
        .concat(b.map(function (p) { return "b" + p.hero + ":" + p.account; }));
    if (!tokens.length) return;
    var both = a.concat(b);
    var withHero = both.filter(function (p) { return p.hero; }).length;
    var total = Math.max(shown.length, tokens.length);
    var everyone = total >= 8 && tokens.length >= total;
    // Heroes that are still missing after two minutes will not come any more.
    playersDone = everyone && (withHero === total || clock > 120);
    if (!playersNoted && everyone && (withHero === total || clock > 20)) {
        playersNoted = true;
        // Counts only, for the app's log file: how well the two places could be joined.
        msg("probe players " + a.length + "+" + b.length + "/" + total + " heroes " + withHero +
            " names " + both.filter(function (p) { return p.named; }).length +
            " topbar " + Object.keys(heroes).length + " clock=" + clock);
    }
    var line = "players " + tokens.length + "/" + total + ": " + tokens.join(" ");
    if (line === lastPlayers && Date.now() - lastPlayersAt < 60000) return;
    lastPlayers = line;
    lastPlayersAt = Date.now();
    msg(line);
}

// Is the shop on screen? true / false, or null when the game shows no sign either way.
function shopOpen() {
    for (var p = shop(); p; p = p.GetParent()) {
        if (!p.visible) return false;
        try { if (p.BHasClass("gShopOpen")) return true; } catch (e) { return null; }
    }
    return null;
}

// Once per match. Checks every AUTO_TICK_S while the shop layout lives. After a failed try it waits
// RETRY_S[fails - 1] seconds (the last value repeats).
function autoDue() {
    var started = matchStart();
    if (!started || sameMatch(Number(shared("loaded_match")), started) || sameMatch(Number(shared("auto_off")), started)) return false;
    if (!sameMatch(Number(shared("auto_match")), started)) {
        shared("auto_match", started);
        shared("auto_fails", 0);
        shared("auto_try", 0);
    }
    var fails = Number(shared("auto_fails")) || 0;
    if (fails === 0) return true;
    var wait = RETRY_S[Math.min(fails, RETRY_S.length) - 1];
    return Date.now() - (Number(shared("auto_try")) || 0) >= wait * 1000;
}

// The match is old enough that the HUD no longer shows the one before it, and both lists are
// complete or stayed incomplete for GIVE_UP_MS (some modes have no player summary): nobody can
// join or change the hero any more, so the HUD is not read again.
var GIVE_UP_MS = 300000;
var readingSince = Date.now();

function settled() {
    if (lastClock === null || lastClock < 180) return false;
    return (teamDone && playersDone) || Date.now() - readingSince > GIVE_UP_MS;
}

// The app may start in the middle of a match, so the last lines are repeated without reading.
function repeatLines(now) {
    if (lastTeam && now - lastTeamAt >= TEAM_LOG_S * 1000) { lastTeamAt = now; msg(lastTeam); }
    else if (lastPlayers && now - lastPlayersAt >= 60000) { lastPlayersAt = now; msg(lastPlayers); }
}

// How often each reader runs: every second while something is missing, then now and then, more
// often before the match, where the HUD can still show the previous one.
function readEvery(done) { return !done ? 1000 : lastClock > 0 ? 20000 : 5000; }

// ---------------------------------------------------------------- souls

// The player's own entry in the top bar and the souls label in it. The game moves its entries around,
// so the class is checked before every read; only a moved entry is looked up again. As in
// watchTeam the last team list wins: the hideout can leave an own entry in the other one.
var SOULS_EVERY_MS = 5000;
var soulsEntry = null;
var soulsLabel = null;
var soulsAt = 0;

function findSouls() {
    soulsEntry = soulsLabel = null;
    teamHolders().forEach(function (holder) {
        shownPlayers(holder).forEach(function (player) {
            if (!player.BHasClass("LocalPlayer")) return;
            var label = player.FindChildTraverse("SoulsValue");
            if (!label) return;
            soulsEntry = player;
            soulsLabel = label;
        });
    });
}

// Logs the text as the game shows it ("600", "12,345" or "12.3k"); Deadlock Stats reads the number.
function watchSouls() {
    if (lastClock === null || lastClock <= 0) return;
    if (!soulsEntry || !soulsEntry.IsValid() || !soulsLabel.IsValid() || !soulsEntry.BHasClass("LocalPlayer")) findSouls();
    if (!soulsLabel) return;
    var text = String(soulsLabel.text || "").replace(/<[^>]*>/g, "").replace(/\s+/g, "");
    if (/\d/.test(text)) msg("souls " + lastClock + " " + text);
}

// ---------------------------------------------------------------- everyone's values

// What the top bar holds for each player: "board <clock> m<hero>:<level>:<souls>:<k/d/a> u... e...", m
// the player, u their team, e the enemies. Only what the game shows the player too: souls always, the
// rest with Tab, and what the kill feed told since then. The objective damage beside them never shows, so it stays out. The labels are looked up once; the
// game moves its entries around, so whose they are is read with every line. The own team is the last
// list with a LocalPlayer entry, as in findSouls.
var BOARD_EVERY_MS = 5000;
var boardEntries = [];
var boardAt = 0;

function findBoard() {
    boardEntries = [];
    teamHolders().forEach(function (holder, team) {
        shownPlayers(holder).forEach(function (player) {
            boardEntries.push({
                team: team,
                panel: player,
                badge: player.FindChildTraverse("HeroBadge"),
                labels: [player.FindChildrenWithClassTraverse("HeroLevelLabel")[0], player.FindChildTraverse("SoulsValue"),
                    player.FindChildrenWithClassTraverse("kills")[0], player.FindChildrenWithClassTraverse("deaths")[0],
                    player.FindChildrenWithClassTraverse("assists")[0]]
            });
        });
    });
}

function boardText(label) {
    var text = label && label.IsValid() ? String(label.text || "").replace(/<[^>]*>/g, "").replace(/\s+/g, "") : "";
    return /^\d[\d.,'’]*k?$/i.test(text) ? text : "";
}

function watchBoard() {
    if (lastClock === null || lastClock <= 0) return;
    var intact = boardEntries.length && boardEntries.every(function (e) { return e.panel.IsValid() && e.badge && e.badge.IsValid(); });
    // Players who join late get an entry late.
    if (!intact || (boardEntries.length < 8 && lastClock < 300)) findBoard();
    var mine = -1;
    boardEntries.forEach(function (e) { if (e.panel.BHasClass("LocalPlayer")) mine = e.team; });
    if (mine < 0) return;
    var line = boardEntries.map(function (e) {
        var t = e.labels.map(boardText);
        var whose = e.panel.BHasClass("LocalPlayer") ? "m" : e.team === mine ? "u" : "e";
        var hero = e.badge ? numProp(e.badge, "heroid") : 0;
        var since = sinceTab[hero] || [0, 0, 0];
        var kda = t.slice(2).map(function (n, i) { return /^\d+$/.test(n) ? Number(n) + since[i] : n; });
        return whose + hero + ":" + t[0] + ":" + t[1] + ":" + kda.join("/");
    }).join(" ");
    msg("board " + lastClock + " " + line);
}

// ---------------------------------------------------------------- kills since the last Tab

// The game brings the top bar's kills, deaths and assists up to date only while the scoreboard (Tab)
// is open. Until the next look at it the kill feed tells who killed whom and who helped, so its
// entries are counted on top.
var FEED_EVERY_MS = 500;
var FEED_GONE_MS = 3000;              // an entry missing for this long is a new one when it comes back
var NO_HERO_DIED = ["bossDied", "midBoss", "SoulBagPickup", "SoulBagStolen", "IdolPickedUp", "IdolReturned", "KothCompleted", "isRejuvenatorPickup", "isRejuvenatorUsed"];
var feed = null;
var feedAt = 0;
var feedSeen = {};                    // { "<killer>><victim>": when it was last there }
var feedNames = null;                 // { player or hero name: hero id }
var unreadNoted = false;
var sinceTab = {};                    // { hero id: [kills, deaths, assists] }
var tabValues = "";
var tabAt = 0;

// The feed's pictures do not tell their hero to a script, so the name beside them does.
function feedHero(entry, label) {
    var text = entry.FindChildTraverse(label);
    text = text && text.FindChildrenWithClassTraverse("personaName")[0];
    var name = text ? nameKey(text.text) : "";
    if (!name) return 0;
    if (!feedNames) {
        var players = boardEntries.map(function (e) { return e.panel; });
        feedNames = topBarHeroes(players);
        boardEntries.forEach(function (e) { if (e.badge) feedNames["n:" + nameKey(heroOf(e.panel))] = numProp(e.badge, "heroid"); });
    }
    return feedNames["n:" + name] || 0;
}

// Helpers have a picture without a name; the game puts their hero id into its panel's id.
function feedHelpers(entry) {
    var pictures = entry.FindChildrenWithClassTraverse("assister");
    var heroes = pictures.map(function (p) { return Number((/^PlayerAssist(\d+)$/.exec(p.id) || [])[1] || 0); }).filter(Boolean);
    if (!unreadNoted && entry.BHasClass("hasAssists") && heroes.length < (pictures.length || 1)) {
        unreadNoted = true;
        msg("probe assists unread: " + pictures.length + " pictures, ids=" + pictures.map(function (p) { return p.id; }).join(","));
    }
    return heroes;
}

function watchFeed(now) {
    if (lastClock === null || lastClock <= 0 || !boardEntries.length) return;
    var values = boardEntries.map(function (e) {
        return (e.badge && e.badge.IsValid() ? numProp(e.badge, "heroid") : 0) + ":" + e.labels.slice(2).map(boardText).join("/");
    }).sort().join(" ");
    if (values !== tabValues || wears(hudPanel("TopBar"), "gScoreboardOpen")) {
        tabValues = values;
        tabAt = now;
        sinceTab = {};
    }
    if (!feed || !feed.IsValid()) {
        feed = besideTopBar("DataFeed");
        feed = feed && (feed.FindChildTraverse("EventFeed") || feed);
    }
    for (var i = 0; feed && i < feed.GetChildCount(); i++) {
        var entry = feed.GetChild(i);
        if (NO_HERO_DIED.some(function (c) { return entry.BHasClass(c); })) continue;
        var victim = feedHero(entry, "VictimContainer");
        if (!victim) continue;
        var alone = entry.BHasClass("noKiller") || entry.BHasClass("killedSelf");
        var killer = alone ? 0 : feedHero(entry, "KillerContainer");
        var key = killer + ">" + victim;
        var known = now - (feedSeen[key] || 0) < FEED_GONE_MS;
        feedSeen[key] = now;
        if (known) continue;
        var helpers = feedHelpers(entry);
        msg("kill " + lastClock + " " + key + " " + helpers.join(","));
        // The scoreboard has it already.
        if (now - tabAt <= FEED_EVERY_MS) continue;
        [[killer], [victim], helpers].forEach(function (heroes, what) {
            heroes.filter(Boolean).forEach(function (hero) { (sinceTab[hero] = sinceTab[hero] || [0, 0, 0])[what]++; });
        });
    }
}

// ---------------------------------------------------------------- how it ended

// The end screen's panel is there all along, beside the top bar, and wears the winner and the player's
// team as classes. They stay on it in the hideout afterwards and can still be there in the next match,
// so the result is repeated and the app only takes it once a match is over.
var RESULT_EVERY_MS = 1000;
var RESULT_REPEAT_MS = 5000;
var endPanel = null;
var lastEnd = "";
var resultAt = 0;
var resultSentAt = 0;

// A panel of the HUD on the same level as the top bar or around it.
function besideTopBar(id) {
    var p = hudPanel("TopBar");
    for (var up = 0; p && up < 4; up++) {
        p = p.GetParent();
        for (var i = 0; p && i < p.GetChildCount(); i++) if (p.GetChild(i).id === id) return p.GetChild(i);
    }
    return null;
}

// On the panel itself or on what is around it.
function wears(panel, name) {
    for (var p = panel; p; p = p.GetParent()) if (p.BHasClass(name)) return true;
    return false;
}

// 1 or 2 when exactly one of the two classes is there, else 0.
function teamOf(panel, before, after) {
    var first = wears(panel, before + "1" + after);
    return first === wears(panel, before + "2" + after) ? 0 : first ? 1 : 2;
}

function watchResult(now) {
    if (!endPanel || !endPanel.IsValid()) endPanel = besideTopBar("MatchEnd");
    if (!endPanel) return;
    var winner = teamOf(endPanel, "Team", "Victory");
    var own = teamOf(endPanel, "LocalPlayerTeam", "");
    var end = winner + "/" + own + " shown=" + wears(endPanel, "ShowMatchEnd");
    if (end !== lastEnd) {
        lastEnd = end;
        resultSentAt = 0;
    }
    if (!winner || !own || now - resultSentAt < RESULT_REPEAT_MS) return;
    resultSentAt = now;
    msg("result " + (winner === own ? "won" : "lost"));
}

var teamReadAt = 0;
var playersReadAt = 0;

function tick() {
    watchClock();
    var now = Date.now();
    if (settled()) repeatLines(now);
    if (!settled() && now - teamReadAt >= readEvery(teamDone)) {
        teamReadAt = now;
        try { watchTeam(); } catch (e) { msg("reading the team failed: " + e); }
    } else if (!settled() && now - playersReadAt >= readEvery(playersDone)) {
        // Not in the same tick as the team, so no single frame carries both.
        playersReadAt = now;
        try { watchPlayers(); } catch (e) { msg("reading the players failed: " + e); }
    } else if (now - soulsAt >= SOULS_EVERY_MS) {
        soulsAt = now;
        try { watchSouls(); } catch (e) { msg("reading the souls failed: " + e); }
    } else if (now - boardAt >= BOARD_EVERY_MS) {
        boardAt = now;
        try { watchBoard(); } catch (e) { msg("reading the board failed: " + e); }
    }
    if (now - feedAt >= FEED_EVERY_MS) {
        feedAt = now;
        try { watchFeed(now); } catch (e) { msg("reading the kill feed failed: " + e); }
    }
    if (now - resultAt >= RESULT_EVERY_MS) {
        resultAt = now;
        try { watchResult(now); } catch (e) { msg("reading the result failed: " + e); }
    }
    try { watchApp(Date.now()); } catch (e) { msg("looking for the app's signal failed: " + e); }
    // The shop is only searched while a build still has to be loaded for this match.
    if (!AUTO || busy() || !autoDue()) return;
    var shown = shopOpen();
    if (shown === false || !selectedName() || editing()) return;
    shared("auto_try", Date.now());
    shared("auto_fails", (Number(shared("auto_fails")) || 0) + 1);
    msg("auto: shop open=" + shown + " clock=" + gameSeconds());
    load("auto", AUTO_WAIT_S);
}

// What the script costs the game, for the app's log file: every PERF_EVERY_MS the total and the
// longest tick in ms (a frame at 144 Hz has 7).
var PERF_EVERY_MS = 180000;
var perf = { since: Date.now(), ticks: 0, total: 0, max: 0, slow: 0 };

function autoLoop() {
    if (!start.IsValid()) return;
    var began = Date.now();
    try { tick(); } catch (e) { msg("tick failed: " + e); }
    var took = Date.now() - began;
    perf.ticks++;
    perf.total += took;
    if (took > perf.max) perf.max = took;
    if (took >= 4) perf.slow++;
    if (began - perf.since >= PERF_EVERY_MS) {
        msg("probe cost ticks=" + perf.ticks + " total=" + perf.total + "ms max=" + perf.max + "ms over4ms=" + perf.slow);
        perf = { since: began, ticks: 0, total: 0, max: 0, slow: 0 };
    }
    $.Schedule(AUTO_TICK_S, autoLoop);
}

if (!AUTO) addButton();
msg("ready v" + VERSION + (AUTO ? " auto" : " button") + ": selected '" + selectedName() + "' editing=" + editing() + " clock=" + gameSeconds() + " shop open=" + shopOpen());
$.Schedule(1.0, autoLoop);
})();
