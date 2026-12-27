// Match videos: where a moment of the match is in the video, and what happened when. Pure functions,
// so they are tested.
import type { ObjectiveEvent, ReplayPlayer } from "./replay";

export type MarkerKind = "mark" | "kill" | "death" | "assist";
/** `at`: seconds in the video. */
export type Marker = { at: number; kind: MarkerKind };

/** A video as `list_recordings` returns it. */
export type Recording = {
  id: string;
  /** `added`: the player's own video, for example from OBS. */
  kind: "recording" | "clip" | "added";
  file: string;
  matchId: number | null;
  heroKey: string | null;
  matchMode: string | null;
  /** Unix time in milliseconds of the first picture. */
  startedAt: number;
  /** null while it is being recorded. */
  durationS: number | null;
  /** Pairs of seconds in the video and seconds on the match clock. */
  clock: [number, number][];
  /** Seconds the player moved the match's moments by. */
  shiftS: number | null;
  markers: Marker[];
  keep: boolean;
  /** Seconds in the video inside the highlights hidden from the suggested clips. */
  hidden: number[];
  sizeBytes: number;
  missing: boolean;
  /** Unix time in milliseconds from which the age limit deletes it. */
  deletesAt: number | null;
  /** Whether `recording://<id>.jpg` exists. */
  picture: boolean;
};

export type Limits = { count: number | null; days: number | null; gigabytes: number | null };
export type Cleanup = { count: number; bytes: number };
export type RecordingSettings = {
  enabled: boolean;
  /** null: as large as the game. */
  maxHeight: number | null;
  fps: number;
  mbit: number;
  sound: "game" | "everything" | "off";
  microphone: boolean;
  overlayInVideo: boolean;
  /** "" when off. */
  hotkeyMark: string;
  folder: string | null;
  limits: Limits;
};
export type RecorderState = { phase: "off" | "waiting" | "recording"; since: number | null; problem: string | null };

/** Sound takes this much on top of the picture. */
const SOUND_MBIT = 0.16;

/** The file size of a recording in bytes. */
export function recordingBytes(mbit: number, minutes: number): number {
  return ((mbit + SOUND_MBIT) * 1e6 * minutes * 60) / 8;
}

