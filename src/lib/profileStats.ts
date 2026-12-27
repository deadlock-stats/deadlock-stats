// What the profile derives from a player's matches: the game mode filter, the rank points to the
// next subrank, how the player does over a play session, and short notes on form and heroes.
// Pure functions, so they are tested (tests/profileStats.test.mjs).

export type ModeId = "all" | "ranked" | "normal" | "brawl";
/** A match's mode: private lobbies, bot matches and the like are "other" and only count in All modes. */
export type MatchModeKind = Exclude<ModeId, "all"> | "other";

export type ModeFilter = {
  id: ModeId;
  label: string;
  /** The same choice as query parameters of the API's player stats endpoints. */
  params: { game_mode?: string; match_mode?: string };
};

export const MODES: ModeFilter[] = [
  { id: "all", label: "All modes", params: { game_mode: "normal,street_brawl" } },
  { id: "ranked", label: "Ranked", params: { game_mode: "normal", match_mode: "ranked" } },
  { id: "normal", label: "Normal", params: { game_mode: "normal", match_mode: "unranked" } },
  { id: "brawl", label: "Street Brawl", params: { game_mode: "street_brawl" } },
];

/**
 * From the match history's numbers: match_mode 1 unranked, 2 private lobby, 3 bots, 4 ranked;
 * game_mode 1 normal, 4 Street Brawl.
 */
export function modeOfHistory(matchMode: number | null | undefined, gameMode: number | null | undefined): MatchModeKind {
  if (gameMode === 4) return "brawl";
  if (matchMode === 4) return "ranked";
  if (matchMode === 1) return "normal";
  return "other";
}

/** From the names the bulk metadata ("Ranked", "StreetBrawl") or the game log use. */
export function modeOfName(matchMode: string | null | undefined, gameMode?: string | null): MatchModeKind | null {
  const g = (gameMode ?? "").toLowerCase().replace(/[^a-z]/g, "");
  const m = (matchMode ?? "").toLowerCase().replace(/[^a-z]/g, "");
  if (g === "streetbrawl" || m === "streetbrawl") return "brawl";
  if (m === "ranked" || m === "calibration") return "ranked";
  if (m === "unranked") return "normal";
  if (!m || m === "unknown") return null;
  return "other";
}

export function inMode(kind: MatchModeKind | null, mode: ModeId): boolean {
  return mode === "all" || kind === mode;
}

// ---------------------------------------------------------------- rank points

export type LastRankedMatch = {
  player_rank_final_flat_progress?: number | null;
  player_rank_initial_calibration_games?: number | null;
  player_rank_initial_demotion_protection_games?: number | null;
  player_rank_consumed_demotion_protection?: boolean | null;
};

export type RankProgress = {
  /** Points into the current subrank, and the subrank's size. */
  into: number;
  size: number;
  /** Wins at the season's base grant to the next subrank, rounded up. */
  winsToNext: number | null;
  /** Placement matches still to play. */
  calibrationLeft: number;
  /** Losses the rank is still protected against. */
  protectionLeft: number;
};

/** Default subrank sizes of Beta Season 2: five subranks of 1000 points, the sixth 1500. */
export const DEFAULT_SUBRANK_POINTS = [1000, 1000, 1000, 1000, 1000, 1500];
/** Eternus places players by percentile; it has no fixed points. */
export const ETERNUS_TIER = 11;

/**
 * Where the last ranked match left the player inside their subrank. Rank points run on from
 * 0 at Initiate I: each tier spends the sum of `subrankPoints`. None for Eternus, unranked
 * players, or when the points do not fit the badge (the API's numbers disagree).
 */
export function rankProgress(
  badge: number | null | undefined,
  last: LastRankedMatch | null | undefined,
  subrankPoints: number[] = DEFAULT_SUBRANK_POINTS,
  winGrant: number | null = 350,
): RankProgress | null {
  const flat = last?.player_rank_final_flat_progress;
  const calibrationLeft = Math.max(0, (last?.player_rank_initial_calibration_games ?? 0) - 1);
  const protectionLeft = Math.max(
    0,
    (last?.player_rank_initial_demotion_protection_games ?? 0) - (last?.player_rank_consumed_demotion_protection ? 1 : 0),
  );
  if (!badge || flat == null) return null;
  const tier = Math.floor(badge / 10);
  const sub = badge % 10;
  if (tier < 1 || tier >= ETERNUS_TIER || sub < 1 || sub > subrankPoints.length) return null;
  const perTier = subrankPoints.reduce((a, b) => a + b, 0);
  const base = (tier - 1) * perTier + subrankPoints.slice(0, sub - 1).reduce((a, b) => a + b, 0);
  const size = subrankPoints[sub - 1]!;
  const into = flat - base;
  if (into < 0 || into >= size) return null;
  return {
    into,
    size,
    winsToNext: winGrant ? Math.ceil((size - into) / winGrant) : null,
    calibrationLeft,
    protectionLeft,
  };
}

