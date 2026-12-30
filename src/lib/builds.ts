import { useQueries, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { z } from "zod";
import {
  type BuildSearch,
  abilityTreeNodeSchema,
  apiGet,
  buildSearchSchema,
  call,
  heroBuildStatsSchema,
  itemValueSchema,
  itemStatsRowSchema,
  query,
  type Item,
  type ItemStatsRow,
} from "./api";
import { heroAbilities, pickAbilityOrder } from "./abilityOrder";
import { shopItemIndex, useHeroes, useItems } from "./assets";
import { phaseBuild, PHASES, selectBuild, selectCounters, sumByItem, type PhaseBuild, type RecommendedBuild } from "./buildSelection";
import { countersPath, defaultFilters, filterParams, heroStatsPath, sinceDays, synergiesPath, useCounters, useHeroStats, useSynergies, type Filters } from "./filters";
import { wilsonLower } from "./format";
import { loadingError, retryLater } from "./retry";

type Phase = (typeof PHASES)[number];
type Params = Record<string, string | number | undefined>;
const itemStatsPath = (params: Params) => `/v1/analytics/item-stats${query(params)}`;
/** Down to a single purchase, so the phases add up to all there were (`sumByItem`). */
const phasePath = (heroId: number, phase: Phase, filters: Filters) =>
  itemStatsPath({ ...filterParams(filters), hero_id: heroId, min_bought_at_s: phase.min || undefined, max_bought_at_s: phase.max, min_matches: 1 });
const valuesPath = (heroId: number, phase: Phase, filters: Filters) =>
  `/v1/analytics/item-wpa-stats${query({ ...filterParams(filters), hero_ids: heroId, min_bought_at_s: phase.min || undefined, max_bought_at_s: phase.max })}`;
const abilityTreePath = (heroId: number, filters: Filters) => `/v1/analytics/ability-order-tree${query({ ...filterParams(filters), hero_id: heroId, min_matches: 100 })}`;
const imbuePath = (heroId: number, filters: Filters) => itemStatsPath({ ...filterParams(filters), hero_id: heroId, bucket: "imbued_ability", min_matches: 20 });

/** The phases whose items have values. */
const VALUED_PHASES = PHASES.slice(0, 2);

export function itemStats(params: Params) {
  return apiGet(itemStatsPath(params), z.array(itemStatsRowSchema));
}

/**
 * Loads the builds of these heroes ahead of time, so a match does not wait for them. All but the
 * counters: they depend on the enemy team.
 */
export function usePreloadedBuilds(heroIds: number[], enabled: boolean) {
  const heroes = heroIds.join();
  useEffect(() => {
    if (!enabled || !heroes) return;
    const ofHero = (id: number) => [
      ...PHASES.map((phase) => phasePath(id, phase, defaultFilters)),
      ...VALUED_PHASES.map((phase) => valuesPath(id, phase, defaultFilters)),
      abilityTreePath(id, defaultFilters),
      imbuePath(id, defaultFilters),
    ];
    const shared = [heroStatsPath(defaultFilters), countersPath(defaultFilters), synergiesPath(defaultFilters)];
    void call("preload", { paths: [...shared, ...heroes.split(",").flatMap((id) => ofHero(Number(id)))] }).catch(() => {});
  }, [heroes, enabled]);
}

/** What players buy on one hero, per game phase. */
function usePhaseRows(heroId: number | null, filters: Filters) {
  return useQueries({
    queries: PHASES.map((phase) => ({
      queryKey: ["item-phase", heroId, phase.id, filters],
      enabled: heroId != null,
      queryFn: () => apiGet(phasePath(heroId ?? 0, phase, filters), z.array(itemStatsRowSchema)),
      refetchInterval: retryLater,
    })),
  });
}

/** Core and situational items per game phase for one hero. */
export function usePhaseBuild(heroId: number | null, filters: Filters) {
  const items = useItems();
  const itemById = shopItemIndex(items.data);
  const heroStats = useHeroStats(filters);
  const heroMatches = heroStats.data?.find((r) => r.hero_id === heroId)?.matches ?? 0;

  const results = usePhaseRows(heroId, filters);

  const phases: PhaseBuild[] = useMemo(
    () => PHASES.map((phase, i) => phaseBuild(phase, results[i]?.data, itemById, heroMatches)),
    [results.map((r) => r.dataUpdatedAt).join(), itemById, heroMatches],
  );

  return {
    phases,
    isPending: heroId != null && (items.isPending || heroStats.isPending || results.some((r) => r.isPending)),
    error: loadingError(items, heroStats, ...results),
  };
}

/** A build has to be in the game before the first purchase, so it does not wait longer for the values. */
const VALUES_WAIT_MS = 20_000;

/**
 * What the items add to the chance to win, for the lane and the mid game. The API calls this
 * experimental: when it fails or takes too long, the build does without for as long as it is shown,
 * so items do not change under the player's eyes.
 */
function useItemValues(heroId: number | null, filters: Filters) {
  const results = useQueries({
    queries: VALUED_PHASES.map((phase) => ({
      queryKey: ["item-values", heroId, phase.id, filters],
      enabled: heroId != null,
      retry: false,
      retryOnMount: false,
      queryFn: () =>
        Promise.race([
          apiGet(valuesPath(heroId ?? 0, phase, filters), z.array(itemValueSchema)),
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("The item values took too long.")), VALUES_WAIT_MS)),
        ]),
    })),
  });
  const values = useMemo(() => results.map((r) => r.data), [results.map((r) => r.dataUpdatedAt).join()]);
  return { values, isPending: heroId != null && results.some((r) => r.isPending) };
}

