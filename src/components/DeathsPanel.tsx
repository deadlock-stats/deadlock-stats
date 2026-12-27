import { useMemo, useState } from "react";
import type { Hero, Rank } from "../lib/api";
import { rankNameOf, useMap } from "../lib/assets";
import { nearestDeath, phaseOf, summarizeDeaths, type Death, type DeathPhase } from "../lib/deaths";
import { duration } from "../lib/format";
import type { ModeFilter } from "../lib/profileStats";
import { numberSummary } from "../lib/strengths";
import { DEATH_MATCHES, useDeathMatches, type ReadingsState } from "../lib/strengthsData";
import { loadingError } from "../lib/retry";
import { RankSelect } from "./StrengthsPanel";
import { Empty, ErrorNote, HeroIcon, Panel, Skeleton } from "./ui";

const PHASES: { id: DeathPhase | "all"; label: string; title?: string }[] = [
  { id: "all", label: "All" },
  { id: "lane", label: "Lane", title: "Until 9:00" },
  { id: "mid", label: "Mid", title: "9:00 to 25:00" },
  { id: "late", label: "Late", title: "From 25:00" },
];
const KILLERS_SHOWN = 6;
/** How close to a dot the pointer has to be, as a share of the map's side. */
const REACH = 0.03;

/** Where, when and to whom the player died lately; a click on a death opens its replay. */
export function DeathsPanel({
  accountId,
  isOwn,
  mode,
  state,
  phase,
  onPhase,
  tier,
  onTier,
  ranks,
  heroById,
  onOpen,
}: {
  accountId: number;
  isOwn: boolean;
  mode: ModeFilter;
  /** The matches read against the picked rank. */
  state: ReadingsState;
  phase: DeathPhase | "all";
  onPhase: (phase: DeathPhase | "all") => void;
  tier: number | null;
  onTier: (tier: number | null) => void;
  ranks: Rank[] | undefined;
  heroById: Map<number, Hero>;
  onOpen: (matchId: number, time: number) => void;
}) {
  const map = useMap();
  const matches = useDeathMatches(accountId, mode);
  const radius = map.data?.radius;
  const summary = useMemo(() => (matches.data && radius ? summarizeDeaths(matches.data, accountId, radius) : null), [matches.data, accountId, radius]);
  const shown = useMemo(() => (summary?.deaths ?? []).filter((d) => phase === "all" || phaseOf(d.time) === phase), [summary, phase]);

  if (mode.id === "brawl") return <Panel title="Where"><Empty>6v6 matches only.</Empty></Panel>;
  const error = loadingError(matches, map);
  if (error) return <ErrorNote error={error} prefix="Deaths could not be loaded. " />;
  if (summary?.matches === 0) return <Panel title="Where"><Empty>No finished 6v6 matches yet.</Empty></Panel>;

  const recent = state.readings.slice(0, DEATH_MATCHES);
  const rankName = rankNameOf(ranks, tier);
  const perMatch = summary ? summary.deaths.length / summary.matches : null;
  const all = numberSummary("deaths", recent);
  const lane = numberSummary("laneDeaths", recent);
  // The strengths bring the own deaths to the rank's match length. Here the own number is the real
  // one, so it is the rank's that is brought to the length of the player's matches.
  const usual = all && perMatch ? (all.usual * perMatch) / (all.value || 1) : null;
  const compared = (label: string, own: number | null, other: number | null, title?: string) => (
    <div title={title}>
      <div className="value num">{own?.toFixed(1) ?? "–"}</div>
      <div className="label">{label}</div>
      <div className="usual num">{other != null ? `${rankName} ${other.toFixed(1)}` : state.pending ? "…" : "no comparison"}</div>
    </div>
  );

  return (
    <div className="deaths-grid">
      <Panel
        title="Where"
        aside={
          <span className="tabs" role="group" aria-label="Part of the match">
            {PHASES.map((p) => (
              <button key={p.id} type="button" className="tab" title={p.title} aria-pressed={phase === p.id} onClick={() => onPhase(p.id)}>
                {p.label}
                {summary && <span className="num"> {p.id === "all" ? summary.deaths.length : summary.deaths.filter((d) => phaseOf(d.time) === p.id).length}</span>}
              </button>
            ))}
          </span>
        }
      >
        {summary && map.data ? <DeathMap image={map.data.images.minimap} deaths={shown} heroById={heroById} base={isOwn ? "Your base" : "Own base"} onOpen={onOpen} /> : <div className="death-map" />}
      </Panel>
      <div className="stack">
        <Panel title={summary ? `Last ${summary.matches} matches` : "Last matches"} aside={<RankSelect tier={tier} onTier={onTier} ranks={ranks} />}>
          <div className="deaths-numbers">
            {compared("Deaths / match", perMatch, usual, "The rank's number is for matches as long as these")}
            {compared("By 9:00", lane?.value ?? null, lane?.usual ?? null)}
            <div>
              <div className="value num">{summary ? `${summary.deadMinutes.toFixed(1)} min` : "–"}</div>
              <div className="label">Dead / match</div>
            </div>
          </div>
        </Panel>
        <Panel title="Killed by" flush>
          {!summary ? (
            <Skeleton rows={KILLERS_SHOWN} height={30} />
          ) : summary.killers.length === 0 ? (
            <Empty>No deaths to enemy heroes.</Empty>
          ) : (
            <table className="table-tight">
              <thead>
                <tr>
                  <th>Hero</th>
                  <th className="n">Deaths</th>
                  <th className="n" title="Matches against this hero">
                    Matches
                  </th>
                </tr>
              </thead>
              <tbody>
                {summary.killers.slice(0, KILLERS_SHOWN).map((k) => (
                  <tr key={k.heroId}>
                    <td>
                      <span className="inline strong">
                        <HeroIcon hero={heroById.get(k.heroId)} />
                        {heroById.get(k.heroId)?.name ?? "?"}
                      </span>
                    </td>
                    <td className="n strong">{k.deaths}</td>
                    <td className="n muted">{k.matches}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      </div>
    </div>
  );
}

function DeathMap({
  image,
  deaths,
  heroById,
  base,
  onOpen,
}: {
  image: string;
  deaths: Death[];
  heroById: Map<number, Hero>;
  base: string;
  onOpen: (matchId: number, time: number) => void;
}) {
  const [near, setNear] = useState<Death | null>(null);
  const find = (e: React.MouseEvent) => {
    const box = e.currentTarget.getBoundingClientRect();
    return nearestDeath(deaths, (e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height, REACH);
  };
  // After a change of the filter the pointer may still rest on a death that is gone.
  const active = near && deaths.includes(near) ? near : null;
  const placed = deaths.filter((d) => d.at);
  return (
    <div
      className={`death-map${active ? " on" : ""}`}
      onPointerMove={(e) => setNear(find(e))}
      onPointerLeave={() => setNear(null)}
      onClick={(e) => {
        const hit = find(e);
        if (hit) onOpen(hit.matchId, hit.time);
      }}
    >
      <img src={image} alt="" decoding="async" />
      <svg viewBox="0 0 1000 1000" role="img" aria-label={`${placed.length} deaths on the map`}>
        {placed.map((d, i) => (
          <circle key={i} cx={(d.at?.x ?? 0) * 1000} cy={(d.at?.y ?? 0) * 1000} r={10} />
        ))}
        {active?.at && <circle className="active" cx={active.at.x * 1000} cy={active.at.y * 1000} r={13} />}
      </svg>
      <span className="death-base top">Enemy base</span>
      <span className="death-base">{base}</span>
      {active?.at && (
        <span className={`death-tip${active.at.x > 0.6 ? " left" : ""}`} style={{ left: `${active.at.x * 100}%`, top: `${active.at.y * 100}%` }}>
          {active.killerHero != null && <HeroIcon hero={heroById.get(active.killerHero)} size={22} />}
          <span className="num">{duration(active.time)}</span>
          <strong>Open replay</strong>
        </span>
      )}
    </div>
  );
}
