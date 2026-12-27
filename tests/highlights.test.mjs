import assert from "node:assert/strict";
import test from "node:test";
import { highlights, isSaved } from "../src/lib/highlights.ts";

const video = { startedAt: 1_000_000, durationS: 1800, clock: [[0, 0]], shiftS: null, markers: [] };
const ME = 7;
/** `deaths`: [time, victim's slot, killer's slot]; slots 1 to 6 are ours, the player is 1. */
const match = (deaths, replay = null) => ({
  start_time: 0,
  replay,
  players: Array.from({ length: 12 }, (_, i) => ({
    account_id: i === 0 ? ME : 100 + i,
    player_slot: i + 1,
    team: i < 6 ? 0 : 1,
    hero_id: i,
    death_details: deaths.filter(([, victim]) => victim === i + 1).map(([game_time_s, , killer_player_slot, x = 0]) => ({ game_time_s, killer_player_slot, death_pos: { x, y: 0 } })),
  })),
});

test("kills of the player in a row are a scene, single ones are not", () => {
  const kills = [100, 118, 300, 600, 610, 630].map((at) => [at, 7, 1]);
  assert.deepEqual(highlights(video, match([...kills, [305, 8, 2]], { radius: 10000 }), ME), [
    { label: "Double kill", from: 88, to: 123 },
    { label: "Triple kill", from: 588, to: 635 },
  ]);
});

test("the late markers of a recording make no scene", () => {
  const markers = [100, 110].map((at) => ({ at, kind: "kill" }));
  assert.deepEqual(highlights({ ...video, markers }, null, ME), []);
});

test("a won fight counts when the player was in it, a lost or someone else's does not", () => {
  const won = [[200, 7, 1], [205, 8, 2], [210, 9, 3], [212, 2, 10]];
  const lost = [[500, 7, 1], [505, 1, 8], [510, 2, 9]];
  const others = [[800, 7, 2], [805, 8, 3], [810, 9, 4]];
  assert.deepEqual(highlights(video, match([...won, ...lost, ...others]), ME), [{ label: "Fight 3 : 1", from: 188, to: 217 }]);
});

test("a streak inside a fight is one scene", () => {
  assert.deepEqual(highlights(video, match([[195, 9, 2], [200, 7, 1], [210, 8, 1]]), ME), [{ label: "Double kill", from: 183, to: 215 }]);
});

test("kills far apart on the map are no fight", () => {
  const apart = [[200, 7, 1, -9000], [205, 8, 2, 0], [210, 9, 3, 9000]];
  assert.equal(highlights(video, match(apart, { radius: 10000 }), ME).length, 0);
  assert.equal(highlights(video, match(apart), ME).length, 1);
});

test("the three best stay, in the order of the video and inside it", () => {
  // The last two lie past the end of the video.
  const kills = [5, 10, 200, 210, 400, 410, 600, 610, 1810, 1815, 1820].map((at) => [at, 7, 1]);
  const triples = [420, 620].map((at) => [at, 8, 1]);
  const found = highlights(video, match([...kills, ...triples]), ME);
  assert.deepEqual(found.map((h) => h.label), ["Double kill", "Triple kill", "Triple kill"]);
  assert.equal(found[0].from, 0);
});

test("a clip of the scene is recognised, one of another scene is not", () => {
  const h = { label: "Double kill", from: 100, to: 130 };
  const clip = (fromS, durationS) => ({ kind: "clip", startedAt: video.startedAt + fromS * 1000, durationS });
  assert.equal(isSaved(h, video, [clip(98, 32)]), true);
  assert.equal(isSaved(h, video, [clip(120, 60)]), false);
  assert.equal(isSaved(h, video, [{ ...clip(98, 32), kind: "added" }]), false);
});
