import { ApiCallError, type ApiError } from "./api.ts";

// Kept, because making a formatter is slow and the tables format hundreds of numbers per render.
const WHOLE = new Intl.NumberFormat("en-US");
const COMPACT = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

/** A rate from 0 to 1 as a percentage: `0.523` → `52.3%`. */
export function percent(rate: number, digits = 1): string {
  return `${(rate * 100).toFixed(digits)}%`;
}

/** A difference of rates in percentage points, signed, ASCII only (it ends up in build codes). */
export function signedPoints(delta: number, digits = 1): string {
  return `${delta >= 0 ? "+" : ""}${(delta * 100).toFixed(digits)}`;
}

/** A whole count with thousands separators: `12345` → `12,345`. */
export function count(n: number): string {
  return WHOLE.format(n);
}

/** A number in the way it is read: souls whole, kills with one decimal, accuracy as a share. */
export function formatNumber(kind: "whole" | "tenth" | "share", n: number): string {
  return kind === "share" ? `${(n * 100).toFixed(1)}%` : kind === "tenth" ? n.toFixed(1) : count(Math.round(n));
}

/** Kills plus assists per death. */
export function kda(s: { kills: number; deaths: number; assists: number }, digits = 2): string {
  return ((s.kills + s.assists) / Math.max(1, s.deaths)).toFixed(digits);
}

/** A rough time in whole minutes: `437` → `~7 min`. */
export function aboutMinutes(seconds: number): string {
  return `~${Math.max(1, Math.round(seconds / 60))} min`;
}

export function compact(n: number): string {
  return COMPACT.format(n);
}

export function duration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function timeAgo(unixSeconds: number): string {
  const diff = Date.now() / 1000 - unixSeconds;
  if (diff < 3600) return `${Math.max(1, Math.round(diff / 60))} min ago`;
  if (diff < 86400) return `${Math.round(diff / 3600)} h ago`;
  const days = Math.round(diff / 86400);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

/** "14:32", with the day in front when it was not today: "Dec 27, 14:32". */
export function clock(ms: number, now = Date.now()): string {
  const at = new Date(ms);
  const time = at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return at.toDateString() === new Date(now).toDateString() ? time : `${at.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${time}`;
}

export { wilsonLower } from "./wilson.ts";

export function errorText(error: unknown): string {
  if (error instanceof ApiCallError) {
    if (error.status === 429) return `Too many requests. Try again ${error.retryAfterS ? `in ${error.retryAfterS} s` : "in a moment"}.`;
    if (error.status && error.status >= 500) return "deadlock-api.com is not answering.";
    const prefix = error.status ? `HTTP ${error.status}: ` : "";
    const retry = error.retryAfterS ? ` (retry possible in ${error.retryAfterS} s)` : "";
    return `${prefix}${error.message}${retry}`;
  }
  if (error instanceof Error) return error.message;
  return isApiError(error) ? errorText(new ApiCallError(error)) : String(error);
}

/** An error inside an event from the Rust side is a plain object. */
function isApiError(error: unknown): error is ApiError {
  return typeof error === "object" && error !== null && "message" in error && typeof error.message === "string";
}