/**
 * Items that win more often than usual when these enemies are on the other team. One
 * request per enemy: the API's "any of these enemies" filter would match nearly every
 * game once five or six heroes are selected.
 */
export function useCounterItems(heroId: number | null, enemyIds: number[], filters: Filters) {
  const items = useItems();
  const itemById = shopItemIndex(items.data);
  const heroStats = useHeroStats(filters);
  const heroMatches = heroStats.data?.find((r) => r.hero_id === heroId)?.matches ?? 0;
  const enemies = [...new Set(enemyIds)].sort((a, b) => a - b);

  // The phases together are every purchase on the hero: what each item usually wins.
  const phases = usePhaseRows(heroId, filters);
  const perEnemy = useQueries({
    queries: enemies.map((enemy) => ({
      queryKey: ["item-vs", heroId, enemy, filters],
      enabled: heroId != null,
      queryFn: () =>
        itemStats({ ...filterParams(filters), hero_id: heroId ?? undefined, enemy_hero_ids: enemy, min_matches: 20 }),
      refetchInterval: retryLater,
    })),
  });

  const { counterItems, byEnemy } = useMemo(() => {
    const bought = phases.flatMap((p) => (p.data ? [p.data] : []));
    if (bought.length < PHASES.length || enemies.length === 0) return { counterItems: [], byEnemy: [] };
    return selectCounters(sumByItem(bought.flat()), enemies.map((heroId, i) => ({ heroId, rows: perEnemy[i]?.data ?? [] })), itemById, heroMatches);
  }, [phases.map((r) => r.dataUpdatedAt).join(), perEnemy.map((r) => r.dataUpdatedAt).join(), itemById, heroMatches, enemies.join()]);

  return {
    counterItems,
    byEnemy,
    isPending: heroId != null && enemies.length > 0 && [...phases, ...perEnemy].some((r) => r.isPending),
    error: loadingError(...phases, ...perEnemy),
  };
}

/** Win rate of `heroId` against each enemy and with each ally. */
export function useMatchups(heroId: number | null, enemyIds: number[], allyIds: number[], filters: Filters) {
  const counters = useCounters(filters);
  const synergies = useSynergies(filters);
  const vs = useMemo(
    () =>
      enemyIds.map((enemy) => {
        const row = counters.data?.find((r) => r.hero_id === heroId && r.enemy_hero_id === enemy);
        return { heroId: enemy, winRate: row ? row.wins / row.matches_played : null, matches: row?.matches_played ?? 0 };
      }),
    [counters.data, heroId, enemyIds],
  );
  const with_ = useMemo(
    () =>
      allyIds
        .filter((ally) => ally !== heroId)
        .map((ally) => {
          const row = synergies.data?.find(
            (r) => (r.hero_id1 === heroId && r.hero_id2 === ally) || (r.hero_id2 === heroId && r.hero_id1 === ally),
          );
          return { heroId: ally, winRate: row ? row.wins / row.matches_played : null, matches: row?.matches_played ?? 0 };
        }),
    [synergies.data, heroId, allyIds],
  );
  return { vs, with: with_, isPending: counters.isPending || synergies.isPending };
}

