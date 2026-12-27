// Only type imports: Node's test runner loads this file directly (tests/abilityOrder.test.mjs).
import type { AbilityOrder, AbilityStep } from "./abilityOrder";
import type { Item } from "./api";

/** Unlock, then three upgrades. */
export const MAX_LEVEL = 3;

/**
 * A published build's ability order (the game's currency changes: currency 2 unlocks an
 * ability, currency 1 spends ability points on its next upgrade). Refunds and abilities of
 * another hero are skipped. Null when the build has no order.
 */
export function orderFromCurrencyChanges(
  changes: { abilityId: number; currencyType: number; delta: number }[],
  abilities: Item[],
): AbilityOrder | null {
  if (abilities.length !== 4) return null;
  const abilityById = new Map(abilities.map((a) => [a.id, a]));
  const level = new Map<number, number>();
  const steps: AbilityStep[] = [];
  for (const c of changes) {
    const ability = abilityById.get(c.abilityId);
    if (!ability || c.delta >= 0) continue;
    const current = level.get(c.abilityId) ?? -1;
    // An unlock of an unlocked ability adds nothing; points before the unlock count as the unlock.
    if (c.currencyType === 2 && current >= 0) continue;
    const next = current + 1;
    if (next > MAX_LEVEL) continue;
    level.set(c.abilityId, next);
    steps.push({ ability, level: next, avgTimeS: null, pickShare: null });
  }
  if (steps.length === 0) return null;
  return { abilities, steps, maxOrder: maxOrder(abilities, steps, level), matches: 0 };
}

/** Maxed abilities by when they were maxed, then the rest by how far they got. */
export function maxOrder(abilities: Item[], steps: AbilityStep[], level: Map<number, number>): Item[] {
  const maxedAt = new Map<number, number>();
  steps.forEach((s, i) => {
    if (s.level === MAX_LEVEL) maxedAt.set(s.ability.id, i);
  });
  const rank = (a: Item) => maxedAt.get(a.id) ?? 100 - (level.get(a.id) ?? 0);
  return [...abilities].sort((a, b) => rank(a) - rank(b));
}
