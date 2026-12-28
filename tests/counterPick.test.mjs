// Run with: pnpm test:web
import assert from "node:assert/strict";
import { test } from "node:test";
import { PRIOR_MATCHES, rankCounterPicks } from "../src/lib/counterPick.ts";

const heroes = [
  { hero_id: 1, wins: 5000, matches: 10000 },
  { hero_id: 2, wins: 5000, matches: 10000 },
  { hero_id: 3, wins: 5000, matches: 10000 },
  { hero_id: 9, wins: 5000, matches: 10000 },
];

test("puts the hero that beats the enemy first", () => {
  const counters = [
    { hero_id: 1, enemy_hero_id: 9, wins: 600, matches_played: 1000 },
    { hero_id: 2, enemy_hero_id: 9, wins: 400, matches_played: 1000 },
  ];
  const picks = rankCounterPicks([9], [], heroes, counters, []);
  assert.deepEqual(
    picks.map((p) => p.heroId),
    [1, 3, 2],
    "the enemy itself is no candidate; a hero without data stays at its base rate",
  );
  assert.ok(picks[0].expected > 0.55 && picks[0].expected < 0.6, "shrunk toward the base rate");
  assert.equal(picks[1].expected, 0.5);
  assert.ok(picks[0].vs[0].shift > 0 && picks[2].vs[0].shift < 0);
});

test("a small sample counts less than a large one", () => {
  const few = [{ hero_id: 1, enemy_hero_id: 9, wins: 8, matches_played: 10 }];
  const many = [{ hero_id: 1, enemy_hero_id: 9, wins: 800, matches_played: 1000 }];
  const a = rankCounterPicks([9], [], heroes, few, [])[0];
  const b = rankCounterPicks([9], [], heroes, many, [])[0];
  assert.ok(a.expected < b.expected);
  assert.ok(a.expected < 0.5 + 10 / (10 + PRIOR_MATCHES));
});

test("teammates count from either side of the synergy row", () => {
  const synergies = [{ hero_id1: 3, hero_id2: 2, wins: 700, matches_played: 1000 }];
  const picks = rankCounterPicks([], [2], heroes, [], synergies);
  assert.equal(picks[0].heroId, 3);
  assert.equal(picks[0].with[0].winRate, 0.7);
});

test("no team, no ranking; rare heroes are left out", () => {
  assert.deepEqual(rankCounterPicks([], [], heroes, [], []), []);
  const rare = [...heroes, { hero_id: 5, wins: 300, matches: 400 }];
  assert.ok(!rankCounterPicks([9], [], rare, [], []).some((p) => p.heroId === 5));
});
