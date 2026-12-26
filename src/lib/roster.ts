import type { LiveRoster } from "./api";

/** More players can still come: nobody has given up on the list yet. */
export function rosterPending(live: LiveRoster | null): boolean {
  if (live?.roster?.complete) return false;
  return !live || live.loading || live.nextRetryS != null || live.attempts === 0;
}

/** Seats of a team without a player yet, so a team that is still loading does not look smaller than it is. */
export function openSeats(live: LiveRoster | null, team: number, teamSize: number): number {
  const players = live?.roster?.players ?? [];
  if (players.length === 0 || live?.roster?.complete) return 0;
  return Math.max(0, teamSize - players.filter((p) => p.team === team).length);
}

/**
 * The enemy heroes. The top bar has them first, by name; a hero with a renamed skin ("Spike Spiegel"
 * for Holliday) has no match there, then the roster with its hero ids knows more.
 */
export function enemyTeam(fromNames: number[], fromRoster: number[]): number[] {
  return fromRoster.length > fromNames.length ? fromRoster : fromNames;
}

/** Players split into teams, the local player's team first. */
export function rosterTeams(live: LiveRoster | null, ownAccountId: number | null) {
  const players = live?.roster?.players ?? [];
  const myTeam = players.find((p) => p.accountId === ownAccountId)?.team ?? null;
  const order = myTeam === 1 ? [1, 0] : [0, 1];
  // Hero 0: read from the game before their hero was known.
  const withHero = myTeam == null ? [] : players.filter((p) => p.heroId > 0);
  const allies = withHero.filter((p) => p.team === myTeam).map((p) => p.heroId);
  const enemies = withHero.filter((p) => p.team !== myTeam).map((p) => p.heroId);
  return { players, myTeam, order, allies, enemies };
}
