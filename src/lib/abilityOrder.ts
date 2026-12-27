import type { AbilityTreeNode, Hero, Item } from "./api";
import { MAX_LEVEL, maxOrder } from "./buildOrder";
import { aboutMinutes, wilsonLower } from "./format";

/** After the unlock, the three upgrades cost 1, 2 and 5 ability points. */
const UPGRADE_COST = [1, 2, 5] as const;
const ABILITY_POINTS = 4 * (1 + MAX_LEVEL);
/** A less common pick replaces the most common one only with this many games behind it … */
const ALT_MIN_SHARE = 0.3;
/** … and a win rate lower bound this much higher, at the same point. */
const ALT_MIN_GAIN = 0.01;

export type AbilityStep = {
  ability: Item;
  /** 0 = unlock, 1..3 = upgrade tier. */
  level: number;
  avgTimeS: number | null;
  /** Share of the players at this point who picked this step; null where the data ran out. */
  pickShare: number | null;
};

export type AbilityOrder = {
  /** The hero's four abilities in in-game order (signature1 … signature4). */
  abilities: Item[];
  steps: AbilityStep[];
  /** Abilities by the step at which they get their last upgrade. */
  maxOrder: Item[];
  /** Matches whose order follows every step that has data. */
  matches: number;
};

/** The hero's four abilities, in the order the game shows them. */
export function heroAbilities(hero: Hero, items: Item[]): Item[] {
  const byClass = new Map(items.filter((i) => i.type === "ability").map((i) => [i.class_name, i]));
  return ["signature1", "signature2", "signature3", "signature4"]
    .map((slot) => byClass.get(hero.items?.[slot] ?? ""))
    .filter((i): i is Item => i != null);
}

/**
 * Walks the ability order tree one point at a time and takes the pick most players make
 * there. Comparing whole orders by win rate misleads: only long, mostly won games reach
 * the last points, so rare orders that happen to sit in long games look best. At one
 * point of the tree every pick has reached the same point, so a less common pick may
 * replace the most common one when it has plenty of games and clearly wins more.
 */
export function pickAbilityOrder(nodes: AbilityTreeNode[], abilities: Item[]): AbilityOrder | null {
  if (abilities.length !== 4) return null;
  const abilityById = new Map(abilities.map((a) => [a.id, a]));
  const children = new Map<string, AbilityTreeNode[]>();
  for (const n of nodes) {
    if (n.abilities.length === 0 || n.matches <= 0) continue;
    const parent = n.abilities.slice(0, -1).join(",");
    children.set(parent, [...(children.get(parent) ?? []), n]);
  }

  const level = new Map<number, number>();
  const steps: AbilityStep[] = [];
  const path: number[] = [];
  let matches = 0;
  while (path.length < ABILITY_POINTS) {
    const options = (children.get(path.join(",")) ?? []).filter((n) => {
      const id = n.abilities[n.abilities.length - 1] as number;
      return abilityById.has(id) && (level.get(id) ?? -1) < MAX_LEVEL;
    });
    if (options.length === 0) break;
    options.sort((a, b) => b.matches - a.matches);
    const top = options[0] as AbilityTreeNode;
    const pick = options
      .filter((n) => n !== top && n.matches >= top.matches * ALT_MIN_SHARE)
      .reduce(
        (best, n) => (wilsonLower(n.wins, n.matches) > wilsonLower(best.wins, best.matches) + ALT_MIN_GAIN ? n : best),
        top,
      );
    const total = options.reduce((sum, n) => sum + n.matches, 0);
    const id = pick.abilities[pick.abilities.length - 1] as number;
    const next = (level.get(id) ?? -1) + 1;
    level.set(id, next);
    path.push(id);
    steps.push({
      ability: abilityById.get(id) as Item,
      level: next,
      avgTimeS: pick.avg_upgrade_time_s ?? null,
      pickShare: pick.matches / total,
    });
    matches = pick.matches;
  }
  if (steps.length === 0) return null;

  // Too few games reach the last points: finish the abilities furthest along first.
  while (steps.length < ABILITY_POINTS) {
    const next = [...abilities]
      .filter((a) => (level.get(a.id) ?? -1) < MAX_LEVEL)
      .sort((a, b) => (level.get(b.id) ?? -1) - (level.get(a.id) ?? -1))[0];
    if (!next) break;
    const l = (level.get(next.id) ?? -1) + 1;
    level.set(next.id, l);
    steps.push({ ability: next, level: l, avgTimeS: null, pickShare: null });
  }

  return { abilities, steps, maxOrder: maxOrder(abilities, steps, level), matches };
}

/** The order as the game's build format stores it: an unlock costs an unlock, upgrades 1, 2, 5 points. */
export function abilityCurrencyChanges(order: AbilityOrder) {
  return order.steps.map((s) => ({
    abilityId: s.ability.id,
    currencyType: s.level === 0 ? 2 : 1,
    delta: s.level === 0 ? -1 : -(UPGRADE_COST[s.level - 1] as number),
    annotation: s.avgTimeS != null ? aboutMinutes(s.avgTimeS) : undefined,
  }));
}
