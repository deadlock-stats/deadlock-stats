// Run with: pnpm test:web
import assert from "node:assert/strict";
import { test } from "node:test";
import { averageBadge, rankHistory, rankStep, stepBadge } from "../src/lib/rankHistory.ts";

const row = (start_time, badge) => ({ start_time, ranked_display_badge: badge });

test("subranks are equal steps across tiers", () => {
  assert.equal(rankStep(11), 0);
  assert.equal(rankStep(16), 5);
  assert.equal(rankStep(21), 6, "the first subrank of the next tier follows the last of the one before");
  assert.equal(rankStep(64), 33);
});

test("keeps ranked matches with a badge, oldest first, the last ones only", () => {
  const rows = [row(300, 52), row(100, 51), row(200, null), row(400, 0), row(500, 53)];
  assert.deepEqual(rankHistory(rows), [{ time: 100, step: rankStep(51) }, { time: 300, step: rankStep(52) }, { time: 500, step: rankStep(53) }]);
  assert.deepEqual(rankHistory(rows, 2).map((p) => p.time), [300, 500]);
});

test("steps turn back into badges", () => {
  for (const badge of [11, 16, 21, 64, 116]) assert.equal(stepBadge(rankStep(badge)), badge);
});

test("an average rank is always one that exists", () => {
  assert.equal(averageBadge([61, 75]), 66, "the plain average is 68, which is no rank");
  assert.equal(averageBadge([86, 85, 85, 84, 83, 75]), 84);
  assert.equal(averageBadge([null, 64, 0]), 64, "players without a rank do not count");
  assert.equal(averageBadge([null, null]), null);
});
