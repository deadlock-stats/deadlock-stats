import type { Item, ItemPair, ItemStatsRow } from "./api";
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

/** A core item is bought in at least this share of the matches played with the rest of the core. */
const CORE_SHARE = 0.4;
/** Below this share of all the hero's matches nothing is core, however well it goes with the rest. */
const CORE_MIN_PICK_RATE = 0.25;
/** An item is common in a phase from this share of the hero's matches on. */
const COMMON_PICK_RATE = 0.12;
/** A phase with fewer core items than this is filled up with the next most bought ones. */
const PHASE_ITEMS = 5;
/** Those are bought in at least this share of the hero's matches: few, as many matches end before the late game. */
const FILL_PICK_RATE = 0.05;
/** Pairs bought together less often than this are not in the statistics (`min_matches`). */
export const PAIR_MIN_MATCHES = 500;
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

/** The most bought and the situational items of one phase, rated from its purchases. */
export function phaseBuild(phase: PhaseBuild["phase"], rows: ItemStatsRow[] | undefined, itemById: Map<number, Item>, heroMatches: number): PhaseBuild {
  const hit = rows && phaseBuilds.get(rows);
  if (hit && hit.itemById === itemById && hit.heroMatches === heroMatches) return hit.build;
  const { rated, average } = rate((rows ?? []).filter((r) => r.matches >= PHASE_MIN_MATCHES), itemById, heroMatches);
  const core = rated
    .filter((r) => r.pickRate >= COMMON_PICK_RATE)
    .sort((a, b) => b.pickRate - a.pickRate)
    .slice(0, 8);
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
 * The items a hero is played with, sorted into the phase they are mostly bought in. Going by how often
 * items are bought, not by win rate: what nearly everyone buys wins about as often as the hero does, so
 * a ranking by win rate drops exactly these. Heroes with two playstyles get the more common one: an
 * item has to be bought together with the ones already picked. Phases with few core items are filled up
 * with the next most bought ones that go with the core and do not lose against their price.
 */
function mainItems(phases: PhaseBuild[], pairs: ItemPair[] | undefined): RatedItem[][] {
  const bought = new Map<number, { id: number; matches: number; share: number; phase: number; most: number }>();
  phases.forEach((p, phase) => {
    for (const r of p.rated) {
      const b = bought.get(r.item.id) ?? { id: r.item.id, matches: 0, share: 0, phase, most: 0 };
      b.matches += r.matches;
      b.share += r.pickRate;
      if (r.matches > b.most) {
        b.most = r.matches;
        b.phase = phase;
      }
      bought.set(r.item.id, b);
    }
  });
  const byShare = [...bought.values()].sort((a, b) => b.share - a.share);

  const together = new Map<number, Map<number, number>>();
  // With few matches most pairs are missing, which would look like items nobody combines.
  if (pairs && (byShare[0]?.matches ?? 0) >= 10 * PAIR_MIN_MATCHES) {
    for (const { item_ids, matches } of pairs) {
      const [a, b] = item_ids;
      if (a == null || b == null) continue;
      for (const [x, y] of [[a, b], [b, a]] as const) together.set(x, (together.get(x) ?? new Map<number, number>()).set(y, matches));
    }
  }
  const core: typeof byShare = [];
  /** In how many of the matches with a core item this one is bought as well. */
  const shareWithCore = (x: { id: number; share: number }) => {
    const total = core.reduce((sum, c) => sum + c.matches, 0);
    if (together.size === 0 || total === 0) return x.share;
    return core.reduce((sum, c) => sum + (together.get(x.id)?.get(c.id) ?? 0), 0) / total;
  };
  for (const b of byShare) if (b.share >= CORE_MIN_PICK_RATE && shareWithCore(b) >= CORE_SHARE) core.push(b);

  const coreIds = new Set(core.map((c) => c.id));
  return phases.map((p, phase) => {
    const mine = p.rated.filter((r) => bought.get(r.item.id)?.phase === phase);
    const items = mine.filter((r) => coreIds.has(r.item.id));
    const fill = mine
      .filter((r) => {
        const b = bought.get(r.item.id);
        return b && !coreIds.has(b.id) && r.pickRate >= FILL_PICK_RATE && r.delta >= -0.02 && shareWithCore(b) >= b.share;
      })
      .sort((a, b) => b.pickRate - a.pickRate)
      .slice(0, Math.max(0, PHASE_ITEMS - items.length));
    return [...items, ...fill].sort((a, b) => (a.avgBuyS ?? Infinity) - (b.avgBuyS ?? Infinity));
  });
}

/**
 * The build out of the rated phases and counters. Every item appears once, in the first section that
 * takes it. `pairs` says how often items are bought together; without it only each item's own share
 * counts.
 */
export function selectBuild(
  phases: PhaseBuild[],
  counterItems: CounterItem[],
  byEnemy: EnemyCounters[],
  pairs?: ItemPair[],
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
  const [lane = [], mid = [], late = []] = mainItems(phases, pairs);
  for (const r of [...lane, ...mid, ...late]) seen.add(r.item.id);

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
    (phases[0]?.rated ?? [])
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
    lane: lane.map((r) => entry(r)),
    mid: mid.map((r) => entry(r)),
    late: late.map((r) => entry(r)),
    counter: counterEntries.slice(0, 6),
    ahead: ahead.map((r) => entry(r)),
    optional,
  };
}

/** Whether the build has items of its own; counters alone are none to play. */
export function hasItems(build: RecommendedBuild): boolean {
  return build.lane.length + build.mid.length + build.late.length > 0;
}
