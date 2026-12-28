import { useEffect, useMemo, useRef, type RefObject } from "react";
import type { Hero } from "../lib/api";
import { useMap } from "../lib/assets";
import {
  objectivePlace,
  onThisMap,
  positionAt,
  REGULAR_MODE,
  tracks,
  type KillEvent,
  type ObjectivePositions,
  type ReplayData,
  type ReplayMidBoss,
  type ReplayObjective,
  type ReplayPlayer,
  type Track,
} from "../lib/replay";
import { loadingError } from "../lib/retry";

/** Length of the line behind each player. */
const TRAIL_S = 10;
const ICON_SIZE = 24;

export type ReplayMatch = {
  duration_s: number;
  game_mode?: number | null;
  replay?: ReplayData | null;
  objectives?: ReplayObjective[] | null;
  mid_boss?: ReplayMidBoss[] | null;
};
export type MapPicture = { image: string; positions: ObjectivePositions };

/** The map a match can be shown on, or why not. All empty while it loads. */
export function useReplayMap(match: ReplayMatch | null): { map: MapPicture | null; missing: string | null; error: Error | null } {
  const map = useMap();
  const missing = !match
    ? null
    : !match.replay
      ? "deadlock-api.com has no player positions for this match."
      : match.game_mode !== REGULAR_MODE
        ? "Only regular matches have a replay, not other game modes."
        : map.data && !onThisMap(map.data.objective_positions, match.objectives ?? [])
          ? "This match was played on an older map."
          : null;
  const ready = match && !missing && map.data;
  return { map: ready ? { image: ready.images.minimap, positions: ready.objective_positions } : null, missing, error: loadingError(map) };
}

/**
 * Every player's place at one moment, with the way there, objectives and deaths. Whoever owns the
 * clock writes the match second into `now` and calls `draw`: a slider, its own playback or a video.
 */
