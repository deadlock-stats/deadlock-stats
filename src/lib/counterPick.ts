// Which hero does best against a given enemy team (and with given teammates).
// Pure functions without app imports, so `pnpm test:web` runs them directly.

export type HeroRow = { hero_id: number; wins: number; matches: number };
export type CounterRow = { hero_id: number; enemy_hero_id: number; wins: number; matches_played: number };
export type SynergyRow = { hero_id1: number; hero_id2: number; wins: number; matches_played: number };

/** One enemy or teammate of a candidate: its win rate in that pairing and the sample. */
export type Pairing = {
  heroId: number;
  /** Observed win rate of the candidate in this pairing, null without matches. */
  winRate: number | null;
  matches: number;
  /** How far this pairing moves the candidate's win rate, in percentage points. */
  shift: number;
};

export type CounterPick = {
  heroId: number;
  /** The candidate's win rate over all its matches. */
  base: number;
  baseMatches: number;
  /** Expected win rate against these enemies and with these teammates. */
  expected: number;
  vs: Pairing[];
  with: Pairing[];
};

/** Matches of prior weight: a pairing with this many matches counts half observed, half base rate. */
export const PRIOR_MATCHES = 150;

const clamp = (p: number) => Math.min(0.99, Math.max(0.01, p));
const logit = (p: number) => Math.log(clamp(p) / (1 - clamp(p)));
const logistic = (x: number) => 1 / (1 + Math.exp(-x));

/**
 * Pulls a pairing's win rate toward the candidate's base rate by `PRIOR_MATCHES` matches and
 * returns its effect in log-odds: zero when the pairing plays out like the candidate's average.
 */
function edge(wins: number, matches: number, base: number): number {
  const shrunk = (wins + PRIOR_MATCHES * base) / (matches + PRIOR_MATCHES);
  return logit(shrunk) - logit(base);
}

/**
 * Ranks every hero not already in either team by its expected win rate against `enemyIds`
 * with `allyIds` on its side. Each pairing adds its effect on the candidate's log-odds; the
 * pair win rates already contain the other hero's strength, so a strong enemy lowers every
 * candidate alike and the order shows who copes best with this team.
 */
export function rankCounterPicks(
  enemyIds: number[],
  allyIds: number[],
  heroes: HeroRow[],
  counters: CounterRow[],
  synergies: SynergyRow[],
  minBaseMatches = 500,
): CounterPick[] {
  if (enemyIds.length === 0 && allyIds.length === 0) return [];
  const taken = new Set([...enemyIds, ...allyIds]);
  const vsRow = new Map(counters.map((r) => [`${r.hero_id}:${r.enemy_hero_id}`, r]));
  const withRow = new Map<string, SynergyRow>();
  for (const r of synergies) {
    withRow.set(`${r.hero_id1}:${r.hero_id2}`, r);
    withRow.set(`${r.hero_id2}:${r.hero_id1}`, r);
  }

  const picks: CounterPick[] = [];
  for (const h of heroes) {
    if (taken.has(h.hero_id) || h.matches < minBaseMatches) continue;
    const base = h.wins / h.matches;
    let total = logit(base);
    const pairing = (other: number, row: { wins: number; matches_played: number } | undefined): Pairing => {
      const e = row ? edge(row.wins, row.matches_played, base) : 0;
      total += e;
      return {
        heroId: other,
        winRate: row && row.matches_played > 0 ? row.wins / row.matches_played : null,
        matches: row?.matches_played ?? 0,
        shift: (logistic(logit(base) + e) - base) * 100,
      };
    };
    const vs = enemyIds.map((e) => pairing(e, vsRow.get(`${h.hero_id}:${e}`)));
    const with_ = allyIds.map((a) => pairing(a, withRow.get(`${h.hero_id}:${a}`)));
    picks.push({
      heroId: h.hero_id,
      base,
      baseMatches: h.matches,
      expected: logistic(total),
      vs,
      with: with_,
    });
  }
  return picks.sort((a, b) => b.expected - a.expected);
}
