// The build loader's kills between two looks at the scoreboard, in a HUD made of plain objects.
// Run with: pnpm test:web
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const SCRIPT = readFileSync(new URL("../src-tauri/buildmod/load_build.js", import.meta.url), "utf8");

function panel(id, props = {}, children = []) {
  const { classes = "", ...rest } = props;
  const p = { id, text: "", visible: true, paneltype: "Panel", classes: new Set(classes.split(" ")), children, attributes: {}, ...rest };
  const below = () => children.flatMap((c) => [c, ...c.below()]);
  Object.assign(p, {
    below,
    IsValid: () => true,
    GetParent: () => p.parent ?? null,
    GetChildCount: () => children.length,
    GetChild: (i) => children[i],
    BHasClass: (name) => p.classes.has(name),
    FindChildTraverse: (name) => below().find((c) => c.id === name) ?? null,
    FindChildrenWithClassTraverse: (name) => below().filter((c) => c.classes.has(name)),
    GetAttributeString: (key, or) => p.attributes[key] ?? or,
    SetAttributeString: (key, value) => void (p.attributes[key] = value),
  });
  for (const c of children) c.parent = p;
  return p;
}

const label = (classes, text) => panel("", { classes, text, paneltype: "Label" });
const player = (heroid, own) =>
  panel("", { classes: own ? "LocalPlayer" : "" }, [
    panel("HeroBadge", { heroid, paneltype: "CitadelHeroBadge" }), label("PlayerName", `Player ${heroid}`), label("HeroLevelLabel", "10"), panel("SoulsValue", { text: "9k" }), label("kills", "1"), label("deaths", "1"), label("assists", "1"),
  ]);
// As in the game: no picture has a readable hero, a helper's is in its panel's id.
const named = (id, heroid) => panel(id, {}, [label("personaName", heroid ? `Player ${heroid}` : "")]);
const kill = (killer, victim, helpers = [], classes = "") =>
  panel("", { classes }, [
    named("KillerContainer", killer),
    named("VictimContainer", victim),
    panel("AssistsContainer", {}, helpers.map((heroid) => panel(`PlayerAssist${heroid}`, { classes: "assister" }))),
  ]);

function hud() {
  const own = player(1, true);
  const time = panel("GameTime", { text: "10:00" });
  const team = (id, players) => panel(id, {}, [panel("PlayersContainer", {}, players)]);
  const topBar = panel("TopBar", {}, [time, team("TeamFriendly", [own, player(2)]), team("TeamEnemy", [player(3), player(4)])]);
  const feed = panel("EventFeed");
  const start = panel("shop");
  panel("Hud", {}, [topBar, panel("DataFeed", {}, [feed]), start]);
  const lines = [];
  let now = 1_000_000;
  let loop = () => {};
  const $ = { GetContextPanel: () => start, Msg: (s) => lines.push(s), Schedule: (_s, next) => void (loop = next), DispatchEvent: () => {} };
  vm.runInNewContext(SCRIPT, { $, Date: { now: () => now } });
  return {
    own,
    topBar,
    feed: feed.children,
    wait(seconds) {
      for (let i = 0; i < seconds * 10; i++) {
        now += 100;
        loop();
      }
    },
    kda: () => Object.fromEntries([...lines.findLast((l) => l.includes("] board ")).matchAll(/[mue](\d+):\d+:9k:(\S+)/g)].map((m) => [m[1], m[2]])),
  };
}

test("kills from the feed count once each, on top of what the scoreboard last said", () => {
  const game = hud();
  game.wait(12);
  assert.deepEqual(game.kda(), { 1: "1/1/1", 2: "1/1/1", 3: "1/1/1", 4: "1/1/1" });
  game.feed.push(kill(1, 3, [2]));
  game.wait(6);
  game.feed.push(kill(4, 1), kill(0, 2, [], "noKiller"), kill(2, 0, [], "bossDied"));
  game.wait(12);
  assert.deepEqual(game.kda(), { 1: "2/2/1", 2: "1/2/2", 3: "1/2/1", 4: "2/1/1" });
});

test("a look at the scoreboard replaces what was counted", () => {
  const game = hud();
  game.wait(12);
  game.feed.push(kill(1, 3));
  game.wait(2);
  game.topBar.classes.add("gScoreboardOpen");
  game.own.FindChildrenWithClassTraverse("kills")[0].text = "2";
  game.feed.push(kill(1, 4));
  game.own.FindChildrenWithClassTraverse("kills")[0].text = "3";
  game.wait(2);
  game.topBar.classes.delete("gScoreboardOpen");
  game.wait(12);
  assert.equal(game.kda()[1], "3/1/1");
});
