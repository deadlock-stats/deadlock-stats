import type { Item, ItemStatsRow, ItemValue } from "./api";
import { wilsonLower } from "./wilson.ts";

/**
 * An item's win rate depends heavily on when it was bought and what it cost: whoever can
 * afford a 1600 item in lane or a 6400 item at 20 minutes is usually already winning. Items
 * are therefore compared only with items of the same price bought in the same game phase.
 */
export const PHASES = [
  { id: "early", label: "Lane", range: "0–10 min", min: 0, max: 600 },
  { id: "mid", label: "Mid game", range: "10–25 min", min: 600, max: 1500 },
  { id: "late", label: "Late game", range: "25+ min", min: 1500, max: undefined },
] as const;

export type RatedItem = {
  item: Item;
  wins: number;
  matches: number;
  winRate: number;
  /** Win rate minus the average of same-price items in this phase, in percentage points / 100. */
  delta: number;
  /** Share of this hero's matches in which the item was bought in this phase. */
  pickRate: number;
  avgBuyS: number | null;
  score: number;
};

export type PhaseBuild = {
  phase: (typeof PHASES)[number];
  core: RatedItem[];
  situational: RatedItem[];
  /** Every item bought in this phase, unsorted. */
  rated: RatedItem[];
  average: number;
};

/** A core item is bought in at least this share of the hero's matches. */
const CORE_PICK_RATE = 0.12;
/** Early items from this price on are bought by players who are ahead. */
const AHEAD_MIN_COST = 1600;
/** An item needs this many purchases in a phase to be rated there. */
const PHASE_MIN_MATCHES = 30;
/** A price tier needs this many purchases before its own average is trusted. */
const TIER_MIN_MATCHES = 300;

/** Wins and matches summed per group, e.g. per item price. */
export function totalsBy<R extends { wins: number; matches: number }>(rows: R[], keyOf: (row: R) => number) {
  const totals = new Map<number, { wins: number; matches: number }>();
  for (const r of rows) {
    const key = keyOf(r);
    const t = totals.get(key) ?? { wins: 0, matches: 0 };
    t.wins += r.wins;
    t.matches += r.matches;
    totals.set(key, t);
  }
  return totals;
}

/** The purchases of each item over several groups of them (game phases, heroes), as one row per item. */
export function sumByItem(rows: ItemStatsRow[]): ItemStatsRow[] {
  const items = new Map<number, ItemStatsRow>();
  for (const r of rows) {
    const seen = items.get(r.item_id);
    const matches = (seen?.matches ?? 0) + r.matches;
    const average = (a: number | null | undefined, b: number | null | undefined) =>
      a == null || b == null || matches === 0 ? null : (a * (matches - r.matches) + b * r.matches) / matches;
    items.set(r.item_id, {
      item_id: r.item_id,
      wins: (seen?.wins ?? 0) + r.wins,
      losses: (seen?.losses ?? 0) + r.losses,
      matches,
      avg_buy_time_s: average(seen ? seen.avg_buy_time_s : 0, r.avg_buy_time_s),
      sold: (seen && seen.sold == null) || r.sold == null ? null : (seen?.sold ?? 0) + r.sold,
    });
  }
  return [...items.values()];
}

function rate(rows: ItemStatsRow[], itemById: Map<number, Item>, heroMatches: number) {
  const known = rows.filter((r) => itemById.has(r.item_id) && r.matches > 0);
  const wins = known.reduce((sum, r) => sum + r.wins, 0);
  const total = known.reduce((sum, r) => sum + r.matches, 0);
  const average = total ? wins / total : 0.5;
  const tiers = totalsBy(known, (r) => itemById.get(r.item_id)?.cost ?? 0);
  const tierAverage = (cost: number) => {
    const t = tiers.get(cost);
    return t && t.matches >= TIER_MIN_MATCHES ? t.wins / t.matches : average;
  };
  const rated: RatedItem[] = known.map((r) => {
    const winRate = r.wins / r.matches;
    const base = tierAverage(itemById.get(r.item_id)?.cost ?? 0);
    return {
      item: itemById.get(r.item_id) as Item,
      wins: r.wins,
      matches: r.matches,
      winRate,
      delta: winRate - base,
      pickRate: heroMatches ? r.matches / heroMatches : 0,
      avgBuyS: r.avg_buy_time_s ?? null,
      score: wilsonLower(r.wins, r.matches) - base,
    };
  });
  return { rated, average };
}

