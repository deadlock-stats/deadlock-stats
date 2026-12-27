import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { z } from "zod";
import { apiGet, heroSchema, itemSchema, mapSchema, rankSchema, type Hero, type Item, type Rank } from "./api";
import { retryLater } from "./retry";

const DAY = 24 * 60 * 60 * 1000;

// Module level, so TanStack Query does not run it again on every render. Sorted by name for every picker.
// `in_development` does not count: the API still sets it for heroes that are out, such as Violet and Baba.
const playableHeroes = (heroes: Hero[]) =>
  heroes
    .filter((h) => h.player_selectable !== false && !h.disabled)
    .sort((a, b) => a.name.localeCompare(b.name));

export function useHeroes() {
  return useQuery({
    queryKey: ["assets", "heroes"],
    queryFn: () => apiGet("/v1/assets/heroes?only_active=true", z.array(heroSchema)),
    refetchInterval: retryLater,
    staleTime: DAY,
    select: playableHeroes,
  });
}

export function useItems() {
  return useQuery({
    queryKey: ["assets", "items"],
    queryFn: () => apiGet("/v1/assets/items", z.array(itemSchema)),
    refetchInterval: retryLater,
    staleTime: DAY,
  });
}

export function useRanks() {
  return useQuery({
    queryKey: ["assets", "ranks"],
    queryFn: () => apiGet("/v1/assets/ranks", z.array(rankSchema)),
    staleTime: DAY,
  });
}

export function useMap() {
  return useQuery({
    queryKey: ["assets", "map"],
    queryFn: () => apiGet("/v1/assets/map", mapSchema),
    staleTime: DAY,
  });
}

export function indexById<T extends { id: number }>(rows: T[] | undefined): Map<number, T> {
  return new Map((rows ?? []).map((row) => [row.id, row]));
}

const NO_ITEMS = new Map<number, Item>();
const shopIndexes = new WeakMap<Item[], Map<number, Item>>();

/** The shop items by id, built once per item list however many hooks ask for it. */
export function shopItemIndex(items: Item[] | undefined): Map<number, Item> {
  if (!items) return NO_ITEMS;
  let index = shopIndexes.get(items);
  if (!index) {
    index = indexById(shopItems(items));
    shopIndexes.set(items, index);
  }
  return index;
}

/** The playable heroes by id. */
export function useHeroById(): Map<number, Hero> {
  const heroes = useHeroes();
  return useMemo(() => indexById(heroes.data), [heroes.data]);
}

/** The hero the local player plays, from the codename in console.log. */
export function useCurrentHero(game: { heroKey: string | null } | null): Hero | undefined {
  const heroes = useHeroes();
  return useMemo(() => heroByCodename(heroes.data, game?.heroKey ?? null), [heroes.data, game?.heroKey]);
}

/**
 * The hero for a codename from console.log. The log names the hero's model folder
 * (`models/heroes_wip/geist/…`), which is often the class name without `hero_` (`inferno`), sometimes
 * with a suffix (`kelvin_v2`), and for some heroes a different word (Lady Geist is `hero_ghost`).
 */
export function heroByCodename(heroes: Hero[] | undefined, key: string | null): Hero | undefined {
  if (!heroes || !key) return undefined;
  const { byClass, byFolder, byName } = lookupOf(heroes);
  const parts = key.toLowerCase().split("_");
  for (let i = parts.length; i > 0; i--) {
    const name = parts.slice(0, i).join("_");
    const hero = byClass.get(`hero_${name}`) ?? byFolder.get(name);
    if (hero) return hero;
  }
  return byName.get(key.toLowerCase());
}

type HeroLookup = { byClass: Map<string, Hero>; byFolder: Map<string, Hero>; byName: Map<string, Hero> };
const lookups = new WeakMap<Hero[], HeroLookup>();

/** Class name, model folder and display name maps, built once per hero list. */
function lookupOf(heroes: Hero[]): HeroLookup {
  let lookup = lookups.get(heroes);
  if (!lookup) {
    lookup = { byClass: new Map(), byFolder: new Map(), byName: new Map() };
    for (const h of heroes) {
      lookup.byClass.set(h.class_name.toLowerCase(), h);
      lookup.byName.set(h.name.toLowerCase(), h);
      const folder = modelFolder(h);
      if (folder) lookup.byFolder.set(folder, h);
    }
    lookups.set(heroes, lookup);
  }
  return lookup;
}

/**
 * The hero for a name as the game shows it ("Grey Talon", "GREY TALON"). Names from the mod's
 * enemy line may list alternatives ("Skyrunner|Celeste", from a translation that fits two heroes);
 * the first one among the playable heroes wins.
 */
export function heroByName(heroes: Hero[] | undefined, name: string): Hero | undefined {
  if (!heroes) return undefined;
  const { byName } = lookupOf(heroes);
  for (const option of name.split("|")) {
    const hero = byName.get(option.trim().toLowerCase());
    if (hero) return hero;
  }
  return undefined;
}

/** The hero's model folder, from the path of its hero select model: `geist` for Lady Geist. */
function modelFolder(hero: Hero): string | null {
  const url = hero.models?.hero_select ?? "";
  return /\/models\/heroes(?:_wip|_staging)?\/(\w+)\//.exec(url)?.[1]?.toLowerCase() ?? null;
}

/** Badges encode tier and subrank: 116 = tier 11, subrank 6; subrank 0 stands for the whole tier. */
export function badgeParts(badge: number | null | undefined): { tier: number; subrank: number } | null {
  if (badge == null || badge <= 0) return null;
  return { tier: Math.floor(badge / 10), subrank: badge % 10 };
}

export const rankNameOf = (ranks: Rank[] | undefined, tier: number | null) =>
  tier == null ? "all ranks" : (ranks?.find((r) => r.tier === tier)?.name ?? "this rank");

export function rankLabel(ranks: Rank[] | undefined, badge: number | null | undefined): string {
  const parts = badgeParts(badge);
  if (!parts) return "Unranked";
  const rank = ranks?.find((r) => r.tier === parts.tier);
  const name = rank?.name ?? `Tier ${parts.tier}`;
  return parts.subrank ? `${name} ${parts.subrank}` : name;
}

export function rankImage(ranks: Rank[] | undefined, badge: number | null | undefined): string | undefined {
  const parts = badgeParts(badge);
  if (!parts) return undefined;
  const images = ranks?.find((r) => r.tier === parts.tier)?.images;
  return images?.[`small_subrank${parts.subrank}`] ?? images?.small ?? images?.large;
}

export function shopItems(items: Item[] | undefined): Item[] {
  return (items ?? []).filter((i) => i.type === "upgrade" && i.shopable);
}
