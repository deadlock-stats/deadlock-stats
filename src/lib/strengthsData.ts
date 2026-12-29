import { useQueries, useQuery, type UseQueryResult } from "@tanstack/react-query";
import { useMemo } from "react";
import { z } from "zod";
import { ApiCallError, apiGet, deathMatchSchema, heroMetricsSchema, heroPerformancePointSchema, performancePointSchema, playerRankSchema, query, statMatchSchema, type MatchInfo, type StatMatch } from "./api";
import { badgeParts } from "./assets";
import { ownMatch, rankPlayers, type Place } from "./matchRanking";
import { MIN_MATCH_S } from "./matchLength";
import type { ModeFilter } from "./profileStats";
import { REGULAR_MODE } from "./replay";
import { MIN_CURVE_SAMPLES, rankCurve } from "./souls";
import { LANE_END_S } from "./phases";
import { readMatch, type Benchmark, type MatchReadings, type Snapshot, type StrengthMatch } from "./strengths";
import { fetchMatch } from "./recordingData";
import { loadingError } from "./retry";

const DAY_S = 24 * 60 * 60;
const HOUR_MS = 60 * 60 * 1000;
/** Twice the longest stretch the chart offers, so it always has the matches before it to compare. */
const MATCHES = 100;
const COLUMNS = [
  "hero_id",
  "team",
  "net_worth",
  "last_hits",
  "denies",
  "stats.time_stamp_s",
  "stats.net_worth",
  "stats.deaths",
  "stats.player_damage",
  "stats.boss_damage",
  "stats.neutral_damage",
  "stats.shots_hit",
  "stats.shots_missed",
  "stats.hero_bullets_hit",
  "stats.hero_bullets_hit_crit",
].join(",");

function toStrengthMatch(m: StatMatch, accountId: number): StrengthMatch | null {
  const me = m.players.find((p) => p.account_id === accountId);
  // Matches someone left early do not count in the game either.
  if (!me || m.not_scored) return null;
  const last = (list: number[] | null | undefined) => list?.[list.length - 1] ?? 0;
  const at9 = me.stats_time_stamp_s?.indexOf(LANE_END_S) ?? -1;
  return {
    matchId: m.match_id,
    startTime: Date.parse(`${m.start_time.replace(" ", "T")}Z`) / 1000,
    heroId: me.hero_id,
    durationS: m.duration_s,
    won: m.winning_team ? m.winning_team === me.team : null,
    kills: me.kills,
    deaths: me.deaths,
    assists: me.assists,
    netWorth: me.net_worth,
    lastHits: me.last_hits,
    denies: me.denies,
    heroDamage: last(me.stats_player_damage),
    objectiveDamage: last(me.stats_boss_damage),
    neutralDamage: last(me.stats_neutral_damage),
    shotsHit: last(me.stats_shots_hit),
    shotsMissed: last(me.stats_shots_missed),
    heroHits: last(me.stats_hero_bullets_hit),
    heroCrits: last(me.stats_hero_bullets_hit_crit),
    laneSouls: me.stats_net_worth?.[at9] ?? null,
    laneDeaths: me.stats_deaths?.[at9] ?? null,
    snapshots: new Map(
      (me.stats_time_stamp_s ?? []).flatMap((t, i): [number, Snapshot][] => {
        const [souls, damage, objectives, deaths] = [me.stats_net_worth, me.stats_player_damage, me.stats_boss_damage, me.stats_deaths].map((list) => list?.[i]);
        return souls == null || damage == null || objectives == null || deaths == null ? [] : [[t, { souls, damage, objectives, deaths }]];
      }),
    ),
  };
}

/** The player's newest full 6v6 matches with the numbers the strengths chart reads, newest first. */
export function useStatMatches(accountId: number, mode: ModeFilter) {
  return useQuery({
    queryKey: ["stat-matches", accountId, mode.params.match_mode ?? ""],
    enabled: mode.id !== "brawl",
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      const path = `/v1/matches/metadata${query({
        account_ids: accountId,
        only_filtered_players: "true",
        include_info: "true",
        include_player_kda: "true",
        extra_player_columns: COLUMNS,
        game_mode: "normal",
        match_mode: mode.params.match_mode,
        min_duration_s: MIN_MATCH_S,
        order_by: "match_id",
        order_direction: "desc",
        limit: MATCHES,
      })}`;
      try {
        const matches = await apiGet(path, z.array(statMatchSchema));
        return matches.map((m) => toStrengthMatch(m, accountId)).filter((m): m is StrengthMatch => m != null);
      } catch (error) {
        // 404: no stored match for this player.
        if (error instanceof ApiCallError && error.status === 404) return [];
        throw error;
      }
    },
  });
}

