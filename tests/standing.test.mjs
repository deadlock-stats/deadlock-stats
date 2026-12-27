import assert from "node:assert/strict";
import { test } from "node:test";
import { accountsOnBoard, boardStart, byPoints, exactStanding, placeText, playerTotals, standingOf, topText } from "../src/lib/standing.ts";

const counts = [
  { badge: 11, players: 600 },
  { badge: 12, players: 300 },
  { badge: 21, players: 100 },
];

test("a place counts everyone in a higher badge and the part of the own badge above", () => {
  assert.equal(standingOf(counts, 12, 0.5).place, 250);
  assert.equal(standingOf(counts, 12, 1).place, 101);
  assert.equal(standingOf(counts, 11, 0).place, 1000);
  assert.equal(standingOf(counts, 12, 0.5).top, 0.25);
  assert.equal(standingOf(counts, 13), null);
});

test("the list of the best counts 30 full days, but none before the season", () => {
  const day = 86_400;
  assert.equal(boardStart(0, 100 * day + 5), 70 * day);
  assert.equal(boardStart(0, 100 * day + 80_000), 70 * day);
  assert.equal(boardStart(90 * day, 100 * day), 90 * day);
});

test("estimates show fewer digits than exact places", () => {
  assert.equal(placeText({ place: 133482, total: 593812, top: 0.2248, exact: false }), "≈ #133,000");
  assert.equal(placeText({ place: 42, total: 1000, top: 0.042, exact: false }), "≈ #42");
  assert.equal(placeText(exactStanding(counts, 137)), "#137");
  assert.equal(topText({ top: 0.2248 }), "Top 22.5%");
  assert.equal(topText({ top: 0.00198 }), "Top 0.20%");
  assert.equal(topText({ top: 0.000002 }), "Top 0.01%");
});

test("points decide the place, not the subrank, and the newest points count", () => {
  const list = [
    { account_id: 1, rank: 1, value: 80_040 },
    { account_id: 2, rank: 2, value: 81_610 },
    { account_id: 3, rank: 3, value: 70_000 },
  ];
  assert.deepEqual(byPoints(list).map((p) => [p.rank, p.account_id]), [[1, 2], [2, 1], [3, 3]]);
  assert.deepEqual(byPoints(list, [{ account_id: 3, rank: 1, value: 90_000 }]).map((p) => p.account_id), [3, 2, 1]);
});

test("a namesake that breaks the order of the board is not taken for the player", () => {
  const entry = (place, ...accountIds) => ({ place, name: "x", accountIds, heroIds: [] });
  // Account 9 is second in the world but only 40th here: someone else with the same name.
  const board = [entry(1, 1, 77), entry(2, 2), entry(3, 3), entry(40, 9)];
  assert.deepEqual([...accountsOnBoard([1, 9, 2, 50, 3], board)].sort(), [[1, 1], [2, 2], [3, 3]]);
  assert.equal(accountsOnBoard([], board).size, 0);
});

test("a player out of order still counts when a namesake that good is unlikely", () => {
  const entry = (place, ...accountIds) => ({ place, name: "x", accountIds, heroIds: [] });
  // Account 9 belongs on place 1, but the API is a match behind.
  const world = [1, 2, 9, 3];
  const board = (...first) => [entry(1, ...first), entry(2, 1), entry(3, 2), entry(4, 3)];
  assert.equal(accountsOnBoard(world, board(9, 70, 71), 1000).get(1), 9);
  assert.equal(accountsOnBoard(world, board(9, 70, 71), 100).has(1), false, "too many ranked players share the name");
  assert.equal(accountsOnBoard([1, 2, 9, 4, 3], board(9, 4), 1000).has(1), false, "two of the name are that good");
});

test("a player's heroes add up, with rates by time played", () => {
  const row = { account_id: 5, kills: 10, deaths: 5, assists: 5 };
  const totals = playerTotals([
    { ...row, hero_id: 1, matches_played: 1, wins: 0, time_played: 100, networth_per_min: 1000, damage_per_min: null },
    { ...row, hero_id: 2, matches_played: 3, wins: 3, time_played: 300, networth_per_min: 2000, damage_per_min: 500 },
  ]).get(5);
  assert.deepEqual(totals, { matches: 4, wins: 3, kda: 3, souls: 1750, damage: 500, heroIds: [2, 1] });
});
