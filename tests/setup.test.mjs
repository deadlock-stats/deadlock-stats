// Run with: pnpm test:web
import assert from "node:assert/strict";
import { test } from "node:test";
import { closes, CLOSES, seesMatches } from "../src/lib/setup.ts";

const status = (change) => ({ accountId: 1, options: "", condebug: false, steamRunning: false, gameRunning: false, logging: false, ...change });

test("the setup only closes what it has to", () => {
  const cases = [
    [status({ steamRunning: true, gameRunning: true }), true, CLOSES.game],
    [status({ steamRunning: true }), true, CLOSES.steam],
    [status({}), true, CLOSES.nothing],
    [status({ steamRunning: true, gameRunning: true }), false, CLOSES.nothing],
    [status({ steamRunning: true, gameRunning: true, condebug: true }), true, CLOSES.nothing],
    [status({ steamRunning: true, gameRunning: true, options: null }), true, CLOSES.nothing],
    [null, true, CLOSES.nothing],
  ];
  for (const [now, live, expected] of cases) assert.equal(closes(now, live), expected, JSON.stringify([now, live]));
});

test("an old log is no proof that a running game logs", () => {
  const cases = [
    [status({ gameRunning: true }), true, false, "started without the option"],
    [status({ gameRunning: true, logging: true }), true, true, "started by the mod manager, which adds it itself"],
    [status({}), true, true, "nothing runs, so nothing says it is off"],
    [status({ condebug: true }), false, true, "before the first log"],
    [status({}), false, false, "never turned on"],
    [null, true, true, "not known yet"],
  ];
  for (const [now, log, expected, why] of cases) assert.equal(seesMatches(now, log), expected, why);
});