/** How many matches the deaths page looks at. */
export const DEATH_MATCHES = 20;

/** The player's newest full 6v6 matches with where everyone died, newest first. */
export function useDeathMatches(accountId: number, mode: ModeFilter) {
  return useQuery({
    queryKey: ["death-matches", accountId, mode.params.match_mode ?? ""],
    enabled: mode.id !== "brawl",
    staleTime: 10 * 60 * 1000,
    queryFn: async () => {
      try {
        return await apiGet(
          `/v1/matches/metadata${query({
            account_ids: accountId,
            include_info: "true",
            include_player_death_details: "true",
            extra_player_columns: "hero_id,team,player_slot,assigned_lane",
            game_mode: "normal",
            match_mode: mode.params.match_mode,
            min_duration_s: MIN_MATCH_S,
            order_by: "match_id",
            order_direction: "desc",
            limit: DEATH_MATCHES,
          })}`,
          z.array(deathMatchSchema),
        );
      } catch (error) {
        // 404: no stored match for this player.
        if (error instanceof ApiCallError && error.status === 404) return [];
        throw error;
      }
    },
  });
}

/** Whole days keep the path the same until midnight, so the answer comes from the cache. */
const today = () => Math.floor(Date.now() / 1000 / DAY_S) * DAY_S;
const tierBadges = (tier: number | null) => (tier == null ? {} : { min_average_badge: tier * 10 + 1, max_average_badge: tier * 10 + 6 });

/**
 * Averages at the game's snapshot times for a rank (a tier, or null for all ranks). One to two days
 * hold tens of thousands of players; two weeks take the API too long.
 */
export function usePerformanceCurve(tier: number | null, enabled = true) {
  return useQuery({
    queryKey: ["performance-curve", tier],
    enabled,
    staleTime: HOUR_MS,
    queryFn: () =>
      apiGet(
        `/v1/analytics/player-performance-curve${query({ resolution: 0, min_unix_timestamp: today() - DAY_S, ...tierBadges(tier) })}`,
        z.array(performancePointSchema),
      ),
  });
}

/** Averages over a match on one hero at a rank, for the live grade: six days hold thousands of players. */
export function useHeroCurve(heroId: number | null, tier: number | null, enabled: boolean) {
  return useQuery({
    queryKey: ["hero-curve", heroId, tier],
    enabled: enabled && heroId != null,
    staleTime: HOUR_MS,
    queryFn: () =>
      apiGet(
        `/v1/analytics/player-performance-curve${query({ resolution: 0, min_unix_timestamp: today() - 6 * DAY_S, hero_ids: heroId ?? undefined, ...tierBadges(tier) })}`,
        z.array(heroPerformancePointSchema),
      ),
    select: (points) => points.filter((p) => p.samples >= MIN_CURVE_SAMPLES).sort((a, b) => a.game_time - b.game_time),
  });
}

/** The usual souls over a match at a rank, ready for `soulsAt`. */
export function useSoulsCurve(tier: number | null, enabled = true) {
  const curve = usePerformanceCurve(tier, enabled);
  const data = useMemo(() => rankCurve(curve.data ?? []), [curve.data]);
  return { data, error: loadingError(curve), isPending: curve.isPending };
}

/** The usual totals at each snapshot at a rank, all heroes together. */
export function useRankSnapshots(tier: number | null, enabled = true) {
  const curve = usePerformanceCurve(tier, enabled);
  const data = useMemo(
    () =>
      new Map<number, Snapshot>(
        (curve.data ?? [])
          .filter((p) => p.samples >= MIN_CURVE_SAMPLES)
          .map((p) => [p.game_time, { souls: p.net_worth_avg, damage: p.player_damage_avg, objectives: p.boss_damage_avg, deaths: p.deaths_avg }]),
      ),
    [curve.data],
  );
  return { data, error: loadingError(curve), isPending: curve.isPending };
}

type HeroMetrics = z.infer<typeof heroMetricsSchema>;
/** Everything or nothing: a grade must not move while the rest loads. */
const allHeroes = (answers: UseQueryResult<HeroMetrics[]>[]) => ({
  data: answers.every((a) => a.data) ? new Map(answers.flatMap((a) => a.data ?? []).map((h) => [h.heroId, h.metrics])) : null,
  error: loadingError(...answers),
  isPending: answers.some((a) => a.isPending),
});

