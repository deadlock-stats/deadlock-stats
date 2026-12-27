import { useMemo, useState } from "react";
import type { Hero } from "../lib/api";
import { useHeroById } from "../lib/assets";
import { rankCounterPicks, type CounterPick, type Pairing } from "../lib/counterPick";
import { useCounters, useHeroStats, useSynergies, type Filters } from "../lib/filters";
import { count, percent } from "../lib/format";
import { loadingError } from "../lib/retry";
import type { Teams } from "./TeamPicker";
import { Delta, Empty, ErrorNote, HeroIcon, Icon, Panel, Sample, Skeleton, WinRate } from "./ui";

/** Rows before "Show all". */
const TOP = 12;
/** A pairing with fewer matches is marked: its estimate leans on the hero's base rate. */
const FEW = 100;

/** Which hero does best against the picked enemies and with the picked teammates. */
export function BestPicks({
  teams: { enemyIds, allyIds },
  filters,
  own,
  onHero,
}: {
  teams: Teams;
  filters: Filters;
  /** The player's own record by hero. */
  own: Map<number, { wins: number; matches: number }>;
  onHero: (id: number) => void;
}) {
  const heroById = useHeroById();
  const [all, setAll] = useState(false);
  const stats = useHeroStats(filters);
  const counters = useCounters(filters);
  const synergies = useSynergies(filters);
  const picks = useMemo(
    () =>
      rankCounterPicks(enemyIds, allyIds, (stats.data ?? []).filter((r) => heroById.has(r.hero_id)), counters.data ?? [], synergies.data ?? []),
    [enemyIds, allyIds, stats.data, counters.data, synergies.data, heroById],
  );
  const pending = stats.isPending || counters.isPending || (allyIds.length > 0 && synergies.isPending);
  const error = loadingError(stats, counters, ...(allyIds.length > 0 ? [synergies] : []));
  const shown = all ? picks : picks.slice(0, TOP);

  if (error) return <ErrorNote error={error} prefix="Matchups could not be loaded. " />;
  return (
    <Panel title={<span title="Expected: the usual win rate, moved by each matchup. Faded: fewer than 100 matches.">Best picks</span>} flush>
      {pending ? (
        <Skeleton rows={8} height={36} />
      ) : picks.length === 0 ? (
        <Empty>Not enough matches. Widen the filters.</Empty>
      ) : (
        <>
          <table className="table-tight counter-table">
            <thead>
              <tr>
                <th>Hero</th>
                <th className="n">Expected</th>
                <th className="n">vs usual</th>
                <th className="n wide-only" title="Matches in the matchups beside it">Matches</th>
                {own.size > 0 && <th className="n">You</th>}
                {enemyIds.length > 0 && <th>Against</th>}
                {allyIds.length > 0 && <th>With</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => (
                <PickRow
                  key={p.heroId}
                  pick={p}
                  heroById={heroById}
                  own={own.size > 0 ? (own.get(p.heroId) ?? null) : undefined}
                  showVs={enemyIds.length > 0}
                  showWith={allyIds.length > 0}
                  onOpen={() => onHero(p.heroId)}
                />
              ))}
            </tbody>
          </table>
          {picks.length > TOP && (
            <button className={`more${all ? " open" : ""}`} type="button" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? "Show less" : `Show ${picks.length}`}
              <Icon name="chevron" size={15} />
            </button>
          )}
        </>
      )}
    </Panel>
  );
}

function PickRow({
  pick,
  heroById,
  own,
  showVs,
  showWith,
  onOpen,
}: {
  pick: CounterPick;
  heroById: Map<number, Hero>;
  /** Null: never played. Left out: the player is not known. */
  own?: { wins: number; matches: number } | null;
  showVs: boolean;
  showWith: boolean;
  onOpen: () => void;
}) {
  const hero = heroById.get(pick.heroId);
  return (
    <tr className="clickable" onClick={onOpen}>
      <td>
        <button type="button" className="link inline strong">
          <HeroIcon hero={hero} size={30} />
          {hero?.name ?? pick.heroId}
        </button>
      </td>
      <td className="n strong">
        <WinRate rate={pick.expected} digits={1} tone={false} />
      </td>
      <td className="n" title={`Usually ${percent(pick.base)} over ${count(pick.baseMatches)} matches`}>
        <Delta value={pick.expected - pick.base} />
      </td>
      <td className="n wide-only">
        <Sample n={[...pick.vs, ...pick.with].reduce((n, p) => n + p.matches, 0)} />
      </td>
      {own !== undefined && (
        <td className="n">
          {own ? (
            <>
              <WinRate rate={own.wins / own.matches} games={own.matches} /> <Sample n={own.matches} />
            </>
          ) : (
            <span className="muted">–</span>
          )}
        </td>
      )}
      {showVs && (
        <td>
          <Pairings list={pick.vs} heroById={heroById} label="against" />
        </td>
      )}
      {showWith && (
        <td>
          <Pairings list={pick.with} heroById={heroById} label="with" />
        </td>
      )}
    </tr>
  );
}

/** One small cell per enemy or teammate: its icon and how much it moves the win rate. */
function Pairings({ list, heroById, label }: { list: Pairing[]; heroById: Map<number, Hero>; label: string }) {
  return (
    <div className="pairings">
      {list.map((p) => {
        const name = heroById.get(p.heroId)?.name ?? String(p.heroId);
        const few = p.matches < FEW;
        return (
          <span
            key={p.heroId}
            className={`pairing${few ? " few" : ""}`}
            title={
              p.winRate == null
                ? `${label} ${name}: no matches`
                : `${label} ${name}: ${percent(p.winRate)} over ${count(p.matches)} matches${few ? " (few, counts less)" : ""}`
            }
          >
            <HeroIcon hero={heroById.get(p.heroId)} size={22} title="" />
            <span className={`num ${Math.abs(p.shift) < 0.5 ? "muted" : p.shift > 0 ? "good" : "bad"}`}>
              {p.shift >= 0 ? "+" : "−"}
              {Math.abs(p.shift).toFixed(1)}
            </span>
          </span>
        );
      })}
    </div>
  );
}
