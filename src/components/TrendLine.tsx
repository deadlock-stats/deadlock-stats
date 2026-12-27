import { useState, type ReactNode } from "react";

type Props = {
  /** What the picture says in a sentence, for screen readers. */
  label: string;
  /** Oldest first, two or more. */
  values: number[];
  lo: number;
  hi: number;
  /** Values named at the left edge, with a line across. */
  marks?: { at: number; text: string }[];
  /** A value holds until the next point moves it. */
  steps?: boolean;
  tip: (index: number) => ReactNode;
};

/** A value over matches, as wide and high as its place. Hover or the arrow keys read it at any point. */
export function TrendLine({ label, values, lo, hi, marks = [], steps, tip }: Props) {
  const [active, setActive] = useState<number | null>(null);
  const last = values.length - 1;
  const marked = Math.min(active ?? last, last);
  const x = (i: number) => (i / last) * 100;
  const y = (value: number) => 100 - ((value - lo) / (hi - lo)) * 100;
  const line = values.map((v, i) => (i === 0 ? `M0,${y(v)}` : steps ? `H${x(i)}V${y(v)}` : `L${x(i)},${y(v)}`)).join("");
  return (
    <div className="trend-line">
      {marks.length > 0 && (
        <div className="trend-marks" aria-hidden="true">
          {marks.map((m) => (
            <span key={m.text} style={{ top: `${y(m.at)}%` }}>
              {m.text}
            </span>
          ))}
        </div>
      )}
      <div
        className="trend-plot"
        role="img"
        aria-label={label}
        tabIndex={0}
        onPointerMove={(e) => {
          const box = e.currentTarget.getBoundingClientRect();
          setActive(Math.min(last, Math.max(0, Math.round(((e.clientX - box.left) / box.width) * last))));
        }}
        onPointerLeave={() => setActive(null)}
        onBlur={() => setActive(null)}
        onKeyDown={(e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          setActive(Math.min(last, Math.max(0, marked + (e.key === "ArrowRight" ? 1 : -1))));
        }}
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {marks.map((m) => (
            <line key={m.text} className="chart-grid" x1={0} x2={100} y1={y(m.at)} y2={y(m.at)} />
          ))}
          <path className="trend-area" d={`${line}V100H0Z`} />
          <path className="trend-stroke" d={line} />
        </svg>
        <i style={{ left: `${x(marked)}%`, top: `${y(values[marked]!)}%` }} />
        {active != null && (
          <div className="chart-tip" style={{ left: `${x(marked)}%`, transform: `translateX(${marked > last / 2 ? "-100%" : "0"})` }}>
            {tip(marked)}
          </div>
        )}
      </div>
    </div>
  );
}
