// Answers the app's API paths: statistics without players come from recorded files, everything about
// players from the made-up world.
import { fileOf, keyOf, unpack } from "./recorded";
import { badgeAt, COUNT, heroStatsOf, matchById, matchesOf, NOW, OWN, people, person, replayOf, setCurve, setShop, type Curve, type DemoMatch } from "./world";

const NOT_RECORDED = { status: null, message: "The demo only has the last 14 days of all ranks. The app has every rank and period." };
const files = new Map<string, Promise<Record<string, unknown>>>();

async function recorded(path: string): Promise<unknown> {
  const key = keyOf(path);
  const name = fileOf(key);
  let file = files.get(name);
  if (!file) {
    file = fetch(`data/${name}.json`).then((r) => {
      if (!r.ok || !r.headers.get("content-type")?.includes("json")) throw NOT_RECORDED;
      return r.json();
    });
    files.set(name, file);
    file.catch(() => files.delete(name));
  }
  const data = (await file)[key];
  if (data === undefined) throw NOT_RECORDED;
  return unpack(data);
}

/** The world needs the usual souls and items before the first match is made. */
let ready: Promise<void> | null = null;
function world(): Promise<void> {
  ready ??= (async () => {
    const phase = (rest: string) => recorded(`/v1/analytics/item-stats?hero_id=1&${rest}&min_matches=1`) as Promise<{ item_id: number; matches: number }[]>;
    const [curve, early, mid, late] = await Promise.all([
      recorded("/v1/analytics/player-performance-curve?resolution=0&min_average_badge=61&max_average_badge=66") as Promise<Curve>,
      phase("max_bought_at_s=600"),
      phase("min_bought_at_s=600&max_bought_at_s=1500"),
      phase("min_bought_at_s=1500"),
    ]);
    setCurve(curve);
    const top = (rows: { item_id: number; matches: number }[]) => [...rows].sort((a, b) => b.matches - a.matches).map((r) => r.item_id);
    setShop({ early: top(early), mid: top(mid), late: top(late) });
  })();
  return ready;
}

/** A drawn picture in place of a Steam avatar. */
function picture(a: number): string {
  const hue = (a * 47) % 360;
  const letters = person(a).name.split(" ").map((w) => w[0]).join("");
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="hsl(${hue} 22% 20%)"/><path d="M0 64 64 0v64z" fill="hsl(${hue} 26% 27%)"/><text x="32" y="42" text-anchor="middle" font-family="Georgia,serif" font-size="28" fill="hsl(${hue} 45% 78%)">${letters}</text></svg>`)}`;
}
const utc = (s: number) => new Date(s * 1000).toISOString().slice(0, 19).replace("T", " ");
const profile = (a: number) => ({ account_id: a, personaname: person(a).name, avatar: picture(a), avatarmedium: picture(a) });
const ids = (q: URLSearchParams) => (q.get("account_ids") ?? "").split(",").map(Number).filter(Boolean);

function bulk(m: DemoMatch, only: Set<number> | null) {
  return {
    match_id: m.id, start_time: utc(m.start), duration_s: m.duration, winning_team: `Team${m.winner}`, match_mode: "Ranked", game_mode: "Normal", not_scored: false,
    players: m.players.filter((p) => !only || only.has(p.account_id)).map((p) => ({
      account_id: p.account_id, hero_id: p.hero_id, team: `Team${p.team}`, player_slot: p.slot, assigned_lane: [1, 4, 6][p.lane],
      kills: p.kills, deaths: p.deaths, assists: p.assists, net_worth: p.net_worth, last_hits: p.last_hits, denies: p.denies, player_level: p.level,
      stats_time_stamp_s: p.snap.map((s) => s.t), stats_net_worth: p.snap.map((s) => s.souls), stats_deaths: p.snap.map((s) => s.deaths),
      stats_player_damage: p.snap.map((s) => s.damage), stats_boss_damage: p.snap.map((s) => s.objectives), stats_neutral_damage: p.snap.map((s) => s.neutral),
      stats_shots_hit: p.snap.map((s) => s.hit), stats_shots_missed: p.snap.map((s) => s.missed), stats_hero_bullets_hit: p.snap.map((s) => s.heroHits), stats_hero_bullets_hit_crit: p.snap.map((s) => s.crits),
      death_details: p.death_details.map((d) => ({ game_time_s: d.game_time_s, killer_player_slot: (1 - p.team) * 6 + d.slotOf + 1, death_pos: [d.x, d.y, 0], death_duration_s: d.duration })),
    })),
  };
}

