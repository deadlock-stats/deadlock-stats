// Run with: pnpm test:web
import assert from "node:assert/strict";
import { test } from "node:test";
import { ownMatch, rankPlayers } from "../src/lib/matchRanking.ts";

const spread = (p50) => Object.fromEntries([["avg", p50], ...[1, 5, 10, 25, 50, 75, 90, 95, 99].map((p) => [`percentile${p}`, (p50 * (50 + p)) / 100])]);
/** 30 minutes long on average; `scale` makes a hero that usually has more of everything. */
const hero = (scale) => ({
  net_worth: spread(30000 * scale), net_worth_per_min: spread(1000 * scale), player_damage_per_min: spread(800 * scale), kills_plus_assists: spread(14 * scale),
  kills: spread(5 * scale), assists: spread(9 * scale), accuracy: spread(0.5), crit_shot_rate: spread(0.1), boss_damage_per_min: spread(200 * scale),
  last_hits: spread(100 * scale), neutral_damage_per_min: spread(700 * scale), denies: spread(4), deaths: spread(6),
});
const bench = { heroes: new Map([[1, hero(1)], [2, hero(1)], [3, hero(1)], [4, hero(2)]]), lane: { souls: { avg: 6000, std: 900 }, deaths: { avg: 1.4, std: 1.2 } } };
const match = { match_id: 7, start_time: 0, duration_s: 1800, winning_team: 0 };
/** `by` times the usual of a hero with scale 1. */
const player = (hero_id, by, end = {}) => ({
  account_id: 0, hero_id, team: 0, kills: 5 * by, deaths: 6, assists: 9 * by, net_worth: 30000 * by, last_hits: 100 * by, denies: 4,
  stats: [
    // The end of the match comes first here: the order must not matter.
    { time_stamp_s: 1800, net_worth: 30000 * by, deaths: 6, player_damage: 24000 * by, boss_damage: 6000 * by, neutral_damage: 21000 * by, shots_hit: 500, shots_missed: 500, hero_bullets_hit: 100, hero_bullets_hit_crit: 10, ...end },
    { time_stamp_s: 540, net_worth: 6000, deaths: 1 },
  ],
});

test("places go by what is usual on the hero, not by the bare numbers", () => {
  // Hero 4 usually has twice as much, so the same numbers are a weak match on it.
  const places = rankPlayers([player(4, 1.3), player(1, 1), player(2, 1.3)], match, bench);
  assert.deepEqual([2, 1, 4].map((h) => places.get(h).place), [1, 2, 3]);
  assert.ok(places.get(2).score > places.get(4).score);
});

test("a hero without a gun has a place, one without numbers has none", () => {
  const noGun = { shots_hit: 0, shots_missed: 0, hero_bullets_hit: 0, hero_bullets_hit_crit: 0 };
  const places = rankPlayers([player(1, 1), player(2, 1.3, noGun), player(9, 1.4)], match, bench);
  assert.equal(places.get(2).place, 1);
  assert.equal(places.size, 2);
});

test("a match that just arrived gives the player's own numbers, unless it does not count", () => {
  const players = [{ ...player(1, 1), account_id: 5 }, { ...player(2, 1.3), account_id: 6 }];
  assert.deepEqual([ownMatch({ ...match, players }, 6)].map((m) => [m.matchId, m.heroId, m.laneSouls, m.heroDamage]), [[7, 2, 6000, 31200]]);
  assert.equal(ownMatch({ ...match, players }, 9), null);
  assert.equal(ownMatch({ ...match, players, not_scored: true }, 6), null);
});
