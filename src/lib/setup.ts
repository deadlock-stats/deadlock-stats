import type { LaunchStatus } from "./api";

/** What adding `-condebug` closes; a higher number is more. Closing Deadlock closes Steam as well. */
export const CLOSES = { nothing: 0, steam: 1, game: 2 } as const;
type Closes = (typeof CLOSES)[keyof typeof CLOSES];

/** Whether the setup can add `-condebug`: Steam knows no launch options before Deadlock's first start. */
export const canAddLive = (status: LaunchStatus | null): boolean => status?.options != null && !status.condebug;

/**
 * Whether the app gets to see matches. A log counts without the option in Steam, because the Deadlock
 * Mod Manager adds it on its own; an old log beside a running game does not.
 */
export const seesMatches = (status: LaunchStatus | null, logExists: boolean): boolean =>
  status?.condebug === true || (logExists && (!status?.gameRunning || status.logging));

export function closes(status: LaunchStatus | null, live: boolean): Closes {
  if (!live || !status || !canAddLive(status)) return CLOSES.nothing;
  return status.gameRunning ? CLOSES.game : status.steamRunning ? CLOSES.steam : CLOSES.nothing;
}
