import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiCallError } from "../src/lib/api.ts";
import { loadingError, retryLater, retryNow } from "../src/lib/retry.ts";

const failed = (status, retryAfterS) => new ApiCallError({ status, message: "", retryAfterS });
const wait = (error) => retryLater({ state: { error } });

test("a request the API wants to wait is not repeated at once", () => {
  for (const status of [429, 503, 504]) assert.equal(retryNow(0, failed(status, 120)), false);
  assert.equal(retryNow(0, failed(404)), false);
  assert.equal(retryNow(0, failed(502)), true);
  assert.equal(retryNow(0, failed(null)), true, "no network");
  assert.equal(retryNow(1, failed(502)), false);
});

test("it is repeated once the wait is over, and never without an error", () => {
  assert.equal(wait(failed(504, 120)), 121_000);
  assert.ok(wait(failed(504)) >= 30_000, "the Rust side blocks 30 s without Retry-After");
  assert.ok(wait(failed(429, 1)) >= 30_000);
  assert.equal(wait(null), false);
  assert.equal(wait(failed(400)), false);
  assert.equal(wait(new Error("Unexpected response")), false);
});

test("a refresh that failed keeps what was loaded, only a first load that failed is an error", () => {
  const error = failed(429, 60);
  const fine = { isLoadingError: false, error: null };
  assert.equal(loadingError(fine, { isLoadingError: false, error }), null);
  assert.equal(loadingError(fine, { isLoadingError: true, error }), error);
});
