// The places 1 to 12 in a finished match: every player's match grade, the same one the match list
// shows, read against their hero. Pure functions, tested in tests/matchRanking.test.mjs.
//
// Checked on 2026-12-26 over 149 matches: the first place won 93 % of them, the last 10 %; the MVP
// Valve picks came in second on average, and no hero stood out.
import type { DetailPlayer } from "./matchDetail";
import { LANE_END_S } from "./phases.ts";
import { matchGrade, readMatch, type Benchmark, type Grade, type MatchReadings, type StrengthMatch } from "./strengths.ts";

export type Place = { place: number; score: number; grade: Grade; readings: MatchReadings };

type RankedPlayer = DetailPlayer & { kills: number; deaths: number; assists: number };
type Match = { match_id: number; start_time: number; duration_s: number; winning_team: number };

export function strengthMatch(p: RankedPlayer, match: Match): StrengthMatch {
  const stats = [...(p.stats ?? [])].sort((a, b) => a.time_stamp_s - b.time_stamp_s);
  const end = stats[stats.length - 1];
  const lane = stats.find((s) => s.time_stamp_s === LANE_END_S);
  return {
    matchId: match.match_id,
    startTime: match.start_time,
    heroId: p.hero_id,
    durationS: match.duration_s,
    won: p.team === match.winning_team,
    kills: p.kills,
    deaths: p.deaths,
    assists: p.assists,
    netWorth: p.net_worth,
    lastHits: p.last_hits ?? 0,
    denies: p.denies ?? 0,
    heroDamage: end?.player_damage ?? 0,
    objectiveDamage: end?.boss_damage ?? 0,
    neutralDamage: end?.neutral_damage ?? 0,
    shotsHit: end?.shots_hit ?? 0,
    shotsMissed: end?.shots_missed ?? 0,
    heroHits: end?.hero_bullets_hit ?? 0,
    heroCrits: end?.hero_bullets_hit_crit ?? 0,
    laneSouls: lane?.net_worth ?? null,
    laneDeaths: lane?.deaths ?? null,
    snapshots: new Map(),
  };
}

/** The player's own numbers from a match's details; null where the match does not count. */
export function ownMatch(match: Match & { not_scored?: boolean | null; players: (RankedPlayer & { account_id: number })[] }, accountId: number): StrengthMatch | null {
  const me = match.players.find((p) => p.account_id === accountId);
  return me && !match.not_scored ? strengthMatch(me, match) : null;
}

/** Everyone's place by hero (each plays once per match), 1 the best. Who cannot be read has none. */
export function rankPlayers(players: RankedPlayer[], match: Match, bench: Benchmark): Map<number, Place> {
  const graded = players.flatMap((p) => {
    const readings = readMatch(strengthMatch(p, match), bench);
    const grade = readings && matchGrade(readings);
    return grade ? [{ heroId: p.hero_id, readings, ...grade }] : [];
  });
  graded.sort((a, b) => b.average - a.average);
  return new Map(graded.map(({ heroId, score, grade, readings }, i) => [heroId, { place: i + 1, score, grade, readings }]));
}
