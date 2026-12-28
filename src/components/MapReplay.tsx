import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Hero } from "../lib/api";
import { duration } from "../lib/format";
import type { Snapshot } from "../lib/matchDetail";
import { toggled, type Moment, type MomentKind } from "../lib/recordings";
import { fightEvents, killEvents, objectiveEvents, replayMoments, soulsCurves, statesAt, type KillEvent, type ObjectiveEvent, type ReplayPlayer } from "../lib/replay";
import { shortSouls } from "../lib/souls";
import { MomentTracks } from "./MomentStrip";
import { ReplayMap, useReplayMap, type MapPicture, type ReplayMatch } from "./ReplayMap";
import { ErrorNote, HeroIcon, Icon, Skeleton } from "./ui";

/** Game seconds per second. */
const SPEEDS = [1, 5, 15, 30];
/** A click on a moment starts this long before it. */
const LEAD_IN_S = 8;
/** How often the time, the slider and the numbers follow while playing; the map itself moves every frame. */
const CLOCK_MS = 200;
/** What just happened, newest first; the box cuts off what it has no room for. */
const FEED_ROWS = 8;
const KINDS: MomentKind[] = ["kill", "death", "objective", "fight"];

type Player = ReplayPlayer & { stats?: Snapshot[] | null };
type Props = {
  match: ReplayMatch;
  players: Player[];
  heroById: Map<number, Hero>;
  homeTeam: number;
  teamTitle: (team: number) => string;
  nameOf: (heroId: number) => string;
  /** Whose kills and deaths the timeline shows at first. */
  focusSlot: number | null;
  /** Where the clock stands at first, in seconds; it starts a little before. */
  startAt?: number;
};

/** The match on the minimap with both teams beside it, and one timeline as in the recordings player. */
export function MapReplay(props: Props) {
  const { map, missing, error } = useReplayMap(props.match);
  if (missing) return <p className="small muted flat">{missing}</p>;
  if (error) return <ErrorNote error={error} prefix="Map not available. " />;
  if (!map) return <Skeleton rows={1} height={360} />;
  return <Replay map={map} {...props} />;
}