/** `12 340 000 000` → `12 GB`; below ten with one decimal. */
export function fileSize(bytes: number): string {
  const [value, unit] = bytes >= 1e9 ? [bytes / 1e9, "GB"] : [bytes / 1e6, "MB"];
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${unit}`;
}

// ---------------------------------------------------------------- match time in the video

type Pause = { game_time_s: number; pause_duration_s: number };
type MatchTimes = { start_time: number; match_pauses?: Pause[] | null };

/**
 * The match clock starts this long after the API's `start_time`: 44 to 46 seconds in the six matches
 * whose log had both.
 */
const CLOCK_START_S = 44;

/**
 * The pairs that belong to the match. Up to 0.3.3 a recording began while the match loaded, with the
 * clock of the hideout before it. The match clock never goes back, so what lies before such a step is
 * not from the match.
 */
function matchClock(clock: Recording["clock"]): Recording["clock"] {
  let first = 0;
  clock.forEach(([, at], i) => {
    if (at < (clock[i - 1]?.[1] ?? 0)) first = i;
  });
  return clock.slice(first);
}

/** Where a moment of the match is in the video, in seconds; may lie outside of it. */
export function videoTime(video: Pick<Recording, "startedAt" | "clock" | "shiftS">, match: MatchTimes, gameS: number): number {
  const shift = video.shiftS ?? 0;
  // The clock the mod read while recording is exact, also after a pause: the last pair before counts.
  const pairs = matchClock(video.clock);
  const pair = pairs.filter(([, clock]) => clock <= gameS).at(-1) ?? pairs[0];
  if (pair) return pair[0] + gameS - pair[1] + shift;
  const paused = (match.match_pauses ?? []).reduce((sum, p) => (p.game_time_s <= gameS ? sum + p.pause_duration_s : sum), 0);
  return match.start_time + CLOCK_START_S + gameS + paused - video.startedAt / 1000 + shift;
}

/** What the match clock says at `at` seconds in the video; the way back from `videoTime`. */
export function gameTime(video: Pick<Recording, "startedAt" | "clock" | "shiftS">, match: MatchTimes, at: number): number {
  const time = at - (video.shiftS ?? 0);
  const pairs = matchClock(video.clock);
  const i = Math.max(0, pairs.filter(([seconds]) => seconds <= time).length - 1);
  const pair = pairs[i];
  // During a pause the clock stands still, at what the next pair goes on with.
  if (pair) return Math.min(pair[1] + time - pair[0], pairs[i + 1]?.[1] ?? Infinity);
  let game = video.startedAt / 1000 + time - match.start_time - CLOCK_START_S;
  for (const p of [...(match.match_pauses ?? [])].sort((a, b) => a.game_time_s - b.game_time_s))
    if (game > p.game_time_s) game = Math.max(p.game_time_s, game - p.pause_duration_s);
  return game;
}

/** The match a video shows: the one it overlaps longest, with at least a minute in common. */
export function matchOf<T extends { start_time: number; match_duration_s?: number | null }>(video: Pick<Recording, "startedAt" | "durationS">, matches: T[]): T | null {
  const from = video.startedAt / 1000;
  const to = from + (video.durationS ?? 0);
  let best: { match: T; common: number } | null = null;
  for (const match of matches) {
    const start = match.start_time;
    const common = Math.min(to, start + CLOCK_START_S + (match.match_duration_s ?? 0)) - Math.max(from, start);
    if (common >= 60 && common > (best?.common ?? 0)) best = { match, common };
  }
  return best?.match ?? null;
}

/**
 * The shift for a match picked by hand. A video that was edited or uploaded has a date that says
 * nothing about the match; then the two start together, and the player moves them from there.
 */
export function shiftFor(video: Pick<Recording, "startedAt" | "durationS" | "clock">, match: { start_time: number; match_duration_s?: number | null }): number {
  return video.clock.length > 0 || matchOf(video, [match]) ? 0 : Math.round(-videoTime({ ...video, shiftS: 0 }, match, 0));
}

// ---------------------------------------------------------------- the list

/** Which picture stands for a video, in seconds: shortly before the first kill, else from the middle. */
export function pictureTime(video: Pick<Recording, "durationS" | "markers">): number {
  const end = video.durationS ?? 0;
  const kill = video.markers.find((m) => m.kind === "kill" && m.at > 1 && m.at < end);
  return kill ? kill.at - 1 : end / 2;
}

/** "Today", "Yesterday" or "Mon, Dec 22". */
export function dayLabel(unixMs: number, nowMs: number): string {
  const day = new Date(unixMs);
  const back = (days: number) => new Date(new Date(nowMs).setDate(new Date(nowMs).getDate() - days)).toDateString();
  if (day.toDateString() === back(0)) return "Today";
  if (day.toDateString() === back(1)) return "Yesterday";
  return day.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

// ---------------------------------------------------------------- moments

export const MOMENT_KINDS = ["mark", "kill", "death", "assist", "objective", "fight"] as const;
export type MomentKind = (typeof MOMENT_KINDS)[number];
export type Moment = {
  kind: MomentKind;
  /** Seconds in the video. */
  at: number;
  /** The other hero of a kill or death. */
  heroId: number | null;
  /** What was taken, for objectives; the kills of both sides, for fights. */
  label: string | null;
  /** Whether the player's team scored it, for objectives, or had more kills, for fights. */
  ours: boolean;
  /** Place in the video's own markers, for the ones set by the player. */
  marker: number | null;
};

type MatchPlayers = MatchTimes & {
  players: (ReplayPlayer & { account_id?: number })[];
};

/**
 * Everything worth jumping to, in order. Kills, deaths and assists come from the mod at first; once
 * the match is on deadlock-api.com, its exact times and heroes replace the kills and deaths. It names
 * nobody for assists, so those stay.
 */
export function moments(
  video: Pick<Recording, "startedAt" | "durationS" | "clock" | "shiftS" | "markers">,
  match: MatchPlayers | null,
  objectives: ObjectiveEvent[],
  accountId: number | null,
): Moment[] {
  const me = match?.players.find((p) => p.account_id != null && p.account_id === accountId);
  const out = video.markers.flatMap((m, i): Moment[] =>
    me && (m.kind === "kill" || m.kind === "death")
      ? []
      : [{ kind: m.kind, at: m.at, heroId: null, label: null, ours: true, marker: m.kind === "mark" ? i : null }],
  );
  if (match && me) {
    const add = (kind: MomentKind, gameS: number, rest: Partial<Moment>) =>
      out.push({ kind, at: videoTime(video, match, gameS), heroId: null, label: null, ours: true, marker: null, ...rest });
    const heroOf = (slot: number | null | undefined) => match.players.find((p) => slot != null && p.player_slot === slot)?.hero_id ?? null;
    for (const d of me.death_details ?? []) add("death", d.game_time_s, { heroId: heroOf(d.killer_player_slot), ours: false });
    for (const p of match.players) {
      if (p.team === me.team || me.player_slot == null) continue;
      for (const d of p.death_details ?? []) if (d.killer_player_slot === me.player_slot) add("kill", d.game_time_s, { heroId: p.hero_id });
    }
    for (const o of objectives) add("objective", o.time, { label: o.label, ours: o.team === me.team });
  }
  const end = video.durationS ?? 0;
  return out.filter((m) => m.at >= 0 && m.at <= end).sort((a, b) => a.at - b.at);
}
