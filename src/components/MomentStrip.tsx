import { memo } from "react";
import type { Hero } from "../lib/api";
import { duration } from "../lib/format";
import type { Moment } from "../lib/recordings";
import { HeroIcon } from "./ui";

const percent = (at: number, end: number) => `${(100 * at) / Math.max(1, end)}%`;

export function momentName(m: Moment, hero: Hero | undefined): string {
  const what =
    m.kind === "kill" ? `Killed ${hero?.name ?? "a hero"}` : m.kind === "death" ? (hero ? `Killed by ${hero.name}` : "Died") : m.kind === "mark" ? "Your mark" : m.kind === "fight" ? `Fight ${m.label}` : `${m.label ?? "Objective"} ${m.ours ? "taken" : "lost"}`;
  return `${what}, ${duration(m.at)}`;
}

/** What went well above the line, what did not below it; a click goes there. The buttons for the previous and next moment do the same for the keyboard. */
export const MomentLanes = memo(function MomentLanes({
  moments,
  end,
  heroById,
  onOpen,
  plain,
}: {
  moments: Moment[];
  end: number;
  heroById: Map<number, Hero>;
  onOpen: (m: Moment) => void;
  /** Dots instead of portraits, for more moments than those have room for. */
  plain?: boolean;
}) {
  return (
    <>
      {moments.map((m, i) => {
        const hero = m.heroId != null ? heroById.get(m.heroId) : undefined;
        return (
          <button
            key={i}
            type="button"
            tabIndex={-1}
            className={`moment ${m.kind}${m.ours ? "" : " down"}`}
            style={{ left: percent(m.at, end) }}
            title={momentName(m, hero)}
            aria-label={momentName(m, hero)}
            onClick={() => onOpen(m)}
          >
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