function detail(m: DemoMatch, radius: number) {
  return {
    match_info: {
      match_id: m.id, start_time: m.start, duration_s: m.duration, winning_team: m.winner, game_mode: 1,
      replay: replayOf(m, radius),
      objectives: [1, 3, 4, 5, 7, 8].flatMap((o, i) => [
        { team: 1 - m.winner, team_objective_id: o, destroyed_time_s: Math.round(620 + i * (m.duration - 700) / 6) },
        { team: m.winner, team_objective_id: o, destroyed_time_s: i < 3 ? Math.round(760 + i * 380) : 0 },
      ]),
      mid_boss: m.duration > 1500 ? [{ team_killed: m.winner, destroyed_time_s: 1380 }] : [],
      match_pauses: [], damage_matrix: null,
      players: m.players.map((p) => ({
        account_id: p.account_id, hero_id: p.hero_id, team: p.team, kills: p.kills, deaths: p.deaths, assists: p.assists, net_worth: p.net_worth,
        last_hits: p.last_hits, denies: p.denies, level: p.level, player_slot: p.slot, assigned_lane: [1, 4, 6][p.lane],
        items: p.items.map((i) => ({ ...i, sold_time_s: 0, upgrade_id: 0 })),
        stats: p.snap.map((s) => ({ time_stamp_s: s.t, net_worth: s.souls, player_damage: s.damage, player_damage_taken: s.taken, player_healing: s.healing, shots_hit: s.hit, shots_missed: s.missed, deaths: s.deaths, boss_damage: s.objectives, neutral_damage: s.neutral, hero_bullets_hit: s.heroHits, hero_bullets_hit_crit: s.crits })),
        death_details: p.death_details.map((d) => ({ game_time_s: d.game_time_s, killer_player_slot: (1 - p.team) * 6 + d.slotOf + 1, time_to_kill_s: 3, death_duration_s: d.duration, death_pos: { x: d.x, y: d.y } })),
      })),
    },
  };
}

/** The leaderboard: made-up accounts 6000 and up. */
const board = Array.from({ length: 400 }, (_, i) => ({ rank: i + 1, account_id: 6000 + i, value: 116, matches: 90 + ((i * 37) % 140), badge: i < 120 ? 116 : i < 260 ? 115 : 114, badge_progress: 14000 - i * 31 }));

/** The live match, then the leaderboard down to where its made-up names start again. */
const SEARCHABLE = [...people.map((p) => p.id), ...board.slice(0, 256).map((b) => b.account_id)];

