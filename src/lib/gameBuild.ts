import { useMemo } from "react";
import type { Hero } from "./api";
import { useHeroById } from "./assets";
import { buildCode, gameBuildName, type GameBuild, type GameBuildCategory } from "./buildCode";
import { abilityCurrencyChanges, useAbilityOrder, useImbueTargets, useRecommendedBuild, type AbilityOrder, type ImbueTarget } from "./builds";
import { hasItems, type BuildEntry, type RecommendedBuild } from "./buildSelection";
import type { Filters } from "./filters";
import { aboutMinutes, percent, signedPoints } from "./format";

/** Names our build for a hero against a team, so every window knows which build went into the game. */
export function ownBuildId(heroId: number, enemyIds: number[], filters: Filters): string {
  return `own ${heroId} vs ${[...enemyIds].sort((a, b) => a - b).join(",")} ${filters.days}d ${filters.minBadge ?? ""}-${filters.maxBadge ?? ""}`;
}

const winRate = (rate: number) => `${percent(rate)} WR`;
const minutes = (s: number | null) => (s == null ? null : aboutMinutes(s));
const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");

/** The height of a 340 wide group in the shop: four items to a row, and room for two rows at least. */
const groupHeight = (items: number) => 44 + 120 * Math.max(2, Math.ceil(items / 4));

/** The recommendation as an in-game build, with the numbers as item notes. */
function toGameBuild(
  build: RecommendedBuild,
  hero: Hero,
  enemyIds: number[],
  heroById: Map<number, Hero>,
  abilityOrder?: AbilityOrder | null,
  imbue: Map<number, ImbueTarget> = new Map(),
): GameBuild {
  const mod = (e: BuildEntry, annotation: string) => ({ abilityId: e.item.id, annotation, imbueAbilityId: imbue.get(e.item.id)?.ability.id });
  const names = (ids: number[]) => ids.map((id) => heroById.get(id)?.name).filter(Boolean).join(", ");
  const core = (name: string, entries: BuildEntry[]): GameBuildCategory => ({
    name,
    width: 340,
    height: groupHeight(entries.length),
    mods: entries.map((e) => mod(e, join(minutes(e.avgBuyS), winRate(e.winRate), e.against.length ? `strong vs ${names(e.against)}` : null))),
  });
  const categories: GameBuildCategory[] = [
    core("#Citadel_HeroBuilds_Lane", build.lane),
    core("#Citadel_HeroBuilds_MidGame", build.mid),
    core("#Citadel_HeroBuilds_LateGame", build.late),
    {
      name: "Counter",
      width: 520,
      height: 164,
      mods: build.counter.map((e) =>
        mod(e, `${signedPoints(e.delta)} pts${e.against.length ? ` vs ${names(e.against)}` : ""}`),
      ),
    },
    {
      name: "If ahead",
      width: 520,
      height: 164,
      optional: true,
      mods: build.ahead.map((e) => mod(e, join("buy early with spare souls", minutes(e.avgBuyS), winRate(e.winRate)))),
    },
    {
      name: "Optional",
      width: 520,
      height: 164,
      optional: true,
      mods: build.optional.map((e) => mod(e, join(e.phase, winRate(e.winRate)))),
    },
  ].filter((c) => c.mods.length > 0);
  const enemyNames = names(enemyIds);
  return {
    heroId: hero.id,
    // Only the hero: the game keeps the first name when the build loader overwrites the build.
    name: gameBuildName(hero),
    description: enemyNames
      ? `Made by Deadlock Stats against ${enemyNames}. Counter: items that win more often than usual against them.`
      : "Made by Deadlock Stats from recent match statistics.",
    categories,
    abilityOrder: abilityOrder ? abilityCurrencyChanges(abilityOrder) : undefined,
  };
}

/**
 * The recommended build as the text of the game's "paste build" button. `code` is null until
 * the build, ability order and imbue targets are loaded, and stays null when the hero has too few
 * matches for a build. Counter items may still be pending.
 */
export function useGameBuildCode(heroId: number, enemyIds: number[], filters: Filters) {
  const heroById = useHeroById();
  const { build, countersPending, countersError } = useRecommendedBuild(heroId, enemyIds, filters);
  const abilities = useAbilityOrder(heroId, filters);
  const imbue = useImbueTargets(heroId, filters);
  const hero = heroById.get(heroId);
  const ready = build != null && hasItems(build) && hero != null && !abilities.isPending && !imbue.isPending;
  const code = useMemo(
    () => (ready ? buildCode(toGameBuild(build, hero, enemyIds, heroById, abilities.order, imbue.targets)) : null),
    [ready, build, hero, enemyIds, heroById, abilities.order, imbue.targets],
  );
  return { build, code, countersPending, countersError };
}