/**
 * What is usual at a rank on the given heroes. One request per hero: together they are there sooner
 * than one answer for all, and every profile and match at this rank uses them again.
 */
function useBenchmark(heroIds: number[], tier: number | null) {
  const ids = [...new Set(heroIds)].sort((a, b) => a - b);
  const curve = usePerformanceCurve(tier, ids.length > 0);
  const heroes = useQueries({
    queries: ids.map((id) => ({
      queryKey: ["strengths-benchmark", tier, id],
      staleTime: HOUR_MS,
      queryFn: () =>
        apiGet(
          `/v1/analytics/player-stats/metrics${query({ bucket: "hero", hero_ids: id, min_unix_timestamp: today() - (tier == null ? 7 : 14) * DAY_S, ...tierBadges(tier) })}`,
          z.array(heroMetricsSchema),
        ),
    })),
    combine: allHeroes,
  });
  const data = useMemo<Benchmark | null>(() => {
    if (!heroes.data || !curve.data) return null;
    const lane = curve.data.find((p) => p.game_time === LANE_END_S && p.samples >= MIN_CURVE_SAMPLES);
    return {
      heroes: heroes.data,
      lane: lane
        ? { souls: { avg: lane.net_worth_avg, std: lane.net_worth_std }, deaths: { avg: lane.deaths_avg, std: lane.deaths_std } }
        : null,
    };
  }, [heroes.data, curve.data]);
  return { data, error: heroes.error ?? loadingError(curve), isPending: heroes.isPending || curve.isPending };
}

/** `matches` belong to `readings`, one by one. */
export type ReadingsState = { readings: MatchReadings[]; matches: StrengthMatch[]; pending: boolean; error: unknown };

const NONE: number[] = [];
const loaded = (answers: { data?: StrengthMatch | null }[]) => answers.flatMap((a) => a.data ?? []);

/**
 * The player's matches read against a rank, newest first. `justPlayed`: ids of matches with details
 * that the list of `useStatMatches` can miss for a while; they are read from those details.
 */
export function useReadings(accountId: number, mode: ModeFilter, tier: number | null, ready: boolean, justPlayed = NONE): ReadingsState {
  const matches = useStatMatches(accountId, mode);
  const listed = matches.data;
  const newer = useQueries({
    queries: justPlayed
      .filter((id) => listed?.every((m) => m.matchId !== id))
      .map((id) => ({
        queryKey: ["own-match", id, accountId],
        staleTime: Infinity,
        // Keeps only the player's numbers: a whole match is half a megabyte.
        queryFn: async () => ownMatch((await fetchMatch(id)).match_info, accountId),
      })),
    combine: loaded,
  });
  const all = useMemo(() => listed && [...newer, ...listed], [newer, listed]);
  const heroIds = useMemo(() => (all ?? []).map((m) => m.heroId), [all]);
  const bench = useBenchmark(ready ? heroIds : [], tier);
  const { readings, read } = useMemo(() => {
    const b = bench.data;
    const both = b
      ? (all ?? []).flatMap((match) => {
          const reading = readMatch(match, b);
          return reading ? [{ reading, match }] : [];
        })
      : [];
    return { readings: both.map((x) => x.reading), read: both.map((x) => x.match) };
  }, [all, bench.data]);
  const error = loadingError(matches) ?? bench.error;
  const empty = all?.length === 0;
  return { readings, matches: read, error, pending: mode.id !== "brawl" && !error && !empty && (matches.isPending || bench.isPending) };
}

/** Everyone's place in a match by hero, read against the rank of `accountId` like that player's match list. */
export function useMatchRanking(match: MatchInfo | null, accountId: number): { places: Map<number, Place>; tier: number | null; pending: boolean } {
  // Street Brawl has other numbers, and a match that ended too soon says nothing.
  const ranked = match?.game_mode === REGULAR_MODE && match.duration_s >= MIN_MATCH_S ? match : null;
  const rank = useQuery({
    queryKey: ["rank", accountId],
    enabled: ranked != null,
    queryFn: () => apiGet(`/v1/players/${accountId}/rank`, playerRankSchema),
  });
  const tier = badgeParts(rank.data?.badge)?.tier || null;
  const ready = ranked != null && !rank.isPending;
  const bench = useBenchmark(ready ? ranked.players.map((p) => p.hero_id) : [], tier);
  const places = useMemo(() => (ranked && bench.data ? rankPlayers(ranked.players, ranked, bench.data) : new Map<number, Place>()), [ranked, bench.data]);
  return { places, tier, pending: ranked != null && !bench.data && !bench.error };
}
