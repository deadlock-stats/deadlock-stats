import assert from "node:assert/strict";
import { test } from "node:test";
import { enemyTeam, openSeats, rosterPending, rosterTeams } from "../src/lib/roster.ts";

const player = (accountId, team, heroId) => ({ accountId, team, heroId, name: null });
const live = (players) => ({ roster: { players } });

test("splits the heroes into own team and enemies", () => {
  const t = rosterTeams(live([player(1, 1, 7), player(2, 1, 8), player(3, 0, 9)]), 1);
  assert.deepEqual([t.allies, t.enemies, t.order], [[7, 8], [9], [1, 0]]);
});

test("leaves out players whose hero is not known yet", () => {
  const t = rosterTeams(live([player(1, 0, 7), player(2, 0, 0), player(3, 1, 0), player(4, 1, 9)]), 1);
  assert.deepEqual([t.allies, t.enemies], [[7], [9]]);
  assert.equal(t.players.length, 4, "they still show in the list");
});

test("an enemy whose skin has another name comes from the roster", () => {
  assert.deepEqual(enemyTeam([2, 66], [2, 14, 66]), [2, 14, 66]);
  assert.deepEqual(enemyTeam([2, 14, 66], []), [2, 14, 66], "no roster yet");
});

test("without the own player the sides are unknown", () => {
  const t = rosterTeams(live([player(3, 1, 9)]), 1);
  assert.deepEqual([t.myTeam, t.allies, t.enemies], [null, [], []]);
});

test("a team that is still loading keeps its open seats", () => {
  const five = live([1, 2, 3, 4, 5].map((id) => player(id, 0, id)));
  assert.deepEqual([openSeats(five, 0, 6), openSeats(five, 1, 6), openSeats(five, 1, 4)], [1, 6, 4]);
  assert.equal(openSeats(live([]), 0, 6), 0, "nothing known yet: the status line says so");
  assert.equal(openSeats({ roster: { players: [player(1, 0, 7)], complete: true } }, 0, 6), 0);
});

test("the list is pending until it is complete or given up", () => {
  const state = (over) => ({ roster: null, loading: false, attempts: 1, nextRetryS: null, ...over });
  assert.ok(rosterPending(null));
  assert.ok(rosterPending(state({ attempts: 0 })));
  assert.ok(rosterPending(state({ loading: true })));
  assert.ok(rosterPending(state({ nextRetryS: 20 })));
  assert.ok(!rosterPending(state({})));
  assert.ok(!rosterPending(state({ loading: true, roster: { players: [], complete: true } })));
});
