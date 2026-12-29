// Run with: pnpm test:web
import assert from "node:assert/strict";
import { test } from "node:test";
import { richestEnemy, teamSouls } from "../src/lib/souls.ts";
import { endGrade, liveGrade } from "../src/lib/strengths.ts";

const player = (side, souls, more = {}) => ({ side, heroId: 1, level: 12, souls, kills: 3, deaths: 3, assists: 5, ...more });
const point = (game_time, souls) => ({
  game_time, net_worth_avg: souls, net_worth_std: souls / 7, kills_avg: 3, kills_std: 2, deaths_avg: 3, deaths_std: 2,
  assists_avg: 5, assists_std: 3,
});
const curve = [point(180, 1800), point(900, 13000), point(1500, 26000)];

test("a team's souls count only when everyone's are known", () => {
  const board = { clockS: 900, players: [player("own", 9000), player("ally", 8000), player("enemy", 7000), player("enemy", 8500)] };
  assert.deepEqual(teamSouls(board), { own: 17000, enemy: 15500 });
  assert.equal(richestEnemy(board).souls, 8500);
  assert.equal(teamSouls({ ...board, players: [...board.players, player("enemy", null)] }), null);
  assert.equal(teamSouls(null), null);
});

test("the grade compares with the minute, not with the end of the match", () => {
  const usual = player("own", 13000);
  assert.equal(liveGrade(curve, 900, usual).grade, "B");
  assert.ok(liveGrade(curve, 1500, usual).score < 40, "the same numbers ten minutes later");
  assert.ok(liveGrade(curve, 900, player("own", 16000, { kills: 8, deaths: 1 })).score >= 90);
  assert.ok(liveGrade(curve, 900, player("own", 13000, { deaths: 9 })).score < 40, "deaths count against it");
});

test("before the details are there, a match's grade stays closer to the middle", () => {
  const [strong, weak] = [player("own", 16000, { kills: 8, deaths: 1 }), player("own", 10500, { kills: 1, deaths: 6 })];
  assert.ok(endGrade(curve, 900, strong).score < liveGrade(curve, 900, strong).score);
  assert.ok(endGrade(curve, 900, weak).score > liveGrade(curve, 900, weak).score);
  assert.ok(endGrade(curve, 900, strong).score > endGrade(curve, 900, player("own", 13000)).score);
  assert.equal(endGrade(curve, 200, strong), null);
});

test("no grade early, past the rank's last minute, or with a value missing", () => {
  assert.equal(liveGrade(curve, 200, player("own", 1800)), null);
  assert.equal(liveGrade(curve, 1800, player("own", 33000)), null);
  assert.equal(liveGrade(curve, 900, player("own", 13000, { kills: null })), null);
  assert.equal(liveGrade(curve, 900, undefined), null);
});
