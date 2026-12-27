import { ApiCallError } from "./api.ts";

/** The API asked to wait, or its proxy gave up: the Rust side blocks the request until then (api.rs). */
const hasToWait = (status: number) => status === 429 || status === 503 || status === 504;

/** One more try at once, for errors that may be gone a moment later. */
export function retryNow(failures: number, error: unknown): boolean {
  if (failures >= 1) return false;
  const status = error instanceof ApiCallError ? error.status : null;
  return status == null || (status >= 500 && !hasToWait(status));
}

/** For `refetchInterval`: how long to wait before a failed request is tried again, false when that would not help. */
export function retryLater({ state }: { state: { error: Error | null } }): number | false {
  const { error } = state;
  if (!(error instanceof ApiCallError) || (error.status != null && error.status < 500 && !hasToWait(error.status))) return false;
  return (Math.max(error.retryAfterS ?? 60, 30) + 1) * 1000;
}