// ---------------------------------------------------------------- sessions

/** A match the session and note functions read: newest first, like the profile's list. */
export type PlayedMatch = { startTime: number; durationS: number | null; won: boolean | null; heroId: number | null };

/** A break longer than this between two matches starts a new play session. */
export const SESSION_GAP_S = 90 * 60;

/** Matches grouped into play sessions, each oldest first; the newest session comes first. */
export function sessions(matches: PlayedMatch[]): PlayedMatch[][] {
  const oldestFirst = [...matches].sort((a, b) => a.startTime - b.startTime);
  const out: PlayedMatch[][] = [];
  let current: PlayedMatch[] = [];
  let lastEnd = -Infinity;
  for (const m of oldestFirst) {
    if (m.startTime - lastEnd > SESSION_GAP_S && current.length) {
      out.push(current);
      current = [];
    }
    current.push(m);
    lastEnd = m.startTime + (m.durationS ?? 0);
  }
  if (current.length) out.push(current);
  return out.reverse();
}

export type CurrentSession = { wins: number; losses: number; matches: number; startedAt: number; active: boolean };

/** The newest session, and whether it is still going (its last match ended less than the gap ago). */
export function currentSession(list: PlayedMatch[][], now: number): CurrentSession | null {
  const newest = list[0];
  if (!newest?.length) return null;
  const last = newest[newest.length - 1]!;
  const wins = newest.filter((m) => m.won === true).length;
  const losses = newest.filter((m) => m.won === false).length;
  return {
    wins,
    losses,
    matches: newest.length,
    startedAt: newest[0]!.startTime,
    active: now - (last.startTime + (last.durationS ?? 0)) <= SESSION_GAP_S,
  };
}

// ---------------------------------------------------------------- form

/** Losses in a row up to the newest match. The tags show wins in a row. */
export function losingRun(matches: PlayedMatch[]): number {
  const decided = matches.filter((m) => m.won != null);
  const lastWin = decided.findIndex((m) => m.won);
  return lastWin < 0 ? decided.length : lastWin;
}

export type FormMatch = { won: boolean | null; kills: number | null; deaths: number | null; assists: number | null; netWorth: number | null; durationS: number | null };
/** `real` means luck alone would reach the difference in fewer than one of ten cases. */
export type FormValue = { value: number; before: { value: number; matches: number } | null; diff: number | null; real: boolean };
export type Form = Record<"winRate" | "kda" | "souls", FormValue | null>;

/** Fewer matches than this before the recent ones are nothing to compare with. */
export const MIN_BEFORE = 20;
/** And fewer recent ones say nothing about a change. */
const MIN_RECENT = 8;

const meanOf = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;
const varianceOf = (list: number[], mean: number) => (list.length > 1 ? list.reduce((a, b) => a + (b - mean) ** 2, 0) / (list.length - 1) : 0);

/**
 * The recent matches beside the player's own ones before them: win rate, KDA and souls per minute.
 * `counts` picks the matches for the last two, which mean something else in Street Brawl.
 */
export function form<T extends FormMatch>(recent: T[], earlier: T[], counts: (m: T) => boolean = () => true): Form {
  const ratio = (list: T[]) => {
    const total = (key: "kills" | "deaths" | "assists") => list.reduce((a, m) => a + (m[key] ?? 0), 0);
    return (total("kills") + total("assists")) / Math.max(1, total("deaths"));
  };
  const played = (m: T) => m.kills != null && counts(m);
  const compare = (perMatch: (m: T) => number | null, average?: (list: T[]) => number): FormValue | null => {
    const read = (list: T[]) => {
      const used = list.filter((m) => perMatch(m) != null);
      return { used, values: used.map((m) => perMatch(m) ?? 0) };
    };
    const now = read(recent);
    const old = read(earlier);
    if (now.used.length === 0) return null;
    const value = average ? average(now.used) : meanOf(now.values);
    if (old.used.length < MIN_BEFORE) return { value, before: null, diff: null, real: false };
    const before = average ? average(old.used) : meanOf(old.values);
    const [a, b] = [meanOf(now.values), meanOf(old.values)];
    const luck = Math.sqrt(varianceOf(now.values, a) / now.values.length + varianceOf(old.values, b) / old.values.length);
    const z = luck > 0 ? (a - b) / luck : 0;
    const diff = value - before;
    return { value, before: { value: before, matches: old.used.length }, diff, real: now.used.length >= MIN_RECENT && Math.abs(z) >= 1.64 && Math.sign(z) === Math.sign(diff) };
  };
  return {
    winRate: compare((m) => (m.won == null ? null : m.won ? 1 : 0)),
    kda: compare((m) => (played(m) ? ((m.kills ?? 0) + (m.assists ?? 0)) / Math.max(1, m.deaths ?? 0) : null), ratio),
    souls: compare((m) => (m.netWorth != null && m.durationS && counts(m) ? m.netWorth / (m.durationS / 60) : null)),
  };
}
