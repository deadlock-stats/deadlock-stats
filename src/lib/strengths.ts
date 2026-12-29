// The profile's strengths chart: six scores for how a player does against players of a rank, and how
// they moved between two stretches of matches. Pure functions, tested in tests/strengths.test.mjs.
//
// Every match becomes a percentile per number, read against matches on the same hero at that rank,
// so playing a hero that farms a lot does not count as farming well. An axis averages its numbers
// over the match, a score averages the matches and places that average among players.
import type { LivePlayer } from "./api";

/** One number's spread over single matches of one hero (`/v1/analytics/player-stats/metrics`). */
export type Spread = {
  avg?: number | null;
  std?: number | null;
  percentile1?: number | null;
  percentile5?: number | null;
  percentile10?: number | null;
  percentile25?: number | null;
  percentile50?: number | null;
  percentile75?: number | null;
  percentile90?: number | null;
  percentile95?: number | null;
  percentile99?: number | null;
};

export type AxisId = "aim" | "fighting" | "objectives" | "farming" | "laning" | "survival";

/**
 * How far matches of one player scatter around the player's own average, and how far players'
 * averages lie apart, in percentile points. Measured in December 2026 over 97 players in Emissary
 * and Acolyte (5,765 matches); both ranks gave nearly the same numbers.
 */
export type Scatter = { within: number; between: number };

/** The single numbers behind the axes and the player tags. */
export type NumberId =
  | "damage"
  | "takedowns"
  | "kills"
  | "assists"
  | "accuracy"
  | "headshots"
  | "objectives"
  | "souls"
  | "lastHits"
  | "jungle"
  | "laneSouls"
  | "laneDeaths"
  | "denies"
  | "deaths";

export type NumberInfo = Scatter & { label: string; lowerIsBetter?: boolean; kind: "whole" | "tenth" | "share" };

export const NUMBERS: Record<NumberId, NumberInfo> = {
  damage: { label: "Hero damage / min", kind: "whole", within: 26.8, between: 11.2 },
  takedowns: { label: "Kills and assists", kind: "tenth", within: 26.5, between: 7.1 },
  kills: { label: "Kills", kind: "tenth", within: 27.1, between: 9.3 },
  assists: { label: "Assists", kind: "tenth", within: 26.7, between: 5.4 },
  accuracy: { label: "Accuracy", kind: "share", within: 21.2, between: 18.5 },
  headshots: { label: "Headshots", kind: "share", within: 25.3, between: 12.4 },
  objectives: { label: "Objective damage / min", kind: "whole", within: 26.7, between: 9.9 },
  souls: { label: "Souls / min", kind: "whole", within: 27.8, between: 7.4 },
  lastHits: { label: "Last hits", kind: "whole", within: 21.0, between: 12.3 },
  jungle: { label: "Jungle damage / min", kind: "whole", within: 23.8, between: 15.3 },
  laneSouls: { label: "Souls at 9:00", kind: "whole", within: 27.3, between: 6.2 },
  laneDeaths: { label: "Deaths by 9:00", kind: "tenth", lowerIsBetter: true, within: 26.8, between: 10.2 },
  denies: { label: "Denies", kind: "tenth", within: 24.2, between: 16.2 },
  deaths: { label: "Deaths", kind: "tenth", lowerIsBetter: true, within: 25.3, between: 11.7 },
};

export type Axis = Scatter & { id: AxisId; label: string; parts: [NumberId, number][] };

/** Clockwise from the top. Neighbours belong together: fighting beside aim, laning beside farming. */
export const AXES: Axis[] = [
  { id: "fighting", label: "Fighting", within: 23.3, between: 8.4, parts: [["damage", 1], ["takedowns", 1]] },
  { id: "aim", label: "Aim", within: 16.7, between: 11.8, parts: [["accuracy", 1], ["headshots", 1]] },
  { id: "objectives", label: "Objectives", within: 26.7, between: 9.9, parts: [["objectives", 1]] },
  { id: "farming", label: "Farming", within: 18.6, between: 9.5, parts: [["souls", 1], ["lastHits", 1], ["jungle", 1]] },
  { id: "laning", label: "Laning", within: 17.9, between: 6.7, parts: [["laneSouls", 2], ["laneDeaths", 1], ["denies", 1]] },
  { id: "survival", label: "Survival", within: 25.3, between: 11.7, parts: [["deaths", 1]] },
];