export type CommunityBuildCategory = {
  name: string;
  description: string;
  optional: boolean;
  mods: { itemId: number; annotation: string; imbueId: number | null }[];
};

export type CommunityBuild = {
  id: number;
  name: string;
  /** False while only the statistics are there: the build itself still loads, failed (`error`) or is gone. */
  loaded: boolean;
  error: Error | null;
  wins: number;
  matches: number;
  players: number;
  itemIds: number[];
  description: string;
  version: number | null;
  updatedAt: number | null;
  favorites: number | null;
  categories: CommunityBuildCategory[];
  /** The build's ability order as the game stores it (see `orderFromCurrencyChanges`). */
  abilityChanges: { abilityId: number; currencyType: number; delta: number }[];
};

/** Average badge of both teams from which a match counts as high elo: Phantom 1. */
export const HIGH_ELO_BADGE = 91;

/** Items and skill order of a published build. */
function contents(build: BuildSearch["hero_build"] | undefined): Pick<CommunityBuild, "categories" | "abilityChanges"> {
  return {
    categories: (build?.details?.mod_categories ?? []).map((c) => ({
      name: c.name?.trim() ?? "",
      description: c.description?.trim() ?? "",
      optional: c.optional === true,
      mods: (c.mods ?? []).map((m) => ({ itemId: m.ability_id, annotation: m.annotation?.trim() ?? "", imbueId: m.imbue_target_ability_id ?? null })),
    })),
    abilityChanges: (build?.details?.ability_order?.currency_changes ?? []).map((c) => ({ abilityId: c.ability_id, currencyType: c.currency_type, delta: c.delta })),
  };
}

/**
 * The most successful in-game builds for a hero, with their names and items. With
 * `highElo`, only matches from Phantom up count; there are fewer of those, so the window
 * is 30 days instead of 14 and a build needs fewer matches.
 */
