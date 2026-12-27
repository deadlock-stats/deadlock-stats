// Where a player stands among everyone with a ranked match this season, and which region a player of
// the world list belongs to. Pure functions, tested in tests/standing.test.mjs.

/** Players per badge, from `/v1/players/rank/distribution`. */
export type RankCount = { badge: number; players: number };

export type Standing = {
  place: number;
  total: number;
  /** Share of players at this place or above, 0..1. */
  top: number;
  /** Read from the list of the best players; else estimated from the points within the subrank. */
  exact: boolean;
};

/**
 * The place from the badge: everyone in a higher badge, and of the own badge the part above.
 * `into` is how far the player is through the subrank, 0..1; without it the middle counts.
 */
export function standingOf(counts: RankCount[], badge: number, into = 0.5): Standing | null {
  const own = counts.find((c) => c.badge === badge)?.players ?? 0;
  const total = counts.reduce((sum, c) => sum + c.players, 0);
  if (!own) return null;
  const above = counts.reduce((sum, c) => sum + (c.badge > badge ? c.players : 0), 0);
  const place = above + Math.max(1, Math.round((1 - Math.min(1, Math.max(0, into))) * own));
  return { place, total, top: place / total, exact: false };
}

/** A known place among all ranked players. */
export function exactStanding(counts: RankCount[], place: number): Standing | null {
  const total = counts.reduce((sum, c) => sum + c.players, 0);
  return total >= place ? { place, total, top: place / total, exact: true } : null;
}

const DAY_S = 24 * 60 * 60;
/** Over a whole season the API runs into its time limit. Within this many days nearly everyone on Valve's boards has played. */
export const BOARD_DAYS = 30;

/** From when matches count for the list of the best. A full day, so the API can answer everyone from its cache. */
export function boardStart(seasonStart: number, now: number): number {
  return Math.max(seasonStart, (Math.floor(now / DAY_S) - BOARD_DAYS) * DAY_S);
}

/** "Top 22.5%", with two digits below 1%, where a tenth is a lot of places. */
export function topText({ top }: Standing): string {
  const percent = top * 100;
  return `Top ${percent < 0.01 ? "0.01" : percent.toFixed(percent < 1 ? 2 : 1)}%`;
}

/** "#137", or "≈ #133,000": an estimate shows no more digits than it is good for. */
export function placeText({ place, exact }: Standing): string {
  if (exact) return `#${place.toLocaleString("en-US")}`;
  const step = 10 ** Math.max(0, Math.floor(Math.log10(place)) - 2);
  return `≈ #${(Math.round(place / step) * step).toLocaleString("en-US")}`;
}

/**
 * Players by rank points, places renumbered. The API sorts by subrank first, which in Eternus lags
 * behind the points; Valve's boards go by the points. `now` has newer points for some of them: a
 * list for one hero has those of the last match on that hero.
 */
export function byPoints<T extends { account_id: number; rank: number; value: number }>(players: T[], now: T[] = []): T[] {
  const current = new Map(now.map((p) => [p.account_id, p]));
  return players
    .map((p) => current.get(p.account_id) ?? p)
    .sort((a, b) => b.value - a.value)
    .map((p, i) => ({ ...p, rank: i + 1 }));
}

/** A line of Valve's board for one region: a name and every account that has ever used it. */
export type BoardEntry = { place: number; name: string | null; accountIds: number[]; heroIds: number[] };

/** How likely a namesake may be at most for an account that stands out of order. */
const MAX_CHANCE = 0.05;

/**
 * Finds the accounts behind the names of a region's board. Names are not unique, but both lists go by
 * the same points: a real match keeps the order of the world list, a namesake breaks it. So of all
 * accounts with a fitting name, the longest run in the right order counts.
 *
 * A player whose last matches the API does not have yet stands out of order. Their account still
 * counts when it is the only one of that name in the world list and a namesake up there is unlikely:
 * of `total` ranked players, few are that good. Place on the board → account.
 */
export function accountsOnBoard(world: number[], board: BoardEntry[], total = 0): Map<number, number> {
  const placeOf = new Map<number, number>();
  for (const entry of board) for (const id of entry.accountIds) if (!placeOf.has(id)) placeOf.set(id, entry.place);
  const hits = world.flatMap((id) => {
    const place = placeOf.get(id);
    return place == null ? [] : [{ id, place }];
  });
  // Longest increasing run: `ends[k]` is the hit with the lowest place that closes a run of k + 1.
  const ends: number[] = [];
  const before: (number | undefined)[] = [];
  hits.forEach((hit, i) => {
    let lo = 0;
    let hi = ends.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((hits[ends[mid] ?? 0]?.place ?? 0) < hit.place) lo = mid + 1;
      else hi = mid;
    }
    before[i] = lo > 0 ? ends[lo - 1] : undefined;
    ends[lo] = i;
  });
  const out = new Map<number, number>();
  for (let i = ends.at(-1); i != null; i = before[i]) {
    const hit = hits[i];
    if (hit) out.set(hit.place, hit.id);
  }
  if (!total) return out;
  const worldPlace = new Map(world.map((id, i) => [id, i + 1]));
  const claims = new Map<number, number>();
  for (const entry of board) for (const id of entry.accountIds) claims.set(id, (claims.get(id) ?? 0) + 1);
  for (const entry of board) {
    if (out.has(entry.place)) continue;
    const [id, ...others] = entry.accountIds.filter((a) => worldPlace.has(a));
    if (id == null || others.length > 0 || claims.get(id) !== 1) continue;
    const byChance = (entry.accountIds.length * (worldPlace.get(id) ?? total)) / total;
    if (byChance < MAX_CHANCE) out.set(entry.place, id);
  }
  return out;
}

export type HeroTotals = {
  account_id: number;
  hero_id: number;
  matches_played: number;
  wins: number;
  kills: number;
  deaths: number;
  assists: number;
  time_played?: number | null;
  networth_per_min?: number | null;
  damage_per_min?: number | null;
};

export type PlayerTotals = { matches: number; wins: number; kda: number; souls: number | null; damage: number | null; heroIds: number[] };

/** One line per player from their stats per hero: rates weighted by the time played, the heroes played most first. */
export function playerTotals(rows: HeroTotals[]): Map<number, PlayerTotals> {
  const byPlayer = new Map<number, HeroTotals[]>();
  for (const row of rows) byPlayer.set(row.account_id, [...(byPlayer.get(row.account_id) ?? []), row]);
  return new Map(
    [...byPlayer].map(([id, heroes]) => {
      const sum = (of: (row: HeroTotals) => number) => heroes.reduce((total, row) => total + of(row), 0);
      const perMin = (of: (row: HeroTotals) => number | null | undefined) => {
        const time = sum((row) => (of(row) == null ? 0 : (row.time_played ?? 0)));
        return time > 0 ? sum((row) => (of(row) ?? 0) * (row.time_played ?? 0)) / time : null;
      };
      return [
        id,
        {
          matches: sum((r) => r.matches_played),
          wins: sum((r) => r.wins),
          kda: (sum((r) => r.kills) + sum((r) => r.assists)) / Math.max(1, sum((r) => r.deaths)),
          souls: perMin((r) => r.networth_per_min),
          damage: perMin((r) => r.damage_per_min),
          heroIds: [...heroes].sort((a, b) => b.matches_played - a.matches_played).map((r) => r.hero_id),
        },
      ];
    }),
  );
}