/** One finished 6v6 match of the player. */
export type StrengthMatch = {
  matchId: number;
  /** Unix seconds. */
  startTime: number;
  heroId: number;
  durationS: number;
  won: boolean | null;
  kills: number;
  deaths: number;
  assists: number;
  netWorth: number;
  lastHits: number;
  denies: number;
  heroDamage: number;
  objectiveDamage: number;
  neutralDamage: number;
  shotsHit: number;
  shotsMissed: number;
  heroHits: number;
  heroCrits: number;
  /** From the game's snapshot at 9:00; null when the match has none. */
  laneSouls: number | null;
  laneDeaths: number | null;
  /** The totals so far at each of the game's snapshots, by match second. */
  snapshots: Map<number, Snapshot>;
};

export type Snapshot = { souls: number; damage: number; objectives: number; deaths: number };

export type AverageSpread = { avg: number; std: number };

export type Benchmark = {
  heroes: Map<number, Record<string, Spread>>;
  /** All heroes together at 9:00. */
  lane: { souls: AverageSpread; deaths: AverageSpread } | null;
};

/** Fewer matches than this say more about luck than about the player. */
export const MIN_SCORED = 8;

const POINTS = [1, 5, 10, 25, 50, 75, 90, 95, 99] as const;

/** Where `value` falls among the matches behind `spread`, 1..99. */
export function percentileIn(spread: Spread | undefined, value: number): number | null {
  if (!spread || !Number.isFinite(value)) return null;
  const at: { p: number; v: number }[] = [];
  for (const p of POINTS) {
    const v = spread[`percentile${p}`];
    if (v == null) return null;
    at.push({ p, v });
  }
  const first = at[0]!;
  const last = at[at.length - 1]!;
  if (last.v <= first.v) return null;
  // Counts have runs of the same value (no denies in a quarter of matches): take the run's middle.
  const run = at.filter((x) => x.v === value);
  if (run.length > 1) return (run[0]!.p + run[run.length - 1]!.p) / 2;
  if (value <= first.v) return first.p;
  if (value >= last.v) return last.p;
  const hi = at.findIndex((x) => x.v > value);
  const a = at[hi - 1]!;
  const b = at[hi]!;
  return a.p + ((b.p - a.p) * (value - a.v)) / (b.v - a.v);
}

/** Share of a normal distribution below `z`, 0..1 (Zelen and Severo's approximation). */
export function normalShare(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const tail =
    0.3989422804 * Math.exp((-z * z) / 2) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z >= 0 ? 1 - tail : tail;
}

