// Run with: pnpm test:web
import assert from "node:assert/strict";
import { test } from "node:test";
import { orderFromCurrencyChanges } from "../src/lib/buildOrder.ts";

const abilities = [1, 2, 3, 4].map((id) => ({ id, name: `A${id}` }));
const unlock = (abilityId) => ({ abilityId, currencyType: 2, delta: -1 });
const point = (abilityId, delta = -1) => ({ abilityId, currencyType: 1, delta });

test("reads a published build's ability order", () => {
  const order = orderFromCurrencyChanges([unlock(1), point(1), unlock(2), point(1, -2), unlock(3), point(9), point(1, -5)], abilities);
  assert.deepEqual(
    order.steps.map((s) => [s.ability.id, s.level]),
    [[1, 0], [1, 1], [2, 0], [1, 2], [3, 0], [1, 3]],
  );
  assert.equal(order.maxOrder[0].id, 1);
});

test("skips refunds, doubled unlocks and points past the last upgrade", () => {
  const order = orderFromCurrencyChanges(
    [point(2), unlock(2), point(2, 1), point(2), point(2), point(2), point(2)],
    abilities,
  );
  assert.deepEqual(order.steps.map((s) => s.level), [0, 1, 2, 3]);
  assert.equal(orderFromCurrencyChanges([], abilities), null);
});
