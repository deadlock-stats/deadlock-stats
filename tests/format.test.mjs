import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiCallError } from "../src/lib/api.ts";
import { errorText } from "../src/lib/format.ts";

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