function mean(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/**
 * A number of one match: the value, what is usual on the hero at the rank, and its percentile (high
 * = good). Numbers brought to the usual match length keep both as they were in this match in `played`.
 */
export type Reading = { value: number; usual: number; percentile: number; played?: { value: number; usual: number } };
export type MatchReadings = Record<NumberId, Reading | null>;

/** A match's numbers against its hero and rank, or null when the hero has no benchmark. */
export function readMatch(m: StrengthMatch, bench: Benchmark): MatchReadings | null {
  const hero = bench.heroes.get(m.heroId);
  if (!hero) return null;
  const minutes = m.durationS / 60;
  const read = (id: NumberId, key: string, value: number | null): Reading | null => {
    const spread = hero[key];
    const p = value == null ? null : percentileIn(spread, value);
    if (value == null || p == null || !spread) return null;
    return { value, usual: spread.avg ?? spread.percentile50 ?? value, percentile: NUMBERS[id].lowerIsBetter ? 100 - p : p };
  };
  // Kills, deaths and the like are only published per match: bring the match to the hero's usual length.
  const usualMinutes = (hero.net_worth?.avg ?? 0) / (hero.net_worth_per_min?.avg ?? 0);
  const perMatch = (id: NumberId, key: string, total: number): Reading | null => {
    const r = read(id, key, (total / minutes) * usualMinutes);
    return r && { ...r, played: { value: total, usual: (r.usual / usualMinutes) * minutes } };
  };
  const inLane = (id: NumberId, value: number | null, spread: AverageSpread | undefined): Reading | null => {
    if (value == null || !spread || spread.std <= 0) return null;
    const p = 100 * normalShare((value - spread.avg) / spread.std);
    return { value, usual: spread.avg, percentile: NUMBERS[id].lowerIsBetter ? 100 - p : p };
  };
  const shots = m.shotsHit + m.shotsMissed;
  return {
    damage: read("damage", "player_damage_per_min", m.heroDamage / minutes),
    takedowns: perMatch("takedowns", "kills_plus_assists", m.kills + m.assists),
    kills: perMatch("kills", "kills", m.kills),
    assists: perMatch("assists", "assists", m.assists),
    accuracy: read("accuracy", "accuracy", shots ? m.shotsHit / shots : null),
    headshots: read("headshots", "crit_shot_rate", m.heroHits ? m.heroCrits / m.heroHits : null),
    objectives: read("objectives", "boss_damage_per_min", m.objectiveDamage / minutes),
    souls: read("souls", "net_worth_per_min", m.netWorth / minutes),
    lastHits: perMatch("lastHits", "last_hits", m.lastHits),
    jungle: read("jungle", "neutral_damage_per_min", m.neutralDamage / minutes),
    laneSouls: inLane("laneSouls", m.laneSouls, bench.lane?.souls),
    laneDeaths: inLane("laneDeaths", m.laneDeaths, bench.lane?.deaths),
    denies: perMatch("denies", "denies", m.denies),
    deaths: perMatch("deaths", "deaths", m.deaths),
  };
}

/** A match's percentile on an axis; null when a part is missing, so an axis never changes what it is made of. */
function axisPercentile(axis: Axis, readings: MatchReadings): number | null {
  let sum = 0;
  let weight = 0;
  for (const [id, w] of axis.parts) {
    const r = readings[id];
    if (!r) return null;
    sum += r.percentile * w;
    weight += w;
  }
  return sum / weight;
}

export type Score = {
  /** Out of 100 players of the rank, how many this average beats. */
  score: number;
  /** Mean percentile of the matches, and how many matches had it. */
  average: number;
  matches: number;
};

/**
 * A mean over many matches lies much closer to 50 than single matches do, so it is placed among
 * other players' means over as many matches: their real differences plus the luck left in `n`.
 */
export function scoreOf(scatter: Scatter, percentiles: number[]): Score | null {
  const n = percentiles.length;
  if (n < MIN_SCORED) return null;
  const average = mean(percentiles);
  const spread = Math.sqrt(scatter.between ** 2 + scatter.within ** 2 / n);
  const share = normalShare((average - 50) / spread);
  return { score: Math.min(99, Math.max(1, Math.round(100 * share))), average, matches: n };
}

export type Strengths = Record<AxisId, Score | null>;

export function strengths(matches: MatchReadings[]): Strengths {
  const out: Strengths = { fighting: null, aim: null, objectives: null, farming: null, laning: null, survival: null };
  for (const axis of AXES) {
    out[axis.id] = scoreOf(axis, matches.map((m) => axisPercentile(axis, m)).filter((v): v is number => v != null));
  }
  return out;
}

/** All six axes of a match in one, measured like the single axes (97 players, 5,448 matches). */
const OVERALL: Scatter = { within: 13.7, between: 5.0 };
/**
 * The grade looks further back than the rest of the page: from one stretch of 20 matches to the next
 * only 39 % of the players measured kept their letter.
 */
export const GRADE_MATCHES = 50;

/** How many of 100 players of the rank it takes to beat for a grade; A to C are split in three. */
const GRADES = [
  ["S+", 98],
  ["S", 90],
  ["A+", 83],
  ["A", 77],
  ["A-", 70],
  ["B+", 60],
  ["B", 50],
  ["B-", 40],
  ["C+", 32],
  ["C", 23],
  ["C-", 15],
  ["D", 0],
] as const;
export type Grade = (typeof GRADES)[number][0];

export function gradeOf(score: number): Grade {
  return GRADES.find(([, from]) => score >= from)?.[0] ?? "D";
}

/** One grade for a player's last matches, newest first; null with fewer than `MIN_SCORED`. */
export function overallGrade(matches: MatchReadings[]): (Score & { grade: Grade }) | null {
  const score = scoreOf(OVERALL, matches.slice(0, GRADE_MATCHES).flatMap((m) => overallPercentile(m) ?? []));
  return score && { ...score, grade: gradeOf(score.score) };
}

/** The mean of the axes in one match; null when one is missing. Only aim may be: some heroes have no gun. */
function overallPercentile(m: MatchReadings): number | null {
  const axes = AXES.map((axis) => ({ id: axis.id, at: axisPercentile(axis, m) }));
  if (axes.some((a) => a.at == null && a.id !== "aim")) return null;
  return mean(axes.flatMap((a) => a.at ?? []));
}

/** `average` is the mean percentile behind the score, finer than it. */
export type MatchGrade = { score: number; grade: Grade; average: number };

/** The grade of a single match: `score` is how many of 100 matches at the rank were worse. */
export function matchGrade(m: MatchReadings): MatchGrade | null {
  const average = overallPercentile(m);
  return average == null ? null : { ...gradeFrom(average), average };
}

function gradeFrom(average: number): { score: number; grade: Grade } {
  // Single matches scatter as widely as players differ and as one player varies, together.
  const share = normalShare((average - 50) / Math.hypot(OVERALL.between, OVERALL.within));
  const score = Math.min(99, Math.max(1, Math.round(100 * share)));
  return { score, grade: gradeOf(score) };
}

export type NumberSummary = Score & { value: number; usual: number };

/** One number over many matches: its average, the usual on the heroes played, and its score. */
export function numberSummary(id: NumberId, matches: MatchReadings[]): NumberSummary | null {
  const readings = matches.map((m) => m[id]).filter((r): r is Reading => r != null);
  const score = scoreOf(NUMBERS[id], readings.map((r) => r.percentile));
  return score && { ...score, value: mean(readings.map((r) => r.value)), usual: mean(readings.map((r) => r.usual)) };
}

/** Kills and assists each stand on their own here, and once is enough. */
const GAP_NUMBERS = (Object.keys(NUMBERS) as NumberId[]).filter((id) => id !== "takedowns");

export type NumberScore = NumberSummary & { id: NumberId };

function scoredNumbers(readings: MatchReadings[]): NumberScore[] {
  return GAP_NUMBERS.flatMap((id) => {
    const summary = numberSummary(id, readings);
    return summary ? [{ id, ...summary }] : [];
  });
}

/**
 * How far a player is from another rank, number by number: `readings` are their matches read against
 * that rank. A gap lies below the rank's middle and behind its average, the biggest comes first;
 * `reached` counts all others.
 */
export function rankGaps(readings: MatchReadings[]): { gaps: NumberScore[]; reached: number; total: number } {
  const all = scoredNumbers(readings);
  const behind = (g: NumberScore) => (NUMBERS[g.id].lowerIsBetter ? g.value > g.usual : g.value < g.usual);
  const gaps = all.filter((g) => g.average < 50 && behind(g)).sort((a, b) => a.average - b.average);
  return { gaps, reached: all.length - gaps.length, total: all.length };
}

/** The filled part of a gap's bar, 0..1. Where less is better the bar runs past the usual instead of falling short of it. */
export function gapShare(value: number, usual: number): number {
  const top = Math.max(value, usual);
  return top > 0 ? Math.max(0, Math.min(value, usual)) / top : 1;
}

export type Trend = "up" | "down" | "same";

/**
 * Whether an axis really moved between two stretches. Luck alone moves the average by
 * within·√(1/n₁ + 1/n₂); a change counts once luck would reach it in fewer than one of ten cases.
 */
export function trend(scatter: Scatter, now: Score | null, before: Score | null): Trend | null {
  if (!now || !before) return null;
  const luck = scatter.within * Math.sqrt(1 / now.matches + 1 / before.matches);
  const z = (now.average - before.average) / luck;
  return z >= 1.64 ? "up" : z <= -1.64 ? "down" : "same";
}

/** Matches behind each point of the performance line. */
export const TREND_MATCHES = 20;

/** `index` is the newest match of the point's stretch, counted in the list passed in. */
export type PerformancePoint = { index: number; score: number; grade: Grade };

/**
 * How the overall score moved, oldest point first; `matches` come newest first. `change` compares the
 * newer half with the older one: over so many matches it sees more than the two ends of the line.
 */
export function performanceTrend(matches: MatchReadings[]): { matches: number; points: PerformancePoint[]; change: Trend | null } {
  const whole = matches.flatMap((m, index) => {
    const percentile = overallPercentile(m);
    return percentile == null ? [] : [{ index, percentile }];
  });
  if (whole.length < 2 * TREND_MATCHES) return { matches: whole.length, points: [], change: null };
  const scored = (from: number, to: number) => scoreOf(OVERALL, whole.slice(from, to).map((m) => m.percentile));
  const points = whole.flatMap(({ index }, i) => {
    const score = i + TREND_MATCHES <= whole.length ? scored(i, i + TREND_MATCHES) : null;
    return score ? [{ index, score: score.score, grade: gradeOf(score.score) }] : [];
  });
  const half = Math.floor(whole.length / 2);
  return { matches: whole.length, points: points.reverse(), change: trend(OVERALL, scored(0, half), scored(half, whole.length)) };
}

/** The clearly best and the clearly weakest axis, if any stands out. */
export function standouts(s: Strengths): { best: Axis | null; worst: Axis | null } {
  const known = AXES.flatMap((axis) => {
    const score = s[axis.id]?.score;
    return score == null ? [] : [{ axis, score }];
  }).sort((a, b) => b.score - a.score);
  const best = known[0];
  const worst = known[known.length - 1];
  return { best: best && best.score >= 60 ? best.axis : null, worst: worst && worst.score <= 40 ? worst.axis : null };
}

/** The score in a word, for tables where a bare number says too little. */
export function verdict(score: number): "Strong" | "Average" | "Weak" {
  return score >= 70 ? "Strong" : score <= 30 ? "Weak" : "Average";
}

/** Kills and assists belong to fighting, which counts them together. */
const axisOf = (id: NumberId): AxisId => AXES.find((a) => a.parts.some(([part]) => part === id))?.id ?? "fighting";

/** Up to two numbers that are clearly good and two that are clearly weak, the most telling first, each pair from different axes. */
export function atAGlance(matches: MatchReadings[]): { good: NumberScore[]; weak: NumberScore[] } {
  const all = scoredNumbers(matches).sort((a, b) => b.score - a.score);
  return { good: onePerAxis(all.filter((n) => n.score >= 60)), weak: onePerAxis(all.filter((n) => n.score <= 40).reverse()) };
}

/** The first two from different axes: souls and last hits tell the same story. */
function onePerAxis<T extends { id: NumberId }>(list: T[]): T[] {
  return list.filter((n, i) => list.findIndex((x) => axisOf(x.id) === axisOf(n.id)) === i).slice(0, 2);
}

export type ReviewLine = { id: NumberId; value: number; usual: number; percentile: number };

/** What went well and what went badly in one match, two each, as the numbers were in that match. */
export function matchReview(m: MatchReadings): { good: ReviewLine[]; bad: ReviewLine[] } {
  const all = GAP_NUMBERS.flatMap((id): ReviewLine[] => {
    const r = m[id];
    return r ? [{ id, ...(r.played ?? { value: r.value, usual: r.usual }), percentile: Math.min(99, Math.max(1, Math.round(r.percentile))) }] : [];
  }).sort((a, b) => b.percentile - a.percentile);
  return { good: onePerAxis(all.filter((n) => n.percentile >= 60)), bad: onePerAxis(all.filter((n) => n.percentile <= 40).reverse()) };
}

export type HeroStrengths = { heroId: number; matches: number; scores: Strengths };

/** The six scores per hero, the most played first; heroes with too few matches are left out. */
export function strengthsByHero(readings: MatchReadings[], heroIds: number[]): HeroStrengths[] {
  const byHero = new Map<number, MatchReadings[]>();
  readings.forEach((r, i) => {
    const hero = heroIds[i];
    if (hero != null) byHero.set(hero, [...(byHero.get(hero) ?? []), r]);
  });
  return [...byHero]
    .filter(([, list]) => list.length >= MIN_SCORED)
    .map(([heroId, list]) => ({ heroId, matches: list.length, scores: strengths(list) }))
    .sort((a, b) => b.matches - a.matches);
}

type Metric = "net_worth" | "kills" | "deaths" | "assists";
/** One snapshot time of `player-performance-curve`; times with too few matches are left out before. */
export type CurvePoint = { game_time: number } & Record<`${Metric}_avg` | `${Metric}_std`, number>;

/** Before this one kill decides everything. */
export const MIN_GRADE_S = 300;

/**
 * How the mean percentile of a single match scatters. Measured on 2026-12-26 over 8,959 players in
 * 750 matches; from 9:00 to 35:00 it stays the same.
 */
const SPREAD: AverageSpread = { avg: 49.3, std: 18.7 };

/** The usual value at `timeS`, on a straight line between the two snapshots around it. */
function usualAt(curve: CurvePoint[], timeS: number, metric: Metric): AverageSpread | null {
  const hi = curve.findIndex((p) => p.game_time >= timeS);
  const b = curve[hi];
  const a = curve[hi - 1];
  if (!a || !b) return null;
  const t = (timeS - a.game_time) / (b.game_time - a.game_time);
  const between = (key: "avg" | "std") => a[`${metric}_${key}`] + t * (b[`${metric}_${key}`] - a[`${metric}_${key}`]);
  return { avg: between("avg"), std: between("std") };
}

export type LiveGrade = { grade: Grade; /** Of 100 players of the rank on this hero, how many do worse at this minute. */ score: number };

/** One number with what is usual, and of 100 players how many do worse. */
export type LiveReading = { value: number; usual: number; score: number };

/** Farming, fighting and dying at this minute; null where the rank has too few matches. */
export function liveReadings(curve: CurvePoint[], timeS: number, me: LivePlayer | undefined): Record<"souls" | "fights" | "deaths", LiveReading> | null {
  if (!me || timeS < MIN_GRADE_S) return null;
  const read = (metric: Metric, value: number | null): LiveReading | null => {
    const usual = usualAt(curve, timeS, metric);
    return value == null || !usual || usual.std <= 0 ? null : { value, usual: usual.avg, score: 100 * normalShare((value - usual.avg) / usual.std) };
  };
  const [souls, kills, assists, deaths] = [read("net_worth", me.souls), read("kills", me.kills), read("assists", me.assists), read("deaths", me.deaths)];
  if (!souls || !kills || !assists || !deaths) return null;
  return {
    souls,
    fights: { value: kills.value + assists.value, usual: kills.usual + assists.usual, score: (kills.score + assists.score) / 2 },
    deaths: { ...deaths, score: 100 - deaths.score },
  };
}

function liveAverage(curve: CurvePoint[], timeS: number, me: LivePlayer | undefined): number | null {
  const readings = liveReadings(curve, timeS, me);
  return readings && mean([readings.souls.score, readings.fights.score, readings.deaths.score]);
}

export function liveGrade(curve: CurvePoint[], timeS: number, me: LivePlayer | undefined): LiveGrade | null {
  const average = liveAverage(curve, timeS, me);
  if (average == null) return null;
  const score = Math.min(99, Math.max(1, Math.round(100 * normalShare((average - SPREAD.avg) / SPREAD.std))));
  return { score, grade: gradeOf(score) };
}

/**
 * How much of a finished match's grade its last screen tells; the rest (aim, objectives, laning) counts
 * as average. Measured on 2026-12-29 over 3,580 players in 300 matches: S or better came up 424 times,
 * and 415 times in the final grades; with `liveGrade` it was 715 times.
 */
const KNOWN_AT_END = 0.6;

/** The match grade to expect from the last screen, until the match's details are there. */
export function endGrade(curve: CurvePoint[], endS: number, me: LivePlayer | undefined): LiveGrade | null {
  const average = liveAverage(curve, endS, me);
  return average == null ? null : gradeFrom(50 + KNOWN_AT_END * (average - 50));
}
