import type { LaunchStatus } from "./api";

/** What adding `-condebug` closes; a higher number is more. Closing Deadlock closes Steam as well. */
export const CLOSES = { nothing: 0, steam: 1, game: 2 } as const;
type Closes = (typeof CLOSES)[keyof typeof CLOSES];

/** Whether the setup can add `-condebug`: Steam knows no launch options before Deadlock's first start. */
export const canAddLive = (status: LaunchStatus | null): boolean => status?.options != null && !status.condebug;

export function closes(status: LaunchStatus | null, live: boolean): Closes {
  if (!live || !status || !canAddLive(status)) return CLOSES.nothing;
  return status.gameRunning ? CLOSES.game : status.steamRunning ? CLOSES.steam : CLOSES.nothing;
}
