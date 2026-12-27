// Run with: pnpm test:web
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  currentSession,
  form,
  inMode,
  losingRun,
  modeOfHistory,
  modeOfName,
  rankProgress,
  sessions,
} from "../src/lib/profileStats.ts";

test("modes from the history numbers and from names", () => {
  assert.equal(modeOfHistory(4, 1), "ranked");
  assert.equal(modeOfHistory(1, 1), "normal");
  assert.equal(modeOfHistory(1, 4), "brawl");
  assert.equal(modeOfHistory(2, 1), "other");
  assert.equal(modeOfName("Ranked", "Normal"), "ranked");
  assert.equal(modeOfName("Unranked", "StreetBrawl"), "brawl");
  assert.equal(modeOfName("StreetBrawl"), "brawl");
  assert.equal(modeOfName("Calibration"), "ranked");
  assert.equal(modeOfName("PrivateLobby"), "other");
  assert.equal(modeOfName("Unknown"), null);
  assert.ok(inMode("other", "all"));
  assert.ok(!inMode("other", "ranked"));
  assert.ok(!inMode(null, "normal"));
});

test("rank points count from Initiate I, five subranks of 1000 and one of 1500", () => {
  // Tier 6 subrank 4 starts at 5 × 6500 + 3 × 1000.
  const p = rankProgress(64, { player_rank_final_flat_progress: 35500 + 640 });
  assert.equal(p.into, 640);
  assert.equal(p.size, 1000);
  assert.equal(p.winsToNext, 2);
  const six = rankProgress(66, { player_rank_final_flat_progress: 5 * 6500 + 5000 + 100 });
  assert.equal(six.size, 1500);
  assert.equal(six.into, 100);
  // Eternus has no points; numbers that do not fit the badge show nothing.
  assert.equal(rankProgress(114, { player_rank_final_flat_progress: 68000 }), null);
  assert.equal(rankProgress(64, { player_rank_final_flat_progress: 10 }), null);
  assert.equal(rankProgress(null, { player_rank_final_flat_progress: 10 }), null);
});

test("placement and demotion protection left after the last match", () => {
  const p = rankProgress(64, {
    player_rank_final_flat_progress: 35500,
    player_rank_initial_calibration_games: 3,
    player_rank_initial_demotion_protection_games: 2,
    player_rank_consumed_demotion_protection: true,
  });
  assert.equal(p.calibrationLeft, 2);
  assert.equal(p.protectionLeft, 1);
});

const H = 3600;
const m = (start, won, heroId = 1) => ({ startTime: start, durationS: 1800, won, heroId });

test("a break of more than 90 minutes starts a new session", () => {
  // Newest first, as the profile lists them.
  const list = [m(10 * H, true), m(9 * H, false), m(2 * H, true), m(1.5 * H, true), m(1 * H, false)];
  const s = sessions(list);
  assert.equal(s.length, 2);
  assert.deepEqual(s[0].map((x) => x.startTime), [9 * H, 10 * H]);
  assert.deepEqual(s[1].map((x) => x.startTime), [1 * H, 1.5 * H, 2 * H]);
  const now = currentSession(s, 10 * H + 1800 + 60);
  assert.deepEqual([now.wins, now.losses, now.active], [1, 1, true]);
  assert.equal(currentSession(s, 20 * H).active, false);
});

test("a losing run ends at the last win and skips matches without a result", () => {
  assert.equal(losingRun([m(5, false), m(4, null), m(3, false), m(2, true), m(1, false)]), 2);
  assert.equal(losingRun([m(3, true), m(2, false), m(1, false)]), 0);
  assert.equal(losingRun([]), 0);
});

test("the recent matches beside the own ones before them", () => {
  const match = (won, kills, netWorth) => ({ won, kills, deaths: 5, assists: 5, netWorth, durationS: 1800 });
  const list = (n, wins, kills, netWorth) => Array.from({ length: n }, (_, i) => match(i % 10 < wins, kills + (i % 3), netWorth + (i % 5) * 300));
  const better = form(list(30, 5, 9, 45000), list(100, 5, 4, 36000));
  assert.equal(better.winRate.diff, 0);
  assert.equal(better.winRate.real, false);
  assert.ok(better.kda.real && better.kda.diff > 0.9);
  assert.ok(better.souls.real && Math.round(better.souls.diff) === 300);
  // Six of ten instead of five is well within luck.
  const lucky = form(list(30, 6, 4, 36000), list(100, 5, 4, 36000));
  assert.ok(lucky.winRate.diff > 0 && !lucky.winRate.real);
  // Too few matches before: only the value. Without any match nothing.
  assert.deepEqual(form(list(30, 5, 4, 36000), list(5, 5, 4, 36000)).winRate, { value: 0.5, before: null, diff: null, real: false });
  assert.equal(form([], []).kda, null);
  // Matches of another kind count as won or lost, but not for the numbers.
  const mixed = form([...list(20, 5, 4, 36000), ...list(10, 5, 30, 90000).map((x) => ({ ...x, brawl: true }))], list(100, 5, 4, 36000), (x) => !x.brawl);
  assert.equal(mixed.winRate.value, 0.5);
  assert.ok(!mixed.kda.real && !mixed.souls.real);
  // A match still waiting for data does not count.
  const open = { won: null, kills: null, deaths: null, assists: null, netWorth: null, durationS: null };
  assert.equal(form([open, ...list(30, 5, 4, 36000)], []).winRate.value, 0.5);
});
