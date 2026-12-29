// Run with: pnpm test:web
import assert from "node:assert/strict";
import { test } from "node:test";
import { closeTo, goAhead, goBack, goOut, goTo, startTrail } from "../src/lib/trail.ts";

const list = { page: "profile", match: null };
const match = { page: "profile", match: { id: 7 } };
const items = { page: "items", match: null };

test("back and forward lead through the views, each scrolled as it was left", () => {
  const there = goTo(goTo(startTrail(list), match, 300), items, 40);
  const once = goBack(there, 5);
  assert.deepEqual(once.now, { place: match, scroll: 40 });
  const twice = goBack(once, 40);
  assert.deepEqual(twice.now, { place: list, scroll: 300 });
  assert.equal(goBack(twice, 0), twice, "nothing before the first view");
  const again = goAhead(goAhead(twice, 300), 40);
  assert.deepEqual(again.now, { place: items, scroll: 5 });
  assert.equal(goAhead(again, 0), again);
});

test("a new way ends the old one, and the same view is no step", () => {
  const back = goBack(goTo(startTrail(list), match, 0), 0);
  assert.equal(goTo(back, { ...list }, 0), back);
  assert.deepEqual(goTo(back, items, 0).ahead, []);
});

test("closing a match steps back to its list instead of adding a step", () => {
  const open = goTo(startTrail(list), match, 300);
  assert.deepEqual(closeTo(open, list, 0).now, { place: list, scroll: 300 });
  assert.equal(closeTo(open, list, 0).back.length, 0);
  // One match opened from another: closing leads to the list, not to the match before.
  const other = goTo(open, { page: "profile", match: { id: 8 } }, 0);
  assert.deepEqual(closeTo(other, list, 0).now.place, list);
});

test("the back button leaves a player for the one they were opened from, past tabs and matches", () => {
  const view = (player, tab = "overview") => ({ player, tab });
  const on = (player) => (place) => place.player === player;
  const first = goTo(goTo(startTrail(view(0)), view(1), 0), view(1, "heroes"), 0);
  const second = goTo(goTo(first, view(2), 120), view(2, "deaths"), 10);
  const out = goOut(second, on(2), 5);
  assert.deepEqual(out.now, { place: view(1, "heroes"), scroll: 120 });
  assert.deepEqual(goAhead(goAhead(out, 120), 10).now, { place: view(2, "deaths"), scroll: 5 });
  assert.deepEqual(goOut(out, on(1), 0).now.place, view(0));
  assert.equal(goOut(startTrail(view(2)), on(2), 0), null);
});
