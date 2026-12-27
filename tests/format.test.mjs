import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiCallError } from "../src/lib/api.ts";
import { clock, errorText } from "../src/lib/format.ts";

test("an error reads the same from a request and from an event, where it is a plain object", () => {
  for (const error of [
    { status: null, message: "The match never started" },
    { status: 429, message: "busy", retryAfterS: 40 },
    { status: 503, message: "down" },
  ]) {
    assert.equal(errorText(error), errorText(new ApiCallError(error)));
  }
  assert.equal(errorText({ status: null, message: "The match never started" }), "The match never started");
});

test("a time from another day names the day", () => {
  const now = new Date(2026, 11, 28, 9, 0).getTime();
  assert.equal(clock(new Date(2026, 11, 28, 0, 5).getTime(), now), "00:05");
  assert.equal(clock(new Date(2026, 11, 27, 23, 55).getTime(), now), "Dec 27, 23:55");
});