function Replay({ map, match, players, heroById, homeTeam, teamTitle, nameOf, focusSlot, startAt }: Props & { map: MapPicture }) {
  const end = match.duration_s;
  const radius = match.replay?.radius ?? 1;
  const kills = useMemo(() => killEvents(players, radius), [players, radius]);
  const objectives = useMemo(() => objectiveEvents(match.objectives ?? [], match.mid_boss ?? []), [match.objectives, match.mid_boss]);
  const fights = useMemo(() => fightEvents(kills), [kills]);
  const curves = useMemo(() => soulsCurves(players), [players]);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(5);
  /** The player the timeline and the ring on the map follow; null for everyone. */
  const [slot, setSlot] = useState(focusSlot);
  const [hidden, setHidden] = useState<ReadonlySet<MomentKind>>(new Set());
  /** The time on the clock and the slider; `now` runs ahead of it between two updates. */
  const [shown, setShown] = useState(startAt == null ? 0 : Math.max(0, startAt - LEAD_IN_S));
  const now = useRef(shown);
  const draw = useRef<() => void>(() => {});

  const all = useMemo(() => replayMoments(players, kills, objectives, fights, slot, homeTeam), [players, kills, objectives, fights, slot, homeTeam]);
  const moments = useMemo(() => all.filter((m) => !hidden.has(m.kind)), [all, hidden]);
  const states = statesAt(players, kills, curves, shown);

  const seek = useCallback(
    (time: number) => {
      now.current = Math.min(end, Math.max(0, time));
      setShown(now.current);
      draw.current();
    },
    [end],
  );
  const open = useCallback(
    (m: Moment) => {
      seek(m.at - LEAD_IN_S);
      setPlaying(true);
    },
    [seek],
  );
  const toggle = () => {
    if (!playing && now.current >= end) seek(0);
    setPlaying(!playing);
  };

  useEffect(() => {
    if (!playing) return;
    let frame = 0;
    let before = performance.now();
    let clock = before;
    const step = (at: number) => {
      now.current = Math.min(end, now.current + (Math.max(0, at - before) / 1000) * speed);
      before = at;
      draw.current();
      const done = now.current >= end;
      if (done || at - clock >= CLOCK_MS) {
        clock = at;
        setShown(now.current);
      }
      if (done) setPlaying(false);
      else frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      setShown(now.current);
    };
  }, [playing, speed, end]);

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const on = e.target;
    if (e.ctrlKey || e.altKey || e.metaKey || (on instanceof HTMLInputElement && on.type !== "range")) return;
    const slider = on instanceof HTMLInputElement;
    // A focused button keeps the space bar for itself.
    if (e.key === " " && !(on instanceof HTMLButtonElement)) toggle();
    else if (e.key === "ArrowLeft" && !slider) seek(now.current - 10);
    else if (e.key === "ArrowRight" && !slider) seek(now.current + 10);
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const down = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, []);

  // A little room, so pressing again while it plays leads on and not to the same moment.
  const next = moments.find((m) => m.at - LEAD_IN_S > shown + 1);
  const previous = moments.filter((m) => m.at - LEAD_IN_S < shown - 3 * speed).at(-1);
  const teams = [homeTeam, homeTeam === 0 ? 1 : 0];

  return (
    <div className="recording">
      <div className="replay-stage">
        <ReplayMap map={map} match={match} players={players} kills={kills} heroById={heroById} focusSlot={slot} now={now} draw={draw} label={`Positions of all players at ${duration(shown)}`} />
        <div className="replay-side">
          <div className="replay-teams">
            {teams.map((team) => {
              const members = states.filter((s) => s.player.team === team);
              const souls = members.reduce((sum, s) => sum + (s.souls ?? 0), 0);
              return (
                <section key={team}>
                  <header className="replay-team-head">
                    <span className={`replay-team t${team}`}>{teamTitle(team)}</span>
                    <strong className="num">{kills.filter((k) => k.team === team && k.time <= shown).length}</strong>
                    <span className="num small muted" title="Souls, estimated between the game's snapshots">
                      {shortSouls(souls)}
                    </span>
                  </header>
                  {members.map(({ player, kills: k, deaths: d, souls: s, back }) => {
                    const on = player.player_slot != null && player.player_slot === slot;
                    return (
                      <button
                        key={player.hero_id}
                        type="button"
                        className={`replay-row${back != null ? " dead" : ""}`}
                        aria-pressed={on}
                        title={on ? "Show everyone's kills" : `Show ${nameOf(player.hero_id)}'s kills and deaths`}
                        onClick={() => setSlot(on ? null : (player.player_slot ?? null))}
                      >
                        <HeroIcon hero={heroById.get(player.hero_id)} size={24} />
                        <span className="ellipsis">{nameOf(player.hero_id)}</span>
                        <span className="num">{back != null ? <span className="bad">{back} s</span> : `${k}/${d}`}</span>
                        <span className="num muted">{s == null ? "–" : shortSouls(s)}</span>
                      </button>
                    );
                  })}
                </section>
              );
            })}
          </div>
          <Feed kills={kills} objectives={objectives} time={shown} players={players} heroById={heroById} teamTitle={teamTitle} />
        </div>
      </div>
      <div className="recording-controls">
        <MomentTracks
          kinds={KINDS}
          moments={all}
          hidden={hidden}
          end={end}
          now={shown}
          step={1}
          label="Match time"
          heroById={heroById}
          onOpen={open}
          onSeek={seek}
          onToggle={(kind) => setHidden((before) => toggled(before, kind))}
          plain={slot == null}
        />
        <div className="recording-bar">
          <button type="button" className="icon-btn" aria-label="Previous moment" title="Previous moment" disabled={!previous} onClick={() => previous && open(previous)}>
            <Icon name="previous" />
          </button>
          <button type="button" className="btn replay-play" aria-label={playing ? "Pause" : "Play"} onClick={toggle}>
            <Icon name={playing ? "pause" : "play"} />
          </button>
          <button type="button" className="icon-btn" aria-label="Next moment" title="Next moment" disabled={!next} onClick={() => next && open(next)}>
            <Icon name="next" />
          </button>
          <span className="num small replay-clock">
            {duration(shown)} <span className="muted">/ {duration(end)}</span>
          </span>
          <div className="tabs" role="group" aria-label="Speed">
            {SPEEDS.map((s) => (
              <button key={s} type="button" className="tab num" aria-pressed={speed === s} onClick={() => setSpeed(s)}>
                {s}×
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** The last kills and objectives up to now, like the game's own list of them. */
function Feed({
  kills,
  objectives,
  time,
  players,
  heroById,
  teamTitle,
}: {
  kills: KillEvent[];
  objectives: ObjectiveEvent[];
  time: number;
  players: ReplayPlayer[];
  heroById: Map<number, Hero>;
  teamTitle: (team: number) => string;
}) {
  const last = [...kills, ...objectives]
    .filter((e) => e.time <= time)
    .sort((a, b) => b.time - a.time)
    .slice(0, FEED_ROWS);
  const heroOf = (slot: number | null) => heroById.get(players.find((p) => p.player_slot === slot)?.hero_id ?? -1);
  return (
    <ul className="replay-feed" aria-label="What just happened">
      {last.map((e) => (
        <li key={`${e.time}-${e.kind === "kill" ? e.victim : `${e.team}-${e.id}`}`}>
          <span className="num muted">{duration(e.time)}</span>
          <span className={`replay-team t${e.team}`} title={teamTitle(e.team)} />
          {e.kind === "kill" ? (
            <>
              {e.killer != null ? <HeroIcon hero={heroOf(e.killer)} size={20} /> : <span className="muted">No hero</span>}
              <span className="muted">killed</span>
              <HeroIcon hero={heroOf(e.victim)} size={20} />
            </>
          ) : (
            <span className="ellipsis">{e.label}</span>
          )}
        </li>
      ))}
    </ul>
  );
}