/**
 * A difference in win rate pulled toward zero by its sample: with `k` matches it counts half.
 * So a few lucky games don't top a list.
 */
function shrunk(x: { delta: number; matches: number }, k = 300): number {
  return x.delta * (x.matches / (x.matches + k));
}

// Live shows the same build in several places (build, copy button, closest builds, auto load,
// overlay); they all read the same cached response, so its rating is worked out once.
const phaseBuilds = new WeakMap<ItemStatsRow[], { itemById: Map<number, Item>; heroMatches: number; build: PhaseBuild }>();

/** Core and situational items of one phase, rated from its purchases. */
export function phaseBuild(phase: PhaseBuild["phase"], rows: ItemStatsRow[] | undefined, itemById: Map<number, Item>, heroMatches: number): PhaseBuild {
  const hit = rows && phaseBuilds.get(rows);
  if (hit && hit.itemById === itemById && hit.heroMatches === heroMatches) return hit.build;
  const { rated, average } = rate((rows ?? []).filter((r) => r.matches >= PHASE_MIN_MATCHES), itemById, heroMatches);
  const core = rated
    .filter((r) => r.pickRate >= CORE_PICK_RATE)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);
  const coreIds = new Set(core.map((r) => r.item.id));
  const situational = rated
    .filter((r) => !coreIds.has(r.item.id) && r.pickRate >= 0.02 && r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6);
  const build = { phase, core, situational, rated, average };
  if (rows) phaseBuilds.set(rows, { itemById, heroMatches, build });
  return build;
}

export type CounterItem = RatedItem & { baseline: number; bestAgainst: number | null; bestDelta: number };
export type EnemyCounters = { heroId: number; items: { item: Item; delta: number; matches: number }[] };

/** Items that beat this hero's usual win rate with them against the enemies, together and one by one. */
export function selectCounters(
  baseline: ItemStatsRow[],
  perEnemy: { heroId: number; rows: ItemStatsRow[] }[],
  itemById: Map<number, Item>,
  heroMatches: number,
): { counterItems: CounterItem[]; byEnemy: EnemyCounters[] } {
  const base = new Map(baseline.map((r) => [r.item_id, r]));
  const acc = new Map<number, { wins: number; matches: number; weighted: number; best: number | null; bestDelta: number }>();
  const byEnemy: EnemyCounters[] = [];
  for (const { heroId: enemy, rows } of perEnemy) {
    const mine: EnemyCounters["items"] = [];
    for (const row of rows) {
      const b = base.get(row.item_id);
      const item = itemById.get(row.item_id);
      if (!b || b.matches < 100 || !item) continue;
      const delta = row.wins / row.matches - b.wins / b.matches;
      const entry = acc.get(row.item_id) ?? { wins: 0, matches: 0, weighted: 0, best: null, bestDelta: -1 };
      entry.wins += row.wins;
      entry.matches += row.matches;
      entry.weighted += delta * row.matches;
      if (delta > entry.bestDelta && row.matches >= 100) {
        entry.best = enemy;
        entry.bestDelta = delta;
      }
      acc.set(row.item_id, entry);
      if (row.matches >= 150 && delta >= 0.01) mine.push({ item, delta, matches: row.matches });
    }
    byEnemy.push({ heroId: enemy, items: mine.sort((x, y) => shrunk(y) - shrunk(x)).slice(0, 3) });
  }
  const out: CounterItem[] = [];
  for (const [itemId, entry] of acc) {
    const b = base.get(itemId);
    if (!b || entry.matches < 300) continue;
    const delta = entry.weighted / entry.matches;
    const pickRate = heroMatches ? b.matches / heroMatches : 0;
    if (pickRate < 0.02) continue;
    out.push({
      item: itemById.get(itemId) as Item,
      wins: entry.wins,
      matches: entry.matches,
      winRate: entry.wins / entry.matches,
      delta,
      pickRate,
      avgBuyS: b.avg_buy_time_s ?? null,
      score: shrunk({ delta, matches: entry.matches }, 600),
      baseline: b.wins / b.matches,
      bestAgainst: entry.best,
      bestDelta: entry.bestDelta,
    });
  }
  return {
    counterItems: out.filter((r) => r.score > 0.0005).sort((a, b) => b.score - a.score).slice(0, 8),
    byEnemy,
  };
}

