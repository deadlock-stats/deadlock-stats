import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileOf, keyOf, unpack } from "../demo/recorded.ts";
import { LANE_END_S } from "../src/lib/phases.ts";
import { readMatch } from "../src/lib/strengths.ts";
import { positionAt, tracks } from "../src/lib/replay.ts";
import { matchById, matchesOf, OWN, people, replayOf, setCurve } from "../demo/world.ts";

const data = new URL("../demo/public/data/", import.meta.url);
const read = (path) => {
  const key = keyOf(path);
  return unpack(JSON.parse(readFileSync(new URL(`${fileOf(key)}.json`, data), "utf8"))[key]);
};

test("the recording answers what a hero's page asks for, for every hero", () => {
  const time = "min_unix_timestamp=1766000000";
  for (const { id, name } of read("/v1/assets/heroes?only_active=true")) {
    for (const path of [
      `/v1/analytics/item-stats?${time}&hero_id=${id}&max_bought_at_s=600&min_matches=1`,
      `/v1/analytics/item-stats?${time}&hero_id=${id}&min_bought_at_s=1500&min_matches=1`,
      `/v1/analytics/item-permutation-stats?${time}&hero_id=${id}&comb_size=2&min_matches=500`,
      `/v1/analytics/ability-order-tree?${time}&hero_id=${id}&min_matches=100`,
      `/v1/analytics/hero-build-stats?hero_ids=${id}&min_matches=50&${time}`,
      `/v1/builds?hero_id=${id}&only_latest=true&sort_by=weekly_favorites&limit=100&${time}`,
    ]) assert.ok(read(path)?.length, `${name}: ${path}`);
  }
});

test("the recording holds nothing written by or about players, and every picture is there", () => {
  for (const file of readdirSync(data)) {
    const text = readFileSync(new URL(file, data), "utf8");
    assert.doesNotMatch(text, /account_id|"description"|"annotation"|https?:/, file);
    for (const [, picture] of text.matchAll(/"(img\/[^"]+)"/g)) assert.ok(existsSync(new URL(`../${picture}`, data)), picture);
  }
});

test("a match looks the same from a player's list and opened by its id", () => {
  setCurve(read("/v1/analytics/player-performance-curve?resolution=0&min_average_badge=61&max_average_badge=66"));
  for (const { id } of people) {
    const [last] = matchesOf(id, 1);
    assert.equal(matchById(last.id), last);
    assert.equal(last.players.length, 12);
    assert.ok(last.players.some((p) => p.account_id === id));
  }
  for (const { id } of people) for (const m of matchesOf(id)) assert.equal(new Set(m.players.map((p) => p.account_id)).size, 12, `a player twice in ${m.id}`);
  assert.ok(matchesOf(OWN).every((m, i, all) => i === 0 || (m.start < all[i - 1].start && m.id < all[i - 1].id)), "newest first");
});

test("the map replay has everyone on the map, and off it only while dead", () => {
  setCurve(read("/v1/analytics/player-performance-curve?resolution=0&min_average_badge=61&max_average_badge=66"));
  for (const m of matchesOf(OWN, 5)) {
    const players = m.players.map((p) => ({ player_slot: p.slot, hero_id: p.hero_id, team: p.team, death_details: p.death_details.map((d) => ({ game_time_s: d.game_time_s, death_duration_s: d.duration })) }));
    for (const track of tracks(replayOf(m, 10752), players, m.duration)) {
      const { death_details } = players.find((p) => p.player_slot === track.slot);
      for (let t = 0; t <= m.duration; t += 5) {
        const at = positionAt(track, t);
        const dead = death_details.some((d) => t >= d.game_time_s && t < d.game_time_s + d.death_duration_s);
        assert.equal(at == null, dead, `slot ${track.slot} at ${t} s in ${m.id}`);
        if (at) assert.ok(at.x > 0 && at.x < 1 && at.y > 0 && at.y < 1, `slot ${track.slot} at ${t} s in ${m.id}`);
      }
    }
  }
});

test("the recorded ranks hold every number the profile compares a match with", () => {
  for (let tier = 1; tier <= 11; tier++) {
    const badges = `min_average_badge=${tier * 10 + 1}&max_average_badge=${tier * 10 + 6}`;
    const lane = read(`/v1/analytics/player-performance-curve?resolution=0&${badges}`).find((p) => p.game_time === LANE_END_S);
    const bench = {
      heroes: new Map(read(`/v1/analytics/player-stats/metrics?bucket=hero&${badges}`).map(({ bucket, ...metrics }) => [bucket, metrics])),
      lane: { souls: { avg: lane.net_worth_avg, std: lane.net_worth_std }, deaths: { avg: lane.deaths_avg, std: lane.deaths_std } },
    };
    const match = {
      heroId: 1, durationS: 2100, kills: 7, deaths: 6, assists: 10, netWorth: 41000, lastHits: 180, denies: 4, heroDamage: 31000, objectiveDamage: 8000,
      neutralDamage: 27000, shotsHit: 600, shotsMissed: 400, heroHits: 200, heroCrits: 30, laneSouls: 6000, laneDeaths: 1,
    };
    for (const [number, reading] of Object.entries(readMatch(match, bench))) assert.ok(reading && reading.percentile > 0 && reading.percentile < 100, `${number} at rank ${tier}`);
  }
});
