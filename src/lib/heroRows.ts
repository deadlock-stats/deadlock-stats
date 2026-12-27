import { useMemo } from "react";
import type { TierId } from "../components/TierBoard";
import type { Hero } from "./api";
import { useHeroById, useHeroes } from "./assets";
import { useHeroStats, type Filters } from "./filters";
import { wilsonLower } from "./format";
import { loadingError } from "./retry";

/** Hero tiers by the lower bound of the win rate. */
export const HERO_TIERS: { id: TierId; min: number; hint: string }[] = [
  { id: "S", min: 0.53, hint: "53%+" },
  { id: "A", min: 0.515, hint: "51.5%+" },
  { id: "B", min: 0.5, hint: "50%+" },
  { id: "C", min: 0.485, hint: "48.5%+" },
  { id: "D", min: 0.47, hint: "47%+" },
  { id: "F", min: -1, hint: "below" },
];

export type HeroRow = { hero: Hero; tier: TierId; winRate: number; matches: number; pickRate: number; score: number };

/** Every hero's tier, win rate and pick rate, best first. */
export function useHeroRows(filters: Filters): { rows: HeroRow[]; isPending: boolean; error: Error | null } {
  const heroes = useHeroes();
  const heroById = useHeroById();
  const stats = useHeroStats(filters);
  const rows = useMemo(() => {
    const known = (stats.data ?? []).flatMap((r) => {
      const hero = heroById.get(r.hero_id);
      return hero && r.matches > 0 ? [{ hero, wins: r.wins, matches: r.matches }] : [];
    });
    // Twelve players per match.
    const matches = known.reduce((sum, r) => sum + r.matches, 0) / 12;
    return known
      .map((r): HeroRow => {
        const score = wilsonLower(r.wins, r.matches);
        const tier = HERO_TIERS.find((t) => score >= t.min)?.id ?? "F";
        return { hero: r.hero, tier, winRate: r.wins / r.matches, matches: r.matches, pickRate: r.matches / matches, score };
      })
      .sort((a, b) => b.score - a.score);
  }, [stats.data, heroById]);
  return { rows, isPending: stats.isPending || heroes.isPending, error: loadingError(stats, heroes) };
}