export type BuildEntry = {
  item: Item;
  winRate: number;
  /** Purchases behind the numbers; 0 when only the per-enemy delta is known. */
  matches: number;
  /** Win rate gain: over same-price items of the phase for core items, over the item's usual win rate for counters. */
  delta: number;
  avgBuyS: number | null;
  /** Enemies this item does notably well against. */
  against: number[];
  phase?: string;
};

export type RecommendedBuild = {
  lane: BuildEntry[];
  mid: BuildEntry[];
  late: BuildEntry[];
  counter: BuildEntry[];
  /** Items that pay off when bought early, which only a player who is ahead can afford. */
  ahead: BuildEntry[];
  optional: BuildEntry[];
};

export const BUILD_SECTIONS = [
  { id: "lane", label: "Lane", short: "Lane", hint: "0–10 min" },
  { id: "mid", label: "Mid game", short: "Mid", hint: "10–25 min" },
  { id: "late", label: "Late game", short: "Late", hint: "25+ min" },
  { id: "counter", label: "Counter", short: "Counter", hint: "vs this team" },
  { id: "ahead", label: "If ahead", short: "Ahead", hint: "spare souls" },
  { id: "optional", label: "Optional", short: "Extra", hint: "situational" },
] as const;

/**
 * Swaps an item for one of the same price that clearly helps more: the intervals of their values do
 * not overlap. The build stays as expensive, and close calls stay with what players buy anyway.
 * `seen` keeps the old items, so they do not come back as an extra.
 */
function swapForBetter(picked: RatedItem[], phase: PhaseBuild | undefined, values: ItemValue[] | undefined, seen: Set<number>) {
  if (!phase || !values) return picked;
  const valueOf = new Map(values.map((v) => [v.item_id, v]));
  const valued = (rows: RatedItem[]) =>
    rows.flatMap((r) => {
      const value = valueOf.get(r.item.id);
      return value ? [{ r, value }] : [];
    });
  const build = [...picked];
  const candidates = valued(phase.rated.filter((r) => r.pickRate >= CORE_PICK_RATE && !seen.has(r.item.id)));
  for (const better of candidates.sort((a, b) => b.value.wpa_low - a.value.wpa_low)) {
    const [worst] = valued(build.filter((r) => r.item.cost === better.r.item.cost)).sort((a, b) => a.value.wpa - b.value.wpa);
    if (!worst || better.value.wpa_low <= worst.value.wpa_high) continue;
    build[build.indexOf(worst.r)] = better.r;
    seen.add(better.r.item.id);
  }
  return build;
}

/**
 * The build out of the rated phases and counters. Every item appears once, in the first section that
 * takes it. `values` holds the items' values per phase, in the order of `phases`; without them the
 * build is what players buy and win with.
 */
