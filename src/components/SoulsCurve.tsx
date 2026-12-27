import { useMemo } from "react";
import type { ModeFilter } from "../lib/profileStats";
import { ownCurve, signedSouls, shortSouls, soulsAt } from "../lib/souls";
import { useSoulsCurve, useStatMatches } from "../lib/strengthsData";
import { loadingError } from "../lib/retry";
import { Empty, ErrorNote, Panel, Skeleton } from "./ui";

const W = 420;
const H = 190;
const PAD = { left: 34, right: 16, top: 10, bottom: 36 };

/** The player's average souls over a match beside the usual of a rank, with the difference below each point. */
export function SoulsCurve({
  accountId,
  mode,
  size,
  tier,
  rankName,
  ready,
  who,
}: {
  accountId: number;
  mode: ModeFilter;
  size: number;
  tier: number | null;
  rankName: string;
  ready: boolean;
  who: string;
}) {
  const matches = useStatMatches(accountId, mode);
  const curve = useSoulsCurve(tier, ready);
  const own = useMemo(() => ownCurve((matches.data ?? []).slice(0, size)), [matches.data, size]);
  const points = own.flatMap((p) => {
    const usual = soulsAt(curve.data, p.timeS);
    return usual == null ? [] : [{ ...p, usual }];
  });

  let body: React.ReactNode;
  const last = points[points.length - 1];
  const error = loadingError(matches) ?? curve.error;
  if (error) body = <ErrorNote error={error} prefix="Souls could not be loaded. " />;
  else if (matches.isPending || curve.isPending) body = <Skeleton rows={4} height={36} />;
  else if (!curve.data.length) body = <Empty>Too few matches at this rank.</Empty>;
  else if (!last || points.length < 2) body = <Empty>Needs 5 finished 6v6 matches.</Empty>;
  else {
    const top = Math.max(last.souls, last.usual);
    const x = (t: number) => PAD.left + (t / last.timeS) * (W - PAD.left - PAD.right);
    const y = (s: number) => H - PAD.bottom - (s / top) * (H - PAD.top - PAD.bottom);
    const line = (list: { timeS: number; souls: number }[]) => [{ timeS: 0, souls: 600 }, ...list].map((p) => `${x(p.timeS).toFixed(1)},${y(p.souls).toFixed(1)}`).join(" ");
    const step = top > 40_000 ? 20_000 : 10_000;
    const ticks = Array.from({ length: Math.floor(top / step) }, (_, i) => (i + 1) * step);
    body = (
      <svg
        className="souls-curve"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Average souls against ${rankName}: ${points.map((p) => `${p.timeS / 60} min ${shortSouls(p.souls)}, ${signedSouls(p.souls - p.usual)}`).join("; ")}`}
      >
        {ticks.map((s) => (
          <g key={s}>
            <line className="chart-grid" x1={PAD.left} x2={W - PAD.right} y1={y(s)} y2={y(s)} />
            <text className="chart-tick" x={PAD.left - 6} y={y(s) + 3.5} textAnchor="end">
              {s / 1000}k
            </text>
          </g>
        ))}
        <line className="chart-zero" x1={PAD.left} x2={W - PAD.right} y1={y(0)} y2={y(0)} />
        <polyline className="souls-usual" points={line(points.map((p) => ({ timeS: p.timeS, souls: p.usual })))} />
        <polyline className="souls-own" points={line(points)} />
        {points.map((p) => (
          <g key={p.timeS}>
            <title>{`${p.timeS / 60} min: ${who} ${shortSouls(p.souls)}, ${rankName} ${shortSouls(p.usual)} (${p.matches} matches)`}</title>
            <rect x={x(p.timeS) - 16} y={PAD.top} width={32} height={H - PAD.top} fill="transparent" />
            <circle className="radar-dot" cx={x(p.timeS)} cy={y(p.souls)} r={3.5} />
            <text className="chart-tick" x={x(p.timeS)} y={H - 20} textAnchor="middle">
              {p.timeS / 60}
            </text>
            <text className={`souls-diff ${p.souls >= p.usual ? "up" : "down"}`} x={x(p.timeS)} y={H - 5} textAnchor="middle">
              {signedSouls(p.souls - p.usual)}
            </text>
          </g>
        ))}
        <text className="chart-tick" x={PAD.left - 6} y={H - 20} textAnchor="end">
          min
        </text>
      </svg>
    );
  }
  return (
    <Panel
      title="Souls"
      aside={
        <span className="radar-legend small">
          <span>
            <svg width="18" height="10" aria-hidden="true">
              <line className="souls-own" x1="0" x2="18" y1="5" y2="5" />
            </svg>
            {who}
          </span>
          <span>
            <svg width="18" height="10" aria-hidden="true">
              <line className="souls-usual" x1="0" x2="18" y1="5" y2="5" />
            </svg>
            {rankName}
          </span>
        </span>
      }
    >
      {body}
    </Panel>
  );
}
