// The rank after each ranked match, from the match history. Pure, so `pnpm test:web` runs it.

export type HistoryRow = {
  start_time: number;
  ranked_display_badge?: number | null;
};

/** `step` is the badge on one even scale: six subranks per tier. `time` is the match's start in unix seconds. */
export type RankPoint = { step: number; time: number };

export const SUBRANKS = 6;

export function rankStep(badge: number): number {
  return (Math.floor(badge / 10) - 1) * SUBRANKS + ((badge % 10) - 1);
}

/** The badge at a step, the way back from `rankStep`. */
export function stepBadge(step: number): number {
  return (Math.floor(step / SUBRANKS) + 1) * 10 + (step % SUBRANKS) + 1;
}

/** The middle of several badges; null without any. Badges themselves jump from 66 to 71, their steps do not. */
export function averageBadge(badges: (number | null)[]): number | null {
  const steps = badges.filter((b): b is number => (b ?? 0) > 10).map(rankStep);
  return steps.length ? stepBadge(Math.round(steps.reduce((a, b) => a + b, 0) / steps.length)) : null;
}

/** The rank after each of the last `limit` ranked matches with a badge, oldest first. */
export function rankHistory(rows: HistoryRow[], limit = 40): RankPoint[] {
  return rows
    .flatMap((r) => ((r.ranked_display_badge ?? 0) > 10 ? [{ time: r.start_time, step: rankStep(r.ranked_display_badge as number) }] : []))
    .sort((a, b) => a.time - b.time)
    .slice(-limit);
}
