import type { EndPlayer, LocalMatch, MatchEnd } from "./api";
import type { LeadPoint } from "./matchDetail";

/** Souls read from later on do not show how the match began: the app was started in the middle of it. */
const LEAD_FROM_S = 180;

export const isBrawl = (match: LocalMatch) => match.matchMode === "StreetBrawl";

export const ownEnd = (end: MatchEnd | null | undefined): EndPlayer | undefined => end?.players.find((p) => p.side === "own");

/** The own team first, each with the most souls on top. */
export function endTeams(end: MatchEnd): [EndPlayer[], EndPlayer[]] {
  const bySouls = (list: EndPlayer[]) => list.sort((a, b) => (b.souls ?? 0) - (a.souls ?? 0));
  return [bySouls(end.players.filter((p) => p.side !== "enemy")), bySouls(end.players.filter((p) => p.side === "enemy"))];
}

/** A team's kills; null while someone's are missing. */
export const teamKills = (team: EndPlayer[]): number | null => team.reduce<number | null>((sum, p) => (sum == null || p.kills == null ? null : sum + p.kills), 0);

/** The own team's souls lead, minute by minute; empty without the match's beginning. */
export function endLead({ clockS, players, souls }: MatchEnd): LeadPoint[] {
  if (!souls[0] || souls[0].clockS > LEAD_FROM_S) return [];
  const points = souls.map((s): LeadPoint => ({ time: s.clockS, souls: [s.own, s.enemy], lead: s.own - s.enemy }));
  const sum = (enemy: boolean) => players.filter((p) => (p.side === "enemy") === enemy).reduce((a, p) => a + (p.souls ?? 0), 0);
  const last: LeadPoint = { time: clockS, souls: [sum(false), sum(true)], lead: sum(false) - sum(true) };
  const complete = players.every((p) => p.souls != null) && clockS > points[points.length - 1]!.time;
  return [{ time: 0, souls: [0, 0], lead: 0 }, ...points, ...(complete ? [last] : [])];
}
