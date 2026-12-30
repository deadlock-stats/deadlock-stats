// Run with: pnpm test:web
import assert from "node:assert/strict";
import { test } from "node:test";
import { closes, CLOSES } from "../src/lib/setup.ts";

const status = (change) => ({ accountId: 1, options: "", condebug: false, steamRunning: false, gameRunning: false, ...change });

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
