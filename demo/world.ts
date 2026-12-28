// The made-up players and matches of the demo. Everything comes from a seed, so it is the same for
// every visitor; times count back from now, so nothing looks old.

export const NOW = Math.floor(Date.now() / 1000);
const DAY = 86400;
export const OWN = 1;

/** A small seeded random generator (mulberry32). */
export function rng(seed: number) {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Person = { id: number; name: string; badge: number; main: number; heroes: number[]; win: number; streak?: number; kd?: number };

/** In the live match: 1–6 the own team, 7–12 the enemies. */
export const people: Person[] = [
  { id: 1, name: "Nightcap", badge: 64, main: 1, heroes: [1, 1, 1, 13, 1, 7, 2, 1, 13], win: 0.56 },
  { id: 2, name: "Marlowe", badge: 65, main: 50, heroes: [50, 50, 15, 63, 17], win: 0.54 },
  { id: 3, name: "Soft Boiled", badge: 63, main: 69, heroes: [69, 11, 69, 8, 35], win: 0.51 },
  { id: 4, name: "Gin Rickey", badge: 66, main: 66, heroes: [66, 66, 6], win: 0.53, streak: 3 },
  { id: 5, name: "Lamplighter", badge: 62, main: 84, heroes: [84, 20, 18, 64], win: 0.49 },
  { id: 6, name: "Dead Letter", badge: 64, main: 19, heroes: [19, 19, 27, 6, 31], win: 0.5 },
  { id: 7, name: "Brass", badge: 66, main: 2, heroes: [2, 2, 2, 2], win: 0.58, streak: 5 },
  { id: 8, name: "Velvet", badge: 71, main: 31, heroes: [31, 31, 52, 16, 27], win: 0.55, streak: -4, kd: 0.6 },
  { id: 9, name: "Old Fitz", badge: 63, main: 7, heroes: [7, 7, 13, 50, 2, 58], win: 0.54 },
  { id: 10, name: "Two Step", badge: 65, main: 4, heroes: [4, 25, 4, 11, 12], win: 0.52, streak: 3 },
  { id: 11, name: "Quiet Rook", badge: 64, main: 1, heroes: [1, 4, 1, 60, 12, 3], win: 0.47, kd: 0.55 },
  { id: 12, name: "Cinder", badge: 62, main: 25, heroes: [25, 25, 10, 19, 6], win: 0.5 },
];
/** Heroes of the live match, in the order of `people`. */
export const LIVE_HEROES = [1, 50, 69, 66, 84, 19, 2, 31, 7, 25, 4, 10];
export const OWN_HERO = 1;
const LIVE_GAMES = [240, 96, 71, 118, 44, 63, 212, 134, 88, 57, 31, 6];

const FIRST = ["Paper", "Iron", "Slow", "Copper", "Night", "Silent", "Lucky", "Broken", "Velvet", "Ash", "Hollow", "Crooked", "Midnight", "Rusty", "Pale", "Golden"];
const LAST = ["Lantern", "Matchstick", "Alibi", "Trolley", "Sparrow", "Ledger", "Nickel", "Curtain", "Typewriter", "Fedora", "Subway", "Gargoyle", "Raincoat", "Dagger", "Phonograph", "Candle"];
export function person(id: number): Person {
  const known = people.find((p) => p.id === id);
  if (known) return known;
  const r = rng(id);
  const pool = POOL;
  const main = pool[Math.floor(r() * pool.length)]!;
  return {
    id,
    name: `${FIRST[id % 16]} ${LAST[Math.floor(id / 16) % 16]}`,
    badge: id > 5000 ? 116 : 61 + Math.floor(r() * 6),
    main,
    heroes: [main, main, pool[Math.floor(r() * pool.length)]!],
    win: 0.46 + r() * 0.1,
  };
}
const POOL = [1, 2, 3, 4, 6, 7, 8, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 25, 27, 31, 35, 50, 52, 58, 60, 63, 64, 65, 66, 67, 69, 72, 76, 77, 79, 80, 81];

export type Curve = { game_time: number; net_worth_avg: number; player_damage_avg: number; boss_damage_avg: number; deaths_avg: number; neutral_damage_avg?: number }[];
let curve: Curve = [];
export const setCurve = (c: Curve) => void (curve = c);
/** Item ids by phase, taken from what the recorded statistics say people buy. */
let shop: { early: number[]; mid: number[]; late: number[] } = { early: [], mid: [], late: [] };
export const setShop = (s: typeof shop) => void (shop = s);

export type DemoPlayer = ReturnType<typeof makePlayer>;
export type DemoMatch = { id: number; start: number; duration: number; winner: 0 | 1; players: DemoPlayer[] };

const TIMES = [180, 360, 540, 720, 900, 1200, 1500, 1800, 2100, 2400, 2700, 3000, 3300, 3600];
const at = (t: number, key: "net_worth_avg" | "player_damage_avg" | "boss_damage_avg" | "deaths_avg") => {
  const i = curve.findIndex((p) => p.game_time >= t);
  if (i <= 0) return ((curve[0]?.[key] ?? 0) * t) / (curve[0]?.game_time ?? 1);
  const [a, b] = [curve[i - 1]!, curve[i]!];
  return a[key] + ((b[key] - a[key]) * (t - a.game_time)) / (b.game_time - a.game_time || 1);
};

/** How the own player plays: good fights and aim, weak on objectives (the strengths chart shows it). */
const OWN_STYLE = { souls: 1.03, damage: 1.2, objectives: 0.8, aim: 0.635, crit: 0.165, deaths: 0.92 };

function makePlayer(r: () => number, who: Person, heroId: number, team: 0 | 1, slot: number, won: boolean, duration: number, lane: number) {
  const own = who.id === OWN;
  const form = (won ? 1.09 : 0.91) * (0.86 + r() * 0.28);
  const style = own ? OWN_STYLE : { souls: 1, damage: 1, objectives: 1, aim: 0.55, crit: 0.1, deaths: 1 };
  const times = [...TIMES.filter((t) => t < duration - 60), duration];
  const deathsTotal = Math.max(1, Math.round((duration / 60 / 5.2) * (won ? 0.8 : 1.2) * (0.6 + r() * 0.8) * style.deaths * (who.kd ? 1.7 : 1)));
  const kills = Math.max(0, Math.round((duration / 60 / 5.4) * form * (0.6 + r() * 0.9) * (own ? 1.25 : 1) * (who.kd ?? 1)));
  const assists = Math.round((duration / 60 / 3.2) * form * (0.7 + r() * 0.6));
  const deaths = Array.from({ length: deathsTotal }, () => Math.round(150 + r() ** 0.8 * (duration - 200))).sort((a, b) => a - b);
  const snap = times.map((t) => {
    const grow = 1 + (form - 1) * Math.min(1, t / 900);
    const shots = Math.round((t / 60) * (62 + r() * 6));
    const hit = Math.round(shots * (style.aim + (r() - 0.5) * 0.06));
    const heroHits = Math.round(hit * 0.36);
    return {
      t,
      souls: Math.round(at(t, "net_worth_avg") * grow * style.souls),
      damage: Math.round(at(t, "player_damage_avg") * grow * style.damage * (0.94 + r() * 0.12)),
      taken: Math.round(at(t, "player_damage_avg") * (2 - grow) * (0.9 + r() * 0.2)),
      objectives: Math.round(at(t, "boss_damage_avg") * grow * style.objectives),
      neutral: Math.round((t / 60) * 760 * grow * Math.min(1, t / 900)),
      healing: Math.round((t / 60) * 230 * grow),
      deaths: deaths.filter((d) => d <= t).length,
      hit,
      missed: shots - hit,
      heroHits,
      crits: Math.round(heroHits * (style.crit + (r() - 0.5) * 0.03)),
    };
  });
  const pick = (list: number[], n: number, from: number, to: number) => {
    const rest = [...list.slice(0, 14)];
    return Array.from({ length: Math.min(n, rest.length) }, (_, i) => ({ game_time_s: Math.round(from + ((to - from) * (i + r() * 0.6)) / n), item_id: rest.splice(Math.floor(r() * Math.min(6, rest.length)), 1)[0]! }));
  };
  const items = [...pick(shop.early, 5, 40, 560), ...pick(shop.mid, 4, 640, Math.min(1480, duration - 60)), ...(duration > 1700 ? pick(shop.late, 3, 1540, duration - 80) : [])];
  const last = snap[snap.length - 1]!;
  const side = team === 0 ? 1 : -1;
  return {
    account_id: who.id, hero_id: heroId, team, slot, lane, kills, deaths: deathsTotal, assists,
    net_worth: last.souls, last_hits: Math.round((duration / 60) * 4.9 * form * style.souls), denies: Math.round(1 + r() * 7),
    level: Math.min(36, Math.round(8 + duration / 110)), snap, items,
    // Deaths lie along the lanes and around the middle, on the way to the other base.
    death_details: deaths.map((t) => {
      const laneX = [-7000, 0, 7000][lane % 3]! * (t < 700 ? 1 : 0.2 + r() * 0.9);
      return { game_time_s: t, slotOf: Math.floor(r() * 6), x: laneX + (r() - 0.5) * 2600, y: side * (-1200 + r() * (t < 700 ? 3000 : 6500)) * (r() < 0.25 ? -1 : 1), duration: Math.round(8 + t / 60) };
    }),
  };
}

/** Matches a player has, all of them within the last 30 days. */
export const COUNT = (id: number) => (id === OWN ? 120 : 34);
const cache = new Map<number, DemoMatch>();

/** Ids count up with time, as in the game: newer matches of one player have larger ones. */
const idOf = (account: number, i: number) => 90_000_000 + account * 1000 + (999 - i);

function build(account: number, i: number): DemoMatch {
  const id = idOf(account, i);
  const hit = cache.get(id);
  if (hit) return hit;
  const me = person(account);
  const r = rng(id);
  // Evenings with three matches each, none before the last one ended.
  const start = NOW - 5400 - Math.floor(i / 3) * DAY * 0.72 - (i % 3) * 3600 - Math.floor(r() * 600);
  const duration = Math.round(1560 + r() * 1140);
  const streak = me.streak ?? 0;
  const won = i < Math.abs(streak) ? streak > 0 : i === Math.abs(streak) && streak !== 0 ? streak < 0 : r() < me.win;
  const team = (r() < 0.5 ? 0 : 1) as 0 | 1;
  const winner = (won ? team : 1 - team) as 0 | 1;
  const heroes = new Set<number>();
  const mine = me.heroes[Math.floor(r() * me.heroes.length)]!;
  heroes.add(mine);
  while (heroes.size < 12) heroes.add(POOL[Math.floor(r() * POOL.length)]!);
  const list = [...heroes];
  // Friends turn up again: two of the own team are regulars.
  const mates = account === OWN ? [2, ...(r() < 0.35 ? [4] : [])] : [];
  const seated = new Set<number>();
  const players = list.map((hero, n) => {
    const side = (n < 6 ? team : 1 - team) as 0 | 1;
    let who = n === 0 ? me : n <= mates.length && r() < 0.6 ? person(mates[n - 1]!) : account === OWN && n === 7 && i % 37 === 9 ? person(7) : person(100 + Math.floor(r() * 900) * 4 + n % 4);
    while (seated.has(who.id)) who = person(who.id + 1);
    seated.add(who.id);
    return makePlayer(rng(id * 13 + n), who, hero, side, side * 6 + (n % 6) + 1, winner === side, duration, [0, 0, 1, 1, 2, 2][n % 6]!);
  });
  const match = { id, start, duration, winner, players };
  cache.set(id, match);
  return match;
}

export function matchesOf(account: number, limit = Infinity): DemoMatch[] {
  return Array.from({ length: Math.min(COUNT(account), limit) }, (_, i) => build(account, i));
}
export function matchById(id: number): DemoMatch | null {
  const rest = id - 90_000_000;
  const account = Math.floor(rest / 1000);
  const i = 999 - (rest % 1000);
  return account > 0 && i < COUNT(account) ? build(account, i) : null;
}

/** How long before a death the way leads to where it is marked. */
const DEATH_WALK_S = 40;

/**
 * Everyone's way as `matchcache.rs` hands it to the app: a point per second on the minimap's square,
 * x to the right and y down, -1 while dead. From base down the lane, then wandering.
 */
export function replayOf(m: DemoMatch, radius: number) {
  const steps = 1023;
  const r = rng(m.id + 7);
  const step = (at: number) => Math.round(Math.min(1, Math.max(0, (at + radius) / (2 * radius))) * steps);
  const players = m.players.map((p) => {
    const side = p.team === 0 ? 1 : -1;
    const phase = r() * 6;
    const way = (second: number): [number, number] => {
      const t = second / m.duration;
      const i = t * 90;
      const out = Math.min(1, i / 4);
      const roam = Math.max(0, t - 0.25);
      return [
        [-7000, 0, 7000][p.lane]! * out * (1 - roam) + Math.sin(i / 3 + phase) * 6000 * roam,
        side * -(9500 - 8200 * out) + side * Math.sin(i / 4 + phase) * 7000 * roam + side * (m.winner === p.team ? 1 : -1) * roam * 4500,
      ];
    };
    const [x, y]: [number[], number[]] = [[], []];
    for (let second = 0; second <= m.duration; second++) {
      const dead = p.death_details.some((d) => second >= d.game_time_s && second < d.game_time_s + d.duration);
      const [wayX, wayY] = way(second);
      const next = p.death_details.find((d) => d.game_time_s >= second && d.game_time_s < second + DEATH_WALK_S);
      const near = next ? 1 - (next.game_time_s - second) / DEATH_WALK_S : 0;
      x.push(dead ? -1 : step(wayX + ((next?.x ?? 0) - wayX) * near));
      y.push(dead ? -1 : step(-(wayY + ((next?.y ?? 0) - wayY) * near)));
    }
    return { player_slot: p.slot, x, y };
  });
  return { radius, steps, players };
}

/** The rank after match `i` of the own player: climbs from Emissary 1 with some ups and downs. */
export function badgeAt(account: number, i: number): number {
  const p = person(account);
  const step = (Math.floor(p.badge / 10) - 1) * 6 + (p.badge % 10) - 1;
  const back = Math.round(i / 16 + Math.sin(i / 5) * 0.9);
  const s = Math.max(0, step - Math.max(0, back));
  return (Math.floor(s / 6) + 1) * 10 + (s % 6) + 1;
}

export function heroStatsOf(account: number) {
  const p = person(account);
  const seat = people.findIndex((x) => x.id === account);
  const rows = new Map<number, { games: number; win: number }>();
  for (const [n, h] of [...new Set(p.heroes)].entries()) rows.set(h, { games: Math.round(150 / (n + 1)) + (account % 7) * 5, win: p.win - n * 0.02 });
  if (seat >= 0) rows.set(LIVE_HEROES[seat]!, { games: LIVE_GAMES[seat]!, win: LIVE_GAMES[seat]! < 10 ? 0.5 : p.win });
  if (account === OWN) for (const [h, games, win] of [[13, 74, 0.54], [7, 41, 0.49], [2, 36, 0.58], [25, 18, 0.5], [31, 12, 0.42]] as const) rows.set(h, { games, win });
  return [...rows].map(([hero_id, { games, win }]) => {
    const kd = p.kd ?? 1;
    const r = rng(account * 100 + hero_id);
    return {
      account_id: account, hero_id, matches_played: games, wins: Math.round(games * win),
      kills: Math.round(games * 6.9 * kd * (0.9 + r() * 0.2)), deaths: Math.round(games * 6.2 * (p.kd ? 1.6 : 1)), assists: Math.round(games * 10.5),
      time_played: games * 2100, last_played: NOW - 7000, networth_per_min: 1150 + r() * 160, damage_per_min: 820 + r() * 260,
      last_hits_per_min: 4.6 + r(), accuracy: 0.5 + r() * 0.1, crit_shot_rate: 0.09 + r() * 0.05, matches: [],
    };
  });
}