export function selectBuild(
  phases: PhaseBuild[],
  counterItems: CounterItem[],
  byEnemy: EnemyCounters[],
  values: (ItemValue[] | undefined)[] = [],
): RecommendedBuild {
  const against = new Map<number, { enemies: number[]; delta: number; item: Item; matches: number }>();
  for (const e of byEnemy) {
    for (const x of e.items) {
      const entry = against.get(x.item.id) ?? { enemies: [], delta: 0, item: x.item, matches: 0 };
      entry.enemies.push(e.heroId);
      entry.delta = Math.max(entry.delta, x.delta);
      entry.matches = Math.max(entry.matches, x.matches);
      against.set(x.item.id, entry);
    }
  }
  const seen = new Set<number>();
  const entry = (r: RatedItem, phase?: string): BuildEntry => ({
    item: r.item,
    winRate: r.winRate,
    matches: r.matches,
    delta: r.delta,
    avgBuyS: r.avgBuyS,
    against: against.get(r.item.id)?.enemies ?? [],
    phase,
  });
  const take = (rows: RatedItem[], n: number) =>
    rows
      .filter((r) => !seen.has(r.item.id))
      .slice(0, n)
      .map((r) => {
        seen.add(r.item.id);
        return r;
      });
  const [early, mid, late] = phases;
  // The lane is what players actually start with: the most bought early items that do not
  // lose against items of the same price, in the order they are usually bought.
  const starters = (early?.rated ?? [])
    .filter((r) => r.pickRate >= CORE_PICK_RATE && r.delta >= -0.02)
    .sort((a, b) => b.pickRate - a.pickRate);
  const lanePicks = take(starters, 6);
  const midPicks = take(mid?.core ?? [], 6);
  const lateItems = take(late?.core ?? [], 6);
  // The late game stays: there the values did not pick better than the win rate does.
  const laneItems = swapForBetter(lanePicks, early, values[0], seen).sort((a, b) => (a.avgBuyS ?? Infinity) - (b.avgBuyS ?? Infinity));
  const midItems = swapForBetter(midPicks, mid, values[1], seen);

  // Whole-team counters first, then the strongest single-enemy counters.
  const counterEntries: BuildEntry[] = [];
  for (const c of counterItems) {
    if (seen.has(c.item.id)) continue;
    seen.add(c.item.id);
    const enemies = against.get(c.item.id)?.enemies ?? (c.bestAgainst != null ? [c.bestAgainst] : []);
    counterEntries.push({ item: c.item, winRate: c.winRate, matches: c.matches, delta: c.delta, avgBuyS: c.avgBuyS, against: enemies });
  }
  const single = [...against.values()].sort((a, b) => shrunk(b) - shrunk(a));
  for (const s of single) {
    if (counterEntries.length >= 6) break;
    if (seen.has(s.item.id)) continue;
    seen.add(s.item.id);
    counterEntries.push({ item: s.item, winRate: Number.NaN, matches: s.matches, delta: s.delta, avgBuyS: null, against: s.enemies });
  }

  // Bought before 10 minutes, a 1600+ item means the buyer had souls to spare. Those that win
  // more than other early items of their price turn a lead into a win (Trophy Collector).
  const ahead = take(
    (early?.rated ?? [])
      .filter((r) => (r.item.cost ?? 0) >= AHEAD_MIN_COST && r.pickRate >= 0.03 && r.score > 0)
      .sort((a, b) => b.score - a.score),
    3,
  );

  const optional = phases
    .flatMap((p) => p.situational.map((r) => ({ r, phase: p.phase.label })))
    .sort((a, b) => b.r.score - a.r.score)
    .filter(({ r }) => {
      if (seen.has(r.item.id)) return false;
      seen.add(r.item.id);
      return true;
    })
    .slice(0, 4)
    .map(({ r, phase }) => entry(r, phase));

  return {
    lane: laneItems.map((r) => entry(r)),
    mid: midItems.map((r) => entry(r)),
    late: lateItems.map((r) => entry(r)),
    counter: counterEntries.slice(0, 6),
    ahead: ahead.map((r) => entry(r)),
    optional,
  };
}

/** Whether the build has items of its own; counters alone are none to play. */
export function hasItems(build: RecommendedBuild): boolean {
  return build.lane.length + build.mid.length + build.late.length > 0;
}
