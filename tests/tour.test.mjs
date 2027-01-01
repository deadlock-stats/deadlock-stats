// Run with: pnpm test:web
import assert from "node:assert/strict";
import { test } from "node:test";
import { asksForTour, placeCard, TOUR_STEPS, tourStep } from "../src/lib/tour.ts";

test("only the first setup outside a match leads to the question", () => {
  for (const phase of [undefined, "NotRunning", "MainMenu", "InQueue", "PostMatch"]) assert.equal(asksForTour(false, phase), true, phase);
  for (const phase of ["MatchIntro", "InMatch"]) assert.equal(asksForTour(false, phase), false, phase);
  // An earlier setup, and settings that could not be read.
  assert.equal(asksForTour(true, "MainMenu"), false);
  assert.equal(asksForTour(undefined, "MainMenu"), false);
});

test("the steps go on from the question and stop at both ends", () => {
  const last = TOUR_STEPS.length - 1;
  assert.equal(tourStep("ask", 1), 0);
  assert.equal(tourStep(0, 1), 1);
  assert.equal(tourStep(2, -1), 1);
  assert.equal(tourStep(0, -1), 0);
  assert.equal(tourStep(last, 1), last);
});

test("the card stays in the window and off its target", () => {
  const card = { width: 320, height: 190 };
  for (const view of [{ width: 1200, height: 780 }, { width: 900, height: 600 }]) {
    const wide = { left: 220, width: view.width - 240, height: 60 };
    const targets = [
      { left: 10, top: 60, width: 180, height: 38 },
      { left: 10, top: view.height - 50, width: 180, height: 38 },
      { left: 220, top: 10, width: 360, height: 32 },
      { ...wide, top: 60 },
      { ...wide, top: view.height / 2 - 30 },
      { ...wide, top: view.height - 70 },
      { left: view.width - 340, top: 100, width: 320, height: view.height - 120 },
    ];
    for (const target of targets) {
      const at = placeCard(target, card, view);
      const where = JSON.stringify({ view, target, at });
      assert.ok(at.left >= 0 && at.top >= 0 && at.left + card.width <= view.width && at.top + card.height <= view.height, `outside: ${where}`);
      const apart =
        at.left >= target.left + target.width || at.left + card.width <= target.left || at.top >= target.top + target.height || at.top + card.height <= target.top;
      assert.ok(apart, `covers the target: ${where}`);
    }
    assert.deepEqual(placeCard(null, card, view), { left: (view.width - 320) / 2, top: (view.height - 190) / 2 });
  }
});
