import { memo, type CSSProperties } from "react";
import type { Hero } from "../lib/api";
import { duration } from "../lib/format";
import type { Moment, MomentKind } from "../lib/recordings";
import { HeroIcon, Icon } from "./ui";

const LABELS: Record<MomentKind, string> = { mark: "Marks", kill: "Kills", death: "Deaths", objective: "Objectives", fight: "Fights" };

const percent = (at: number, end: number) => `${(100 * at) / Math.max(1, end)}%`;

export function momentName(m: Moment, hero: Hero | undefined): string {
  const what =
    m.kind === "kill" ? `Killed ${hero?.name ?? "a hero"}` : m.kind === "death" ? (hero ? `Killed by ${hero.name}` : "Died") : m.kind === "mark" ? "Your mark" : m.kind === "fight" ? `Fight ${m.label}` : `${m.label ?? "Objective"} ${m.ours ? "taken" : "lost"}`;
  return `${what}, ${duration(m.at)}`;
}

type LaneProps = {
  /** One track each, from top to bottom. */
  kinds: MomentKind[];
  moments: Moment[];
  hidden: ReadonlySet<MomentKind>;
  /** In seconds, like the moments. */
  end: number;
  heroById: Map<number, Hero>;
  onOpen: (m: Moment) => void;
  /** Dots instead of portraits, for more moments than those have room for. */
  plain?: boolean;
  onRemoveMark?: (marker: number) => void;
};

/** One timeline for a video or a match: a track per kind of moment, its name switches it on and off. */
export function MomentTracks({
  now,
  step,
  label,
  range,
  onSeek,
  onToggle,
  ...lanes
}: LaneProps & {
  now: number;
  step: number;
  label: string;
  /** Marked across all tracks. */
  range?: { from: number; to: number } | null;
  onSeek: (at: number) => void;
  onToggle: (kind: MomentKind) => void;
}) {
  const { kinds, moments, hidden, end } = lanes;
  return (
    <div className="tracks">
      <div className="track-names" role="group" aria-label="Shown moments">
        {kinds.map((kind) => {
          const n = moments.filter((m) => m.kind === kind).length;
          return (
            <button key={kind} type="button" aria-pressed={!hidden.has(kind)} disabled={n === 0} onClick={() => onToggle(kind)}>
              <i className={`moment-dot ${kind}`} />
              {LABELS[kind]}
              <span className="num">{n}</span>
            </button>
          );
        })}
      </div>
      <div className="track-area">
        {range && <span className="moment-clip" style={{ left: percent(range.from, end), width: percent(range.to - range.from, end) }} />}
        <input type="range" min={0} max={end} step={step} value={now} aria-label={label} aria-valuetext={duration(now)} onChange={(e) => onSeek(Number(e.target.value))} />
        <MomentLanes {...lanes} />
        <span className="track-now" style={{ left: percent(now, end) }} />
      </div>
    </div>
  );
}

/** A click goes to the moment. The buttons for the previous and next one do the same for the keyboard; only marks, which can be removed here, take the focus. */
const MomentLanes = memo(function MomentLanes({ kinds, moments, hidden, end, heroById, onOpen, plain, onRemoveMark }: LaneProps) {
  return (
    <>
      {moments.map((m, i) => {
        if (hidden.has(m.kind)) return null;
        const hero = m.heroId != null ? heroById.get(m.heroId) : undefined;
        const place: CSSProperties & { "--track": number } = { left: percent(m.at, end), "--track": kinds.indexOf(m.kind) };
        const { marker } = m;
        if (marker != null && onRemoveMark) {
          return (
            <span key={i} className={`moment mark${m.at > 0.85 * end ? " at-end" : ""}`} style={place}>
              <button type="button" aria-label={momentName(m, hero)} onClick={() => onOpen(m)}>
                <i />
              </button>
              <span className="mark-tip num">
                {duration(m.at)}
                <button type="button" title="Remove" aria-label={`Remove the mark at ${duration(m.at)}`} onClick={() => onRemoveMark(marker)}>
                  <Icon name="close" size={11} />
                </button>
              </span>
            </span>
          );
        }
        return (
          <button key={i} type="button" tabIndex={-1} className={`moment ${m.kind}${m.ours ? "" : " lost"}`} style={place} title={momentName(m, hero)} aria-label={momentName(m, hero)} onClick={() => onOpen(m)}>
            {hero && !plain ? <HeroIcon hero={hero} size={20} title="" /> : <i />}
          </button>
        );
      })}
    </>
  );
});

/** The same at a glance, for a card: kills up, deaths down, marks across. */
export function MiniStrip({ moments, end }: { moments: Moment[]; end: number }) {
  const x = (at: number) => (1000 * at) / Math.max(1, end);
  return (
    <svg className="mini-strip" viewBox="0 0 1000 16" preserveAspectRatio="none" aria-hidden="true">
      <line className="base" x1={0} x2={1000} y1={8} y2={8} />
      {moments.map((m, i) => (
        <line key={i} className={m.kind} x1={x(m.at)} x2={x(m.at)} y1={m.kind === "death" ? 9 : 0} y2={m.kind === "kill" ? 7 : 16} />
      ))}
    </svg>
  );
}
