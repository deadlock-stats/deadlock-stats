import { useQueries, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { z } from "zod";
import { apiGet, call, leaderboardSchema, query, rankCountSchema, rankedSeasonSchema, rankedTotalsSchema, scoreboardSchema, steamProfileSchema, type PlayerRank } from "./api";
import { ETERNUS_TIER, rankProgress } from "./profileStats";
import { retryLater } from "./retry";
import { accountsOnBoard, boardStart, byPoints, exactStanding, playerTotals, standingOf, type BoardEntry, type Standing } from "./standing";

const HOUR = 60 * 60 * 1000;

/** As Valve splits its boards. */
export const REGIONS = [
  { id: "Europe", label: "Europe" },
  { id: "NAmerica", label: "North America" },
  { id: "SAmerica", label: "South America" },
  { id: "Asia", label: "Asia" },
  { id: "Oceania", label: "Oceania" },
] as const;
export type RegionId = (typeof REGIONS)[number]["id"];

/** The most the API gives. The boards of the smaller regions reach this far down, and it reads the same amount for any length. */
const TOP_PLAYERS = 10_000;
/** On one hero: fewer ranked matches than this say little about the player on it. */
export const MIN_HERO_MATCHES = 20;

/** The current ranked season: points per subrank and per win, and when it began. */
export function useRankedSeason() {
  return useQuery({
    queryKey: ["ranked-seasons"],
    queryFn: () => apiGet("/v1/assets/ranked-seasons", z.array(rankedSeasonSchema)),
    refetchInterval: retryLater,
    staleTime: Infinity,
    select: (seasons) => {
      const now = Date.now() / 1000;
      const season = [...seasons].reverse().find((s) => (s.ranked_type ?? "normal") === "normal" && (s.intervals?.[0]?.start_timestamp ?? 0) <= now);
      return {
        subrankPoints: season?.rank_info?.find((r) => r.sub_rank_xp?.length)?.sub_rank_xp ?? undefined,
        winGrant: season?.base_win_loss_point_grant ?? null,
        start: season?.intervals?.[0]?.start_timestamp ?? null,
      };
    },
  });
}

/** How many players ended their latest ranked match of the season on each badge. */
export function useRankCounts(start: number | null | undefined) {
  return useQuery({
    queryKey: ["rank-counts", start],
    enabled: start != null,
    queryFn: () => apiGet(`/v1/players/rank/distribution${query({ min_unix_timestamp: start })}`, z.array(rankCountSchema)),
    staleTime: HOUR,
    refetchInterval: retryLater,
  });
}

/** Outside the hook, so the sorted list stays the same object between renders. */
const sortByPoints = (players: z.infer<typeof scoreboardSchema>[]) => byPoints(players);

const keptBoardSchema = z.object({ savedAt: z.number(), players: z.array(scoreboardSchema) });

/** The last list from this PC. Null without one, or when it is from before the season. */
async function keptBoard(path: string, seasonStart: number) {
  const kept = keptBoardSchema.nullable().safeParse(await call<unknown>("kept_board", { path }).catch(() => null)).data;
  return kept && kept.savedAt >= seasonStart ? kept : null;
}

/**
 * The best players of the world by rank points, on one hero or on all. The API can take 20 seconds,
 * so the last list from this PC is there until the new one is.
 */
export function useTopPlayers(start: number | null | undefined, heroId: number | null, enabled = true) {
  const from = start == null ? null : boardStart(start, Date.now() / 1000);
  return useQuery({
    queryKey: ["top-players", from, heroId],
    enabled: enabled && from != null,
    queryFn: async ({ client, queryKey }) => {
      const path = `/v1/analytics/scoreboards/players${query({ sort_by: "rank", hero_id: heroId, min_matches: heroId == null ? 1 : MIN_HERO_MATCHES, match_mode: "ranked", min_unix_timestamp: from, limit: TOP_PLAYERS })}`;
      if (client.getQueryData(queryKey) === undefined) {
        const kept = await keptBoard(path, start ?? 0);
        if (kept) client.setQueryData(queryKey, kept.players, { updatedAt: kept.savedAt * 1000 });
      }
      return apiGet(path, z.array(scoreboardSchema));
    },
    select: sortByPoints,
    staleTime: HOUR,
    refetchInterval: retryLater,
  });
}

/** Valve's own board of a region, and the accounts of its players as far as they are certain. */
export function useRegionBoard(region: RegionId | null, world: { account_id: number }[] | undefined, total: number) {
  const board = useQuery({
    queryKey: ["region-board", region],
    enabled: region != null,
    queryFn: async (): Promise<BoardEntry[]> => {
      const { entries } = await apiGet(`/v1/leaderboard/${region}`, leaderboardSchema);
      return entries.map((e, i) => ({ place: e.rank ?? i + 1, name: e.account_name ?? null, accountIds: e.possible_account_ids, heroIds: e.top_hero_ids }));
    },
    staleTime: 10 * 60 * 1000,
    refetchInterval: retryLater,
  });
  const accounts = useMemo(() => (board.data && world ? accountsOnBoard(world.map((p) => p.account_id), board.data, total) : null), [board.data, world, total]);
  return { ...board, accounts };
}

/** Season totals in ranked matches, one request per group of players, so a longer list only asks for the new ones. */
export function useRankedTotals(groups: number[][], start: number | null | undefined, heroId: number | null) {
  return useQueries({
    queries: groups.map((ids) => ({
      queryKey: ["ranked-totals", ids.join(","), start, heroId],
      enabled: start != null && ids.length > 0,
      queryFn: () =>
        apiGet(`/v1/players/hero-stats${query({ account_ids: ids.join(","), match_mode: "ranked", hero_ids: heroId, min_unix_timestamp: start })}`, z.array(rankedTotalsSchema)),
      staleTime: HOUR,
      refetchInterval: retryLater,
    })),
    combine: (results) => ({ totals: playerTotals(results.flatMap((r) => r.data ?? [])), isPending: results.some((r) => r.isLoading), error: results.find((r) => r.error && !r.data)?.error ?? null }),
  });
}

/** Names and pictures, grouped like the totals. */
export function useNames(groups: number[][]) {
  return useQueries({
    queries: groups.map((ids) => ({
      queryKey: ["steam-profile", [...ids].sort((a, b) => a - b).join(",")],
      enabled: ids.length > 0,
      queryFn: () => apiGet(`/v1/players/steam${query({ account_ids: [...ids].sort((a, b) => a - b).join(",") })}`, z.array(steamProfileSchema)),
      staleTime: HOUR,
    })),
    combine: (results) => new Map(results.flatMap((r) => r.data ?? []).map((p) => [p.account_id, p])),
  });
}

/** The place of one player in the world. Null without a ranked match this season; `pending` while it loads. */
export function useStanding(accountId: number | null, rank: PlayerRank | undefined): { standing: Standing | null; pending: boolean } {
  const season = useRankedSeason();
  const start = season.data?.start;
  const badge = rank?.badge ?? 0;
  const thisSeason = badge > 0 && start != null && (rank?.last_match?.start_time ?? 0) >= start;
  const counts = useRankCounts(thisSeason ? start : null);
  // Eternus has no points per subrank, but all of it fits in the list of the best.
  const eternus = badge >= ETERNUS_TIER * 10;
  const top = useTopPlayers(start, null, thisSeason && eternus);
  const standing = useMemo(() => {
    if (!thisSeason || !counts.data) return null;
    const listed = eternus ? top.data?.find((p) => p.account_id === accountId) : undefined;
    if (listed) return exactStanding(counts.data, listed.rank);
    const points = rankProgress(badge, rank?.last_match, season.data?.subrankPoints);
    return standingOf(counts.data, badge, points ? points.into / points.size : undefined);
  }, [thisSeason, eternus, counts.data, top.data, accountId, badge, rank, season.data]);
  return { standing, pending: thisSeason && (counts.isPending || (eternus && top.isPending)) };
}
