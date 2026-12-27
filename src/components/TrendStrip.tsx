import { useMemo } from "react";
import type { Rank } from "../lib/api";
import { rankLabel } from "../lib/assets";
import { timeAgo } from "../lib/format";
import { stepBadge, SUBRANKS, type RankPoint } from "../lib/rankHistory";
import { performanceTrend, TREND_MATCHES } from "../lib/strengths";
import type { ReadingsState } from "../lib/strengthsData";
import { TrendLine } from "./TrendLine";

const CHANGE = { up: ["Better", "good"], down: ["Worse", "bad"], same: ["Steady", ""] } as const;
/** The middle of each letter's band on the scale of 100. */
const LETTERS = [
  { at: 95, text: "S" },
  { at: 80, text: "A" },
  { at: 55, text: "B" },
  { at: 27, text: "C" },
  { at: 7, text: "D" },
];

/** The part of a scale a line needs: some air around its values, and at least `span`, so a small change stays small. */
function range(values: number[], span: number): { lo: number; hi: number } {
  const min = Math.min(...values);
  const max = Math.max(...values);
  const air = Math.max((span - (max - min)) / 2, (max - min) * 0.12);
  return { lo: min - air, hi: max + air };
}

/** Is the player getting better? The grade and the rank over the last matches. */
export function TrendStrip({ state, rankName, rankPoints, ranks }: { state: ReadingsState; rankName: string; rankPoints: RankPoint[]; ranks: Rank[] | undefined }) {
  const { matches, points, change } = useMemo(() => performanceTrend(state.readings), [state.readings]);
  const withGrade = change != null && points.length > 1;
  const withRank = rankPoints.length > 1;
  if (!withGrade && !withRank) return null;

  const scores = points.map((p) => p.score);
  const scale = range(scores, 40);
  const [word, tone] = CHANGE[change ?? "same"];
  const steps = rankPoints.map((p) => p.step);
  const moved = (steps.at(-1) ?? 0) - (steps[0] ?? 0);
  const rankAt = (i: number) => rankLabel(ranks, stepBadge(steps[i] ?? 0));
  return (
    <section className="card trend-strip">
      {withGrade && (
        <div>
          <div className="trend-head" title={`Against ${rankName}: the newer half of these matches beside the older half. Small differences can be luck.`}>
            <strong className={tone}>{word}</strong>
            <span>Grade, {matches} matches</span>
          </div>
          <TrendLine
            label={`Grade from ${points[0]?.grade} to ${points.at(-1)?.grade} over ${matches} matches. ${word}.`}
            values={scores}
            {...scale}
            marks={LETTERS.filter((l) => l.at > scale.lo && l.at < scale.hi)}
            tip={(i) => (
              <>
                <strong>{points[i]?.grade}</strong>
                <span>
                  {TREND_MATCHES} matches up to {timeAgo(state.matches[points[i]?.index ?? 0]?.startTime ?? 0)}
                </span>
              </>
            )}
          />
        </div>
      )}
      {withRank && (
        <div>
          <div className="trend-head" title="Subranks won or lost over these ranked matches">
            <strong className={moved > 0 ? "good" : moved < 0 ? "bad" : ""}>{moved === 0 ? "±0" : `${moved > 0 ? "+" : "−"}${Math.abs(moved)}`}</strong>
            <span>Rank, {steps.length} matches</span>
          </div>
          <TrendLine
            label={`Rank from ${rankAt(0)} to ${rankAt(steps.length - 1)} over ${steps.length} ranked matches`}
            values={steps}
            {...range(steps, SUBRANKS)}
            steps
            tip={(i) => (
              <>
                <strong>{rankAt(i)}</strong>
                <span>{timeAgo(rankPoints[i]?.time ?? 0)}</span>
              </>
            )}
          />
        </div>
      )}
    </section>
  );
}
