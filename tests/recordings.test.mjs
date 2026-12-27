import assert from "node:assert/strict";
import test from "node:test";
import { dayLabel, fileSize, gameTime, matchOf, moments, recordingBytes, shiftFor, videoTime } from "../src/lib/recordings.ts";

const video = { startedAt: 1_000_000_000, durationS: 1800, clock: [], shiftS: null, markers: [] };

test("the mod's clock places a moment, also after a pause", () => {
  const match = { start_time: 0, match_pauses: [] };
  const v = { ...video, clock: [[5, 60], [700, 700]] };
  assert.equal(videoTime(v, match, 100), 45);
  assert.equal(videoTime(v, match, 710), 710);
  // Before the first pair the clock is counted back.
  assert.equal(videoTime(v, match, 50), -5);
  assert.equal(videoTime({ ...v, shiftS: -2 }, match, 100), 43);
});

test("without it the start time does, plus the pauses so far", () => {
  const match = { start_time: 1_000_000, match_pauses: [{ game_time_s: 300, pause_duration_s: 40 }] };
  assert.equal(videoTime(video, match, 100), 144);
  assert.equal(videoTime(video, match, 400), 484);
});

test("the match clock at a place in the video is the way back", () => {
  const paused = { start_time: 1_000_000, match_pauses: [{ game_time_s: 300, pause_duration_s: 40 }] };
  const exact = { ...video, clock: [[5, 60], [700, 700]], shiftS: 3 };
  for (const [v, match] of [[video, paused], [exact, paused]])
    for (const at of [80, 290, 299, 750]) assert.equal(gameTime(v, match, videoTime(v, match, at)), at);
  // The clock stands still during a pause.
  assert.equal(gameTime(video, paused, 44 + 300 + 20), 300);
  assert.equal(gameTime({ ...exact, clock: [[0, 0], [340, 300]] }, paused, 323), 300);
});

test("the hideout's clock at the start of an old recording does not count", () => {
  const v = { ...video, clock: [[1.1, 155], [6.2, 155], [71.6, 1]] };
  assert.equal(Math.round(videoTime(v, { start_time: 0 }, 200)), 271);
  assert.equal(Math.round(gameTime(v, { start_time: 0 }, 271)), 200);
});

test("days", () => {
  const now = new Date(2026, 11, 26, 1).getTime();
  assert.equal(dayLabel(new Date(2026, 11, 26, 0, 5).getTime(), now), "Today");
  assert.equal(dayLabel(new Date(2026, 11, 25, 23).getTime(), now), "Yesterday");
  assert.equal(dayLabel(new Date(2026, 11, 22, 12).getTime(), now), "Tue, Dec 22");
});

test("a video belongs to the match it shows most of", () => {
  const history = [
    { match_id: 1, start_time: 997_000, match_duration_s: 3100 },
    { match_id: 2, start_time: 1_000_300, match_duration_s: 2000 },
    { match_id: 3, start_time: 990_000, match_duration_s: 1500 },
  ];
  assert.equal(matchOf(video, history)?.match_id, 2);
  assert.equal(matchOf({ startedAt: 5e12, durationS: 600 }, history), null);
  // Picked by hand: only a video whose date does not fit starts with the match.
  assert.equal(shiftFor(video, history[1]), 0);
  const edited = { ...video, startedAt: 5e12 };
  assert.equal(videoTime({ ...edited, shiftS: shiftFor(edited, history[1]) }, history[1], 90), 90);
});

test("kills and deaths come from the match, never from the late markers of old recordings", () => {
  const death = (t, killer) => ({ game_time_s: t, killer_player_slot: killer });
  const match = {
    start_time: 1_000_000 - 44,
    players: [
      { account_id: 7, player_slot: 1, hero_id: 10, team: 0, death_details: [death(200, 9)] },
      { account_id: 8, player_slot: 9, hero_id: 20, team: 1, death_details: [death(100, 1), death(150, 2), death(1900, 1)] },
    ],
  };
  const objectives = [{ kind: "objective", time: 300, team: 0, id: 1, label: "Guardian" }, { kind: "objective", time: 400, team: 1, id: -1, label: "Mid boss" }];
  const markers = [{ at: 103, kind: "kill" }, { at: 120, kind: "mark" }, { at: 205, kind: "assist" }];
  const seen = moments({ ...video, markers }, match, objectives, 7);
  assert.deepEqual(seen.map((m) => [m.kind, m.at]), [["kill", 100], ["mark", 120], ["death", 200], ["objective", 300], ["objective", 400]]);
  assert.deepEqual([seen[0].heroId, seen[1].marker, seen[2].heroId, seen[3].ours, seen[4].ours], [20, 1, 20, true, false]);
  // Somebody else's match, or none yet: only the player's own marks.
  for (const m of [match, null]) assert.deepEqual(moments({ ...video, markers }, m, objectives, 99).map((x) => x.kind), ["mark"]);
});

test("sizes", () => {
  assert.equal(fileSize(recordingBytes(12, 35)), "3.2 GB");
  assert.equal(fileSize(340e6), "340 MB");
  assert.equal(fileSize(41e9), "41 GB");
});
