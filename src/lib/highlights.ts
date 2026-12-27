// The scenes of a match video worth a clip. Pure functions, so they are tested.
import { videoTime, type Recording } from "./recordings.ts";
import { fightEvents, killEvents, type ReplayPlayer } from "./replay.ts";

/** Kills this close together belong to one scene. */
const STREAK_GAP_S = 20;
/** The scene starts and ends with a little room around its kills. */
const BEFORE_S = 12;
const AFTER_S = 5;
export const MAX_HIGHLIGHTS = 3;

/** `from` and `to`: seconds in the video. */
export type Highlight = { label: string; from: number; to: number };
type Scene = { first: number; last: number; label: string; score: number };

type Match = {
  start_time: number;
  match_pauses?: { game_time_s: number; pause_duration_s: number }[] | null;
  replay?: { radius: number } | null;
  players: (ReplayPlayer & { account_id?: number })[];
};

const STREAKS: Record<number, string> = { 2: "Double kill", 3: "Triple kill", 4: "Quad kill" };

function streaks(kills: number[]): Scene[] {
  const groups: number[][] = [];
  for (const at of [...kills].sort((a, b) => a - b)) {
    const group = groups.at(-1);
    if (group && at - (group.at(-1) ?? at) <= STREAK_GAP_S) group.push(at);
    else groups.push([at]);
  }
  return groups.flatMap((g) => (g.length < 2 ? [] : [{ first: g[0]!, last: g.at(-1)!, label: STREAKS[g.length] ?? `${g.length} kills`, score: 3 * g.length }]));
}

/**
 * The best scenes in the order of the video: several kills in a row, and team fights won in which the
 * player killed or died. A streak inside a fight is one scene, named after the streak. Only the match on
 * deadlock-api.com has the times: the game renews the K/D/A the mod reads when the player presses Tab,
 * so the markers of a recording can be minutes late.
 */
export function highlights(video: Pick<Recording, "startedAt" | "durationS" | "clock" | "shiftS">, match: Match | null, accountId: number | null): Highlight[] {
  const me = match?.players.find((p) => p.account_id != null && p.account_id === accountId);
  const slot = me?.player_slot;
  if (!match || !me || slot == null) return [];
  const at = (gameS: number) => videoTime(video, match, gameS);
  const radius = match.replay?.radius;
  // Without the map's size the places say nothing; then only the time counts.
  const kills = killEvents(match.players, radius ?? 1).map((k) => (radius ? k : { ...k, at: null }));
  const scenes = streaks(kills.filter((k) => k.killer === slot).map((k) => at(k.time)));
  for (const f of fightEvents(kills)) {
    const [us, them] = me.team === 0 ? f.kills : [f.kills[1], f.kills[0]];
    if (us <= them || !f.slots.includes(slot)) continue;
    const [first, last, score] = [at(f.time), at(f.until), 2 * us - them];
    const streak = scenes.find((s) => s.first <= last && s.last >= first);
    if (!streak) scenes.push({ first, last, label: `Fight ${us} : ${them}`, score });
    else Object.assign(streak, { first: Math.min(first, streak.first), last: Math.max(last, streak.last), score: streak.score + score });
  }
  const end = video.durationS ?? 0;
  return scenes
    .filter((s) => s.first >= 0 && s.last <= end)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_HIGHLIGHTS)
    .sort((a, b) => a.first - b.first)
    .map((s) => ({ label: s.label, from: Math.max(0, s.first - BEFORE_S), to: Math.min(end, s.last + AFTER_S) }));
}

/** Whether a clip already shows most of the scene. */
export function isSaved(h: Highlight, video: Pick<Recording, "startedAt">, clips: Pick<Recording, "kind" | "startedAt" | "durationS">[]): boolean {
  return clips.some((c) => {
    if (c.kind !== "clip") return false;
    const from = (c.startedAt - video.startedAt) / 1000;
    return Math.min(h.to, from + (c.durationS ?? 0)) - Math.max(h.from, from) > (h.to - h.from) / 2;
  });
}