export function ReplayMap({
  map,
  match,
  players,
  kills,
  heroById,
  focusSlot,
  now,
  draw,
  label,
}: {
  map: MapPicture;
  match: ReplayMatch;
  players: ReplayPlayer[];
  kills: KillEvent[];
  heroById: Map<number, Hero>;
  focusSlot: number | null;
  now: RefObject<number>;
  draw: RefObject<() => void>;
  label: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const ways = useMemo(() => (match.replay ? tracks(match.replay, players, match.duration_s) : []), [match.replay, players, match.duration_s]);
  const buildings = useMemo(
    () =>
      (match.objectives ?? []).flatMap((o) => {
        const at = objectivePlace(map.positions, o.team, o.team_objective_id);
        return at ? [{ at, team: o.team, gone: o.destroyed_time_s || Infinity }] : [];
      }),
    [match.objectives, map.positions],
  );

  // The canvas: sized to its box, redrawn when something it shows changes.
  useEffect(() => {
    const el = canvas.current;
    const g = el?.getContext("2d");
    if (!el || !g) return;
    const css = getComputedStyle(el);
    const colors = {
      teams: [css.getPropertyValue("--amber"), css.getPropertyValue("--sapphire")],
      focus: css.getPropertyValue("--gold"),
      ground: css.getPropertyValue("--bg"),
      text: css.getPropertyValue("--text"),
    };
    const icons = new Map<number, HTMLImageElement>();
    for (const way of ways) {
      const src = heroById.get(way.heroId)?.images.icon_image_small_webp ?? heroById.get(way.heroId)?.images.icon_image_small;
      if (!src || icons.has(way.heroId)) continue;
      const img = new Image();
      img.onload = () => draw.current();
      img.src = src;
      icons.set(way.heroId, img);
    }
    // The player in focus is drawn last, so nobody covers them.
    const ordered = [...ways].sort((a, b) => Number(a.slot === focusSlot) - Number(b.slot === focusSlot));
    draw.current = () => drawMap(g, el, { time: now.current, ways: ordered, kills, buildings, icons, colors, focusSlot });
    const resize = () => {
      const box = el.getBoundingClientRect();
      const side = Math.round(box.width * window.devicePixelRatio);
      if (side > 0 && el.width !== side) el.width = el.height = side;
      draw.current();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => {
      observer.disconnect();
      draw.current = () => {};
    };
  }, [ways, kills, buildings, heroById, focusSlot, now, draw]);

  return (
    <div className="replay-map">
      <img src={map.image} alt="" decoding="async" />
      <canvas ref={canvas} role="img" aria-label={label} />
    </div>
  );
}

// ---------------------------------------------------------------- drawing

type Scene = {
  time: number;
  ways: Track[];
  kills: KillEvent[];
  buildings: { at: { x: number; y: number }; team: number; gone: number }[];
  icons: Map<number, HTMLImageElement>;
  colors: { teams: string[]; focus: string; ground: string; text: string };
  focusSlot: number | null;
};

function drawMap(g: CanvasRenderingContext2D, el: HTMLCanvasElement, s: Scene) {
  const side = el.width;
  const px = side / Math.max(1, el.clientWidth);
  const teamColor = (team: number) => s.colors.teams[team] ?? s.colors.text;
  g.clearRect(0, 0, side, side);
  g.lineCap = g.lineJoin = "round";

  for (const b of s.buildings) {
    const r = 5 * px;
    const standing = s.time < b.gone;
    g.globalAlpha = standing ? 1 : 0.35;
    g.beginPath();
    g.rect(b.at.x * side - r, b.at.y * side - r, 2 * r, 2 * r);
    g.fillStyle = standing ? teamColor(b.team) : s.colors.ground;
    g.fill();
    g.lineWidth = 1.5 * px;
    g.strokeStyle = standing ? s.colors.ground : teamColor(b.team);
    g.stroke();
  }

  const last = Math.floor(s.time);
  for (const way of s.ways) {
    const here = positionAt(way, s.time);
    if (!here) continue;
    const inFocus = way.slot === s.focusSlot;
    g.globalAlpha = 0.55;
    g.lineWidth = (inFocus ? 3 : 2) * px;
    g.strokeStyle = teamColor(way.team);
    g.beginPath();
    g.moveTo(here.x * side, here.y * side);
    let from = here;
    for (let t = last; t >= Math.max(0, last - TRAIL_S); t--) {
      const point = positionAt(way, t);
      // Stop at a respawn or a teleport.
      if (!point || Math.hypot(point.x - from.x, point.y - from.y) > 0.12) break;
      g.lineTo(point.x * side, point.y * side);
      from = point;
    }
    g.stroke();
  }

  g.globalAlpha = 1;
  for (const way of s.ways) {
    const here = positionAt(way, s.time);
    if (!here) continue;
    const inFocus = way.slot === s.focusSlot;
    const r = ((ICON_SIZE + (inFocus ? 4 : 0)) / 2) * px;
    // Players in the base stay whole at the map's edge.
    const edge = r + 4 * px;
    const inside = (v: number) => Math.min(side - edge, Math.max(edge, v * side));
    const [x, y] = [inside(here.x), inside(here.y)];
    const icon = s.icons.get(way.heroId);
    g.beginPath();
    g.arc(x, y, r, 0, 2 * Math.PI);
    g.fillStyle = s.colors.ground;
    g.fill();
    if (icon?.complete && icon.naturalWidth > 0) {
      g.save();
      g.clip();
      g.drawImage(icon, x - r, y - r, 2 * r, 2 * r);
      g.restore();
    }
    g.lineWidth = 2.5 * px;
    g.strokeStyle = teamColor(way.team);
    g.stroke();
    if (inFocus) {
      g.beginPath();
      g.arc(x, y, r + 2.5 * px, 0, 2 * Math.PI);
      g.lineWidth = 2 * px;
      g.strokeStyle = s.colors.focus;
      g.stroke();
    }
  }

  // Where players lie dead, until they respawn.
  for (const k of s.kills) {
    if (!k.at || s.time < k.time || s.time >= k.until) continue;
    const [x, y, r] = [k.at.x * side, k.at.y * side, 5 * px];
    g.beginPath();
    g.moveTo(x - r, y - r);
    g.lineTo(x + r, y + r);
    g.moveTo(x + r, y - r);
    g.lineTo(x - r, y + r);
    // A dark edge keeps the cross readable on top of a hero.
    g.lineWidth = 5 * px;
    g.strokeStyle = s.colors.ground;
    g.stroke();
    g.lineWidth = 2.5 * px;
    g.strokeStyle = teamColor(k.team === 0 ? 1 : 0);
    g.stroke();
  }
}