export function useCommunityBuilds(heroId: number | null, highElo = false) {
  const stats = useQuery({
    queryKey: ["hero-build-stats", heroId, highElo],
    enabled: heroId != null,
    queryFn: () =>
      apiGet(
        `/v1/analytics/hero-build-stats${query({
          hero_ids: heroId ?? undefined,
          min_matches: highElo ? 100 : 300,
          min_unix_timestamp: sinceDays(highElo ? 30 : 14),
          min_average_badge: highElo ? HIGH_ELO_BADGE : undefined,
        })}`,
        z.array(heroBuildStatsSchema),
      ),
  });
  const top = useMemo(
    () =>
      (stats.data ?? [])
        .filter((r) => r.hero_id === heroId)
        .map((r) => ({ ...r, score: wilsonLower(r.wins, r.matches) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 5),
    [stats.data, heroId],
  );
  const details = useQueries({
    queries: top.map((r) => ({
      queryKey: ["build", r.hero_build_id],
      queryFn: () =>
        apiGet(`/v1/builds${query({ build_id: r.hero_build_id, only_latest: "true" })}`, z.array(buildSearchSchema)),
      staleTime: 60 * 60 * 1000,
    })),
  });
  const builds: CommunityBuild[] = top.map((r, i) => {
    const entry = details[i]?.data?.[0];
    const build = entry?.hero_build;
    const { categories, abilityChanges } = contents(build);
    const itemIds = categories.flatMap((c) => c.mods.map((m) => m.itemId));
    return {
      id: r.hero_build_id,
      name: build?.name?.trim() || `Build ${r.hero_build_id}`,
      loaded: build != null,
      error: details[i] ? loadingError(details[i]) : null,
      wins: r.wins,
      matches: r.matches,
      players: r.players ?? 0,
      itemIds: [...new Set(itemIds)],
      description: build?.description?.trim() ?? "",
      version: build?.version ?? null,
      updatedAt: build?.last_updated_timestamp ?? null,
      favorites: entry?.num_favorites ?? null,
      categories,
      abilityChanges,
    };
  });
  return {
    builds,
    isPending: heroId != null && stats.isPending,
    detailsPending: details.some((d) => d.isPending),
    error: loadingError(stats),
  };
}

/**
 * One build for a hero against a specific enemy team: core items per phase, items that do
 * better than usual against these enemies, and situational picks. Every item appears once.
 */
export function useRecommendedBuild(heroId: number | null, enemyIds: number[], filters: Filters) {
  const build = usePhaseBuild(heroId, filters);
  const { values, isPending: valuesPending } = useItemValues(heroId, filters);
  const counter = useCounterItems(heroId, enemyIds, filters);

  const rec: RecommendedBuild | null = useMemo(() => {
    if (heroId == null || build.isPending || build.error || valuesPending) return null;
    return selectBuild(build.phases, counter.counterItems, counter.byEnemy, values);
  }, [heroId, build.phases, build.isPending, build.error, values, valuesPending, counter.counterItems, counter.byEnemy]);

  return {
    /** Null while it loads and when its items could not be loaded (`error`). */
    build: rec,
    error: build.error,
    countersPending: counter.isPending,
    countersError: counter.error,
  };
}

export type ClosestBuild = {
  id: number;
  name: string;
  /** 0..1: how well the published build covers the recommendation. */
  match: number;
  weeklyFavorites: number | null;
  winRate: number | null;
  matches: number;
  categories: CommunityBuildCategory[];
  abilityChanges: CommunityBuild["abilityChanges"];
  missing: number[];
};

const SECTION_WEIGHT: Record<keyof RecommendedBuild, number> = { lane: 1, mid: 1, late: 1, counter: 1.5, ahead: 0.5, optional: 0.5 };

/**
 * Deadlock keeps builds on Valve's servers, and writing one needs a Steam login. Instead the
 * app looks for the published build that comes closest to the recommendation; the player
 * then picks it in game by its ID.
 */
export function useClosestBuilds(heroId: number | null, rec: RecommendedBuild | null) {
  const search = useQuery({
    queryKey: ["builds-search", heroId],
    enabled: heroId != null,
    queryFn: () =>
      apiGet(
        `/v1/builds${query({
          hero_id: heroId ?? undefined,
          only_latest: "true",
          sort_by: "weekly_favorites",
          limit: 100,
          min_unix_timestamp: sinceDays(60),
        })}`,
        z.array(buildSearchSchema),
      ),
  });
  const stats = useQuery({
    queryKey: ["hero-build-stats-all", heroId],
    enabled: heroId != null,
    queryFn: () =>
      apiGet(
        `/v1/analytics/hero-build-stats${query({ hero_ids: heroId ?? undefined, min_matches: 50, min_unix_timestamp: sinceDays(30) })}`,
        z.array(heroBuildStatsSchema),
      ),
  });

  const closest: ClosestBuild[] = useMemo(() => {
    if (!rec || !search.data) return [];
    const weights = new Map<number, number>();
    for (const key of Object.keys(SECTION_WEIGHT) as (keyof RecommendedBuild)[]) {
      for (const e of rec[key]) weights.set(e.item.id, SECTION_WEIGHT[key]);
    }
    const total = [...weights.values()].reduce((a, b) => a + b, 0);
    if (total === 0) return [];
    const statById = new Map((stats.data ?? []).map((r) => [r.hero_build_id, r]));
    return search.data
      .map((b) => {
        const hb = b.hero_build;
        const { categories, abilityChanges } = contents(hb);
        const items = new Set(categories.flatMap((c) => c.mods.map((m) => m.itemId)));
        let covered = 0;
        let hits = 0;
        for (const [id, w] of weights) {
          if (items.has(id)) {
            covered += w;
            hits += 1;
          }
        }
        const recall = covered / total;
        const precision = items.size ? hits / items.size : 0;
        const match = recall + precision ? (2 * recall * precision) / (recall + precision) : 0;
        const stat = statById.get(hb.hero_build_id);
        return {
          id: hb.hero_build_id,
          name: hb.name?.trim() || `Build ${hb.hero_build_id}`,
          match,
          weeklyFavorites: b.num_weekly_favorites ?? null,
          winRate: stat && stat.matches ? stat.wins / stat.matches : null,
          matches: stat?.matches ?? 0,
          categories: categories.filter((c) => c.mods.length > 0),
          abilityChanges,
          missing: [...weights.entries()].filter(([id, w]) => w >= 1 && !items.has(id)).map(([id]) => id),
        };
      })
      .filter((b) => b.match > 0)
      .map((b) => {
        // Prefer builds that have proven themselves: a few points of fit for a win rate
        // that holds up over many matches, a small malus for untested ones.
        const stat = statById.get(b.id);
        const proven = stat && stat.matches >= 300 ? (wilsonLower(stat.wins, stat.matches) - 0.5) * 2 : -0.02;
        return { ...b, rank: b.match + proven };
      })
      .sort((a, b) => b.rank - a.rank)
      .slice(0, 3)
      .map(({ rank: _rank, ...b }) => b);
  }, [rec, search.data, stats.data]);

  return { closest, isPending: heroId != null && search.isPending, error: loadingError(search) };
}

export type { AbilityOrder, AbilityStep } from "./abilityOrder";
export { abilityCurrencyChanges } from "./abilityOrder";

/**
 * Recommended ability order for a hero; see `pickAbilityOrder` for how the tree is walked.
 */
export function useAbilityOrder(heroId: number | null, filters: Filters) {
  const heroes = useHeroes();
  const items = useItems();
  const tree = useQuery({
    queryKey: ["ability-tree", heroId, filters],
    enabled: heroId != null,
    queryFn: () => apiGet(abilityTreePath(heroId ?? 0, filters), z.array(abilityTreeNodeSchema)),
  });

  const order = useMemo(() => {
    const hero = heroes.data?.find((h) => h.id === heroId);
    if (!hero || !items.data || !tree.data) return null;
    return pickAbilityOrder(tree.data, heroAbilities(hero, items.data));
  }, [heroes.data, items.data, tree.data, heroId]);

  return { order, isPending: heroId != null && tree.isPending, error: loadingError(tree) };
}

export type ImbueTarget = { ability: Item; share: number };

/**
 * Which ability players bind items like Quicksilver Reload to. The most common target per
 * item: these items are built around one ability, and players settle on it quickly.
 */
export function useImbueTargets(heroId: number | null, filters: Filters) {
  const heroes = useHeroes();
  const items = useItems();
  const stats = useQuery({
    queryKey: ["item-imbue", heroId, filters],
    enabled: heroId != null,
    queryFn: () => apiGet(imbuePath(heroId ?? 0, filters), z.array(itemStatsRowSchema)),
  });

  const targets = useMemo(() => {
    const result = new Map<number, ImbueTarget>();
    const hero = heroes.data?.find((h) => h.id === heroId);
    if (!hero || !items.data || !stats.data) return result;
    const abilityById = new Map(heroAbilities(hero, items.data).map((a) => [a.id, a]));
    const byItem = new Map<number, ItemStatsRow[]>();
    for (const r of stats.data) {
      if (r.bucket == null || !abilityById.has(r.bucket) || r.matches <= 0) continue;
      byItem.set(r.item_id, [...(byItem.get(r.item_id) ?? []), r]);
    }
    for (const [itemId, rows] of byItem) {
      const total = rows.reduce((sum, r) => sum + r.matches, 0);
      const top = [...rows].sort((a, b) => b.matches - a.matches)[0] as ItemStatsRow;
      result.set(itemId, {
        ability: abilityById.get(top.bucket as number) as Item,
        share: top.matches / total,
      });
    }
    return result;
  }, [heroes.data, items.data, stats.data, heroId]);

  return { targets, isPending: heroId != null && stats.isPending };
}
