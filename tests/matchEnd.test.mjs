// Run with: pnpm test:web
import assert from "node:assert/strict";
import { test } from "node:test";
import { endLead, endTeams, ownEnd, teamKills } from "../src/lib/matchEnd.ts";

const player = (side, heroId, souls, kills = 3) => ({ side, heroId, level: 20, souls, kills, deaths: 2, assists: 4, accountId: null });
const end = {
  clockS: 1805,
  won: true,
  players: [player("enemy", 1, 30000), player("own", 2, 31000), player("enemy", 3, 32000), player("ally", 4, 35000)],
  souls: [{ clockS: 62, own: 1800, enemy: 1700 }, { clockS: 1742, own: 60000, enemy: 61000 }],
};

test("the own team comes first, the most souls on top", () => {
  assert.deepEqual(endTeams(end).map((team) => team.map((p) => p.heroId)), [[4, 2], [3, 1]]);
  assert.equal(ownEnd(end).heroId, 2);
  assert.equal(ownEnd(null), undefined);
});

test("kills add up only when everyone's are known", () => {
  assert.equal(teamKills([player("own", 1, 1, 5), player("ally", 2, 1, 0)]), 5);
  assert.equal(teamKills([player("own", 1, 1, 5), player("ally", 2, 1, null)]), null);
});

test("the souls lead runs from an even start to the last values", () => {
  assert.deepEqual(endLead(end).map((p) => [p.time, p.lead]), [[0, 0], [62, 100], [1742, -1000], [1805, 4000]]);
  assert.deepEqual(endLead({ ...end, souls: end.souls.slice(1) }), [], "the app was started in the middle");
  const gap = { ...end, players: [...end.players, player("ally", 5, null)] };
  assert.equal(endLead(gap).at(-1).time, 1742, "no last point while souls are missing");
});
