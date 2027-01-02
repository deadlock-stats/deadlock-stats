// Run with: pnpm test:web
import assert from "node:assert/strict";
import { test } from "node:test";
import { hasItems, phaseBuild, PHASES, selectBuild, selectCounters, sumByItem } from "../src/lib/buildSelection.ts";

const HERO_MATCHES = 10_000;
const items = new Map(
  [[1, 800], [2, 800], [3, 800], [4, 800], [5, 1600], [6, 1600], [7, 3200], [8, 3200], [9, 6400]].map(([id, cost]) => [id, { id, name: `Item ${id}`, cost }]),
);
/** Bought in `share` of the hero's matches, won `rate` of them. */
const row = (item_id, share, rate, avg_buy_time_s = 100) => ({ item_id, matches: share * HERO_MATCHES, wins: share * HERO_MATCHES * rate, avg_buy_time_s });
const phases = (...rows) => PHASES.map((p, i) => phaseBuild(p, rows[i], items, HERO_MATCHES));
const ids = (entries) => entries.map((e) => e.item.id);

test("compares an item with items of the same price in its phase", () => {
  const [early] = phases([row(1, 0.5, 0.45), row(2, 0.5, 0.49), row(5, 0.2, 0.6), row(6, 0.2, 0.6)]);
  const delta = (id) => early.rated.find((r) => r.item.id === id).delta;
  assert.ok(Math.abs(delta(2) - 0.02) < 1e-9);
  assert.ok(Math.abs(delta(5)) < 1e-9, "wins often, but so does everyone who can afford one");
});

test("what most players buy is in the build, however little it stands out, in the order they buy it", () => {
  const rows = [row(1, 0.8, 0.46, 300), row(2, 0.6, 0.5, 60), row(3, 0.03, 0.6, 10), row(4, 0.3, 0.45, 20), row(5, 0.2, 0.5, 200)];
  const build = selectBuild(phases(rows), [], []);
  assert.deepEqual(ids(build.lane), [2, 5, 1], "3 is rare, 4 is not core and loses against its price");
});

test("an item counts over the whole match and stands where it is mostly bought", () => {
  const build = selectBuild(phases([row(7, 0.18, 0.4)], [row(7, 0.25, 0.4)]), [], []);
  assert.deepEqual(ids(build.mid), [7]);
  assert.deepEqual(ids(build.lane), []);
});

test("of two playstyles the build takes the more common one", () => {
  const mid = [row(1, 0.9, 0.5, 700), row(2, 0.55, 0.5, 800), row(3, 0.45, 0.5, 900), row(4, 0.5, 0.5, 1000)];
  const pair = (a, b, share) => ({ item_ids: [a, b], matches: share * HERO_MATCHES });
  const pairs = [pair(1, 2, 0.5), pair(1, 3, 0.4), pair(1, 4, 0.48), pair(2, 4, 0.4), pair(3, 4, 0.1)];
  assert.deepEqual(ids(selectBuild(phases([], mid), [], [], pairs).mid), [1, 2, 4], "3 is hardly ever bought with 2 or 4");
  assert.deepEqual(ids(selectBuild(phases([], mid), [], []).mid), [1, 2, 3, 4], "without pairs each item counts on its own");
  const few = mid.map((r) => ({ ...r, matches: r.matches / 10, wins: r.wins / 10 }));
  const small = PHASES.map((p, i) => phaseBuild(p, i === 1 ? few : [], items, HERO_MATCHES / 10));
  assert.deepEqual(ids(selectBuild(small, [], [], [pair(1, 2, 0.05)]).mid), [1, 2, 3, 4], "too few matches to tell from pairs");
});

test("every item stands in one section", () => {
  const rows = [row(1, 0.5, 0.5), row(5, 0.08, 0.56), row(6, 0.3, 0.48), row(7, 0.4, 0.54), row(9, 0.4, 0.52)];
  const all = phases([row(1, 0.5, 0.5), row(5, 0.08, 0.56), row(6, 0.3, 0.48)], rows, rows);
  const { counterItems, byEnemy } = selectCounters(rows, [{ heroId: 77, rows: [row(7, 0.1, 0.6), row(9, 0.1, 0.6)] }], items, HERO_MATCHES);
  const build = selectBuild(all, counterItems, byEnemy);
  const every = Object.values(build).flatMap(ids);
  assert.equal(new Set(every).size, every.length);
  assert.ok(build.mid.some((e) => e.item.id === 7 && e.against.includes(77)), "a core item says whom it counters");
});

test("a counter has to win more than the item does anyway", () => {
  const base = [row(7, 0.4, 0.55), row(8, 0.4, 0.45)];
  const enemy = { heroId: 77, rows: [row(7, 0.1, 0.55), row(8, 0.1, 0.5)] };
  const { counterItems, byEnemy } = selectCounters(base, [enemy], items, HERO_MATCHES);
  assert.deepEqual(ids(counterItems), [8]);
  assert.equal(counterItems[0].bestAgainst, 77);
  assert.deepEqual(byEnemy.map((e) => ids(e.items)), [[8]]);
  const lucky = { heroId: 77, rows: [{ item_id: 8, matches: 40, wins: 40 }] };
  assert.deepEqual(selectCounters(base, [lucky], items, HERO_MATCHES).counterItems, [], "40 games are too few");
});

test("an item's purchases add up over the phases, its buy time by how many there were", () => {
  const bought = (item_id, matches, wins, avg_buy_time_s, sold) => ({ item_id, matches, wins, losses: matches - wins, avg_buy_time_s, sold });
  const rows = sumByItem([bought(1, 300, 150, 400, 30), bought(2, 50, 20, 500, null), bought(1, 100, 70, 800, 10), bought(2, 50, 30, 700, 5)]);
  assert.deepEqual(rows, [bought(1, 400, 220, 500, 40), bought(2, 100, 50, 600, null)]);
});

test("without statistics there is no build, even with counters", () => {
  const { counterItems, byEnemy } = selectCounters([row(8, 0.4, 0.45)], [{ heroId: 77, rows: [row(8, 0.1, 0.55)] }], items, HERO_MATCHES);
  const build = selectBuild(phases(), counterItems, byEnemy);
  assert.deepEqual(ids(build.counter), [8]);
  assert.equal(hasItems(build), false);
  assert.equal(hasItems(selectBuild(phases([row(1, 0.5, 0.5)]), [], [])), true);
});