export async function answer(path: string): Promise<unknown> {
  const url = new URL(path, "http://demo");
  const q = url.searchParams;
  const p = url.pathname.replace("/v1/", "");
  const player = /^players\/(\d+)\/(.+)$/.exec(p);
  const id = Number(player?.[1]);

  if (p === "info/health") return { services: { clickhouse: true, postgres: true, redis: true } };
  if (p === "players/steam") return ids(q).map(profile);
  if (p === "players/steam-search") {
    const text = (q.get("search_query") ?? "").trim().toLowerCase();
    return SEARCHABLE.filter((a) => person(a).name.toLowerCase().includes(text)).map((a) => ({ ...profile(a), matches_played_last_30d: COUNT(a) }));
  }
  if (p === "players/rank") return ids(q).map((a) => ({ account_id: a, badge: person(a).badge }));
  if (p === "players/hero-stats") return ids(q).flatMap(heroStatsOf).filter((h) => !q.get("hero_ids") || h.hero_id === Number(q.get("hero_ids")));
  if (p === "analytics/scoreboards/players") return board;
  if (p.startsWith("leaderboard/")) return { entries: board.slice(0, 100).map((b, i) => ({ account_name: person(b.account_id).name, rank: i + 1, possible_account_ids: [b.account_id], top_hero_ids: person(b.account_id).heroes.slice(1) })) };
  if (player?.[2] === "rank") {
    const { badge } = person(id);
    return { badge, rank: Math.floor(badge / 10), subrank: badge % 10, last_match: { start_time: NOW - 6000, player_rank_final_flat_progress: 640, player_rank_initial_calibration_games: 0, player_rank_initial_demotion_protection_games: 0, player_rank_consumed_demotion_protection: false } };
  }
  if (player?.[2]?.startsWith("mate-stats") || player?.[2]?.startsWith("enemy-stats")) {
    const mates = player[2].startsWith("mate");
    const list = id === OWN ? (mates ? [[2, 58, 34], [4, 21, 12], [6, 5, 3], [212, 9, 4], [340, 7, 5]] : [[7, 3, 1], [9, 1, 1], [212, 4, 2]]) : [];
    return list.map(([who, n, wins]) => ({ [mates ? "mate_id" : "enemy_id"]: who, wins, matches_played: n, matches: [] }));
  }
  if (p.startsWith("analytics/player-performance-curve") && q.has("hero_ids")) {
    // The live grade asks per hero; the recording has the rank, and its spread is close to a hero's.
    q.delete("hero_ids");
    const rows = (await recorded(`/v1/${p}?${q}`)) as { deaths_avg: number; deaths_std: number }[];
    return rows.map((r) => ({
      ...r, kills_avg: r.deaths_avg, kills_std: 1.2 * r.deaths_std, assists_avg: 1.9 * r.deaths_avg, assists_std: 1.6 * r.deaths_std,
    }));
  }
  if (player || p.startsWith("matches/")) await world();
  if (player?.[2] === "match-history") {
    return matchesOf(id).map((m, i) => {
      const me = m.players.find((x) => x.account_id === id)!;
      return {
        match_id: m.id, hero_id: me.hero_id, start_time: m.start, match_duration_s: m.duration, match_result: m.winner, player_team: me.team,
        player_kills: me.kills, player_deaths: me.deaths, player_assists: me.assists, net_worth: me.net_worth, match_mode: 4, game_mode: 1, ranked_display_badge: badgeAt(id, i),
      };
    });
  }
  if (p === "matches/metadata") {
    const accounts = ids(q);
    const only = q.get("only_filtered_players") === "true" ? new Set(accounts) : null;
    const since = Number(q.get("min_unix_timestamp") ?? 0);
    const each = Math.ceil(Number(q.get("limit") ?? 100) / accounts.length);
    // Newest first, as the app asks for: it counts streaks in this order.
    return accounts.flatMap((a) => matchesOf(a, each)).filter((m) => m.start >= since).sort((a, b) => b.start - a.start).map((m) => bulk(m, only));
  }
  const match = /^matches\/(\d+)\/metadata$/.exec(p);
  if (match) {
    const m = matchById(Number(match[1]));
    if (!m) throw { status: 404, message: "Match not found" };
    const map = (await recorded("/v1/assets/map")) as { radius: number };
    return detail(m, map.radius);
  }
  if (p === "analytics/player-stats/metrics") {
    const wanted = (q.get("hero_ids") ?? "").split(",").map(Number);
    q.delete("hero_ids");
    return ((await recorded(`/v1/${p}?${q}`)) as { bucket: number }[]).filter((m) => wanted.includes(m.bucket));
  }
  // The period filter: the recording is of the default 14 days.
  const days = (NOW - Number(q.get("min_unix_timestamp"))) / 86400;
  if (/^analytics\/(item-stats|item-permutation-stats|hero-stats|hero-counter-stats|hero-synergy-stats|ability-order-tree)$/.test(p) && Math.abs(days - 14) > 1.5) throw NOT_RECORDED;
  return recorded(path);
}
