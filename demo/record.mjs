// Records the statistics and pictures the demo shows into demo/public: `pnpm demo:record`.
// Only numbers about heroes and items, nothing about players. The names of published builds are
// written by players, so the demo numbers them instead.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileOf, keyOf, pack } from "./recorded.ts";
import { LIVE_HEROES, OWN_HERO } from "./world.ts";

const API = "https://api.deadlock-api.com";
const DAY = 86400;
const today = Math.floor(Date.now() / 1000 / DAY) * DAY;
const since = (days) => `min_unix_timestamp=${today - days * DAY}`;

let asked = 0;
async function get(path) {
  for (let attempt = 0; ; attempt++) {
    asked++;
    const r = await fetch(API + path, { signal: AbortSignal.timeout(60_000) });
    if (r.ok) return r.json();
    if (attempt === 3 || (r.status < 500 && r.status !== 429)) throw new Error(`${r.status} ${path}`);
    await new Promise((done) => setTimeout(done, 1000 * Number(r.headers.get("retry-after") ?? 2 ** attempt)));
  }
}
/** A few at a time: the API is run by volunteers. */
async function each(list, work, atOnce = 4) {
  const rest = [...list];
  await Promise.all(Array.from({ length: atOnce }, async () => { while (rest.length) await work(rest.shift()); }));
}

const files = new Map();
function save(path, data) {
  const key = keyOf(path);
  const file = fileOf(key);
  files.set(file, { ...files.get(file), [key]: data });
}

const pictures = new Map();
function picture(url) {
  if (!url) return undefined;
  const { pathname } = new URL(url);
  const rank = /ranks\/(\d+)\/(\d+)\/image/.exec(pathname);
  const name = (rank ? `rank-${rank[1]}-${rank[2]}` : pathname.split("/").slice(-2).join("-")).replace(/\.\w+$/, "").replace(/[^\w-]+/g, "_").toLowerCase();
  pictures.set(name, url);
  return `img/${name}.webp`;
}

const ITEM = ["item_id", "wins", "losses", "matches", "avg_buy_time_s", "sold"];
const items = (rows, columns = ITEM) => pack(rows.map((r) => ({ ...r, avg_buy_time_s: r.avg_buy_time_s == null ? null : Math.round(r.avg_buy_time_s) })), columns);
const lower = (wins, n) => (wins / n + 1.92 / n - 1.96 * Math.sqrt((((wins / n) * (n - wins)) / n + 0.9604) / n)) / (1 + 3.8416 / n);

// Heroes, items, ranks and the map
const heroes = (await get("/v1/assets/heroes?only_active=true")).filter((h) => h.player_selectable !== false && !h.disabled);
const heroIds = heroes.map((h) => h.id);
save("/v1/assets/heroes?only_active=true", heroes.map((h) => ({
  id: h.id, name: h.name, class_name: h.class_name, hero_type: h.hero_type,
  images: { icon_image_small_webp: picture(h.images.icon_image_small_webp), icon_hero_card_webp: picture(h.images.icon_hero_card_webp), minimap_image: picture(h.images.minimap_image_webp ?? h.images.minimap_image) },
  items: Object.fromEntries(Object.entries(h.items ?? {}).filter(([slot]) => /^signature/.test(slot))),
})));
const abilities = new Set(heroes.flatMap((h) => Object.values(h.items ?? {})));
const allItems = await get("/v1/assets/items");
save("/v1/assets/items", allItems.filter((i) => (i.type === "upgrade" && i.shopable) || abilities.has(i.class_name)).map((i) => ({
  id: i.id, name: i.name, class_name: i.class_name, type: i.type, item_slot_type: i.item_slot_type, item_tier: i.item_tier, cost: i.cost, shopable: i.shopable, imbue: i.imbue, component_items: i.component_items,
  ...(i.type === "upgrade" ? { shop_image_webp: picture(i.shop_image_webp ?? i.shop_image ?? i.image) } : { image: picture(i.image) }),
})));
save("/v1/assets/ranks", (await get("/v1/assets/ranks")).map((r) => ({
  tier: r.tier, name: r.name, color: r.color,
  images: { small: picture(r.images.large_webp ?? r.images.large), ...Object.fromEntries([1, 2, 3, 4, 5, 6].flatMap((s) => (r.images[`small_subrank${s}`] ? [[`small_subrank${s}`, picture(r.images[`small_subrank${s}_webp`])]] : []))) },
})));
const map = await get("/v1/assets/map");
save("/v1/assets/map", { radius: map.radius, images: { minimap: picture(map.images.minimap) }, objective_positions: map.objective_positions });
const seasons = await get("/v1/assets/ranked-seasons");
save("/v1/assets/ranked-seasons", seasons);
save("/v1/players/rank/distribution", await get(`/v1/players/rank/distribution?${since(30)}`));

// All heroes together
save("/v1/analytics/hero-stats", pack(await get(`/v1/analytics/hero-stats?${since(14)}`), ["hero_id", "wins", "losses", "matches"]));
save("/v1/analytics/hero-counter-stats?min_matches=100", pack(await get(`/v1/analytics/hero-counter-stats?${since(14)}&min_matches=100`), ["hero_id", "enemy_hero_id", "wins", "matches_played"]));
save("/v1/analytics/hero-synergy-stats?min_matches=100", pack(await get(`/v1/analytics/hero-synergy-stats?${since(14)}&min_matches=100`), ["hero_id1", "hero_id2", "wins", "matches_played"]));
save("/v1/analytics/item-stats?min_matches=200", items(await get(`/v1/analytics/item-stats?${since(14)}&min_matches=200`), [...ITEM, "players"]));
save("/v1/analytics/item-stats?bucket=hero&min_matches=20", items(await get(`/v1/analytics/item-stats?${since(14)}&bucket=hero&min_matches=20`), ["bucket", "item_id", "wins", "losses", "matches"]));

// What is usual at each rank; 0 stands for all ranks
await each(Array.from({ length: 12 }, (_, tier) => tier), async (tier) => {
  const badges = tier ? `&min_average_badge=${tier * 10 + 1}&max_average_badge=${tier * 10 + 6}` : "";
  const curve = await get(`/v1/analytics/player-performance-curve?resolution=0&${since(1)}${badges}`);
  const columns = ["game_time", "net_worth_avg", "net_worth_std", "deaths_avg", "deaths_std", "player_damage_avg", "boss_damage_avg", "samples"];
  save(`/v1/analytics/player-performance-curve?resolution=0${badges}`, pack(curve.map((p) => Object.fromEntries(columns.map((c) => [c, +p[c].toFixed(2)]))), columns));
  const metrics = [];
  for (let i = 0; i < heroIds.length; i += 8) {
    metrics.push(...await get(`/v1/analytics/player-stats/metrics?bucket=hero&hero_ids=${heroIds.slice(i, i + 8).join(",")}&${since(tier ? 14 : 7)}${badges}`));
  }
  const used = ["net_worth", "net_worth_per_min", "kills", "deaths", "assists", "kills_plus_assists", "last_hits", "denies", "accuracy", "crit_shot_rate", "player_damage_per_min", "boss_damage_per_min", "neutral_damage_per_min"];
  const short = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, +Number(v).toPrecision(4)]));
  save(`/v1/analytics/player-stats/metrics?bucket=hero${badges}`, metrics.map((m) => ({ bucket: m.bucket, ...Object.fromEntries(used.filter((k) => m[k]).map((k) => [k, short(m[k])])) })));
});

// Every hero's page and build
await each(heroIds, async (hero) => {
  const stats = "/v1/analytics/item-stats";
  const ask = async (rest, columns) => save(`${stats}?hero_id=${hero}&${rest}`, items(await get(`${stats}?${since(14)}&hero_id=${hero}&${rest}`), columns));
  await ask("max_bought_at_s=600&min_matches=30");
  await ask("min_bought_at_s=600&max_bought_at_s=1500&min_matches=30");
  await ask("min_bought_at_s=1500&min_matches=30");
  await ask("min_matches=50");
  for (const rest of ["max_bought_at_s=600", "min_bought_at_s=600&max_bought_at_s=1500"]) {
    const path = `/v1/analytics/item-wpa-stats?hero_ids=${hero}&${rest}`;
    save(path, pack(await get(`${path}&${since(14)}`), ["item_id", "wpa", "wpa_low", "wpa_high"]));
  }
  await ask("bucket=imbued_ability&min_matches=20", ["bucket", "item_id", "wins", "losses", "matches"]);
  // The own hero against everyone, the others against the live match's enemies.
  const enemies = hero === OWN_HERO ? heroIds : LIVE_HEROES.slice(6);
  for (const enemy of enemies) if (enemy !== hero) await ask(`enemy_hero_ids=${enemy}&min_matches=20`, ["item_id", "wins", "losses", "matches"]);

  // The app walks down the most played skill order, so only the picks along the way are kept.
  const tree = await get(`/v1/analytics/ability-order-tree?${since(14)}&hero_id=${hero}&min_matches=100`);
  save(`/v1/analytics/ability-order-tree?hero_id=${hero}&min_matches=100`, pack(along(tree), ["abilities", "avg_upgrade_time_s", "wins", "losses", "matches"]));

  const found = await get(`/v1/builds?hero_id=${hero}&only_latest=true&sort_by=weekly_favorites&limit=100&${since(60)}`);
  const results = {
    "min_matches=300": await get(`/v1/analytics/hero-build-stats?hero_ids=${hero}&min_matches=300&${since(14)}`),
    "min_matches=100&min_average_badge=91": await get(`/v1/analytics/hero-build-stats?hero_ids=${hero}&min_matches=100&${since(30)}&min_average_badge=91`),
    "min_matches=50": await get(`/v1/analytics/hero-build-stats?hero_ids=${hero}&min_matches=50&${since(30)}`),
  };
  const best = (rows) => rows.filter((r) => found.some((b) => b.hero_build.hero_build_id === r.hero_build_id)).sort((a, b) => lower(b.wins, b.matches) - lower(a.wins, a.matches)).slice(0, 5).map((r) => r.hero_build_id);
  const keep = [...new Set([...best(results["min_matches=300"]), ...best(results["min_matches=100&min_average_badge=91"]), ...found.slice(0, 8).map((b) => b.hero_build.hero_build_id)])];
  const idOf = new Map(keep.map((id, n) => [id, hero * 1000 + n + 1]));
  for (const [rest, rows] of Object.entries(results)) {
    save(`/v1/analytics/hero-build-stats?hero_ids=${hero}&${rest}`, pack(rows.filter((r) => idOf.has(r.hero_build_id)).map((r) => ({ ...r, hero_build_id: idOf.get(r.hero_build_id) })), ["hero_id", "hero_build_id", "wins", "losses", "matches", "players"]));
  }
  save(`/v1/builds?hero_id=${hero}&only_latest=true&sort_by=weekly_favorites`, found.filter((b) => idOf.has(b.hero_build.hero_build_id)).map((b) => published(b, idOf.get(b.hero_build.hero_build_id))));
});

function along(tree) {
  const kept = [];
  for (let path = []; ; ) {
    const next = tree.filter((n) => n.abilities.length === path.length + 1 && path.every((a, i) => n.abilities[i] === a)).sort((a, b) => b.matches - a.matches);
    if (!next.length) return kept;
    kept.push(...next.map((n) => ({ ...n, avg_upgrade_time_s: n.avg_upgrade_time_s == null ? null : Math.round(n.avg_upgrade_time_s) })));
    // The same choice as pickAbilityOrder in src/lib/abilityOrder.ts.
    path = next.filter((n) => n !== next[0] && n.matches >= next[0].matches * 0.3).reduce((top, n) => (lower(n.wins, n.matches) > lower(top.wins, top.matches) + 0.01 ? n : top), next[0]).abilities;
  }
}
function published(b, id) {
  const { hero_id, version, last_updated_timestamp, details } = b.hero_build;
  return {
    num_favorites: b.num_favorites, num_weekly_favorites: b.num_weekly_favorites,
    hero_build: {
      hero_id, hero_build_id: id, name: `Published build ${id % 1000}`, version, last_updated_timestamp,
      details: {
        mod_categories: (details?.mod_categories ?? []).map((c, i) => ({ name: ["Lane", "Mid game", "Late game"][i] ?? "Situational", optional: c.optional, mods: (c.mods ?? []).map((m) => ({ ability_id: m.ability_id, imbue_target_ability_id: m.imbue_target_ability_id })) })),
        ability_order: { currency_changes: (details?.ability_order?.currency_changes ?? []).map(({ ability_id, currency_type, delta }) => ({ ability_id, currency_type, delta })) },
      },
    },
  };
}

const out = join(import.meta.dirname, "public");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "data"), { recursive: true });
for (const [file, data] of files) writeFileSync(join(out, "data", `${file}.json`), JSON.stringify(data));

// Pictures are made as small as the app shows them, by sharp-cli in a folder of its own.
const raw = mkdtempSync(join(tmpdir(), "deadlock-stats-demo-"));
const sizeOf = (name) => (name.includes("minimap_") ? "map" : /card/.test(name) ? "card" : "icon");
for (const size of ["map", "card", "icon"]) mkdirSync(join(raw, size));
await each(pictures, async ([name, url]) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  writeFileSync(join(raw, sizeOf(name), `${name}.img`), Buffer.from(await r.arrayBuffer()));
}, 8);
mkdirSync(join(out, "img"));
for (const [size, width] of [["map", 720], ["card", 280], ["icon", 96]]) {
  if (!readdirSync(join(raw, size)).length) continue;
  const [from, to] = [join(raw, size), join(out, "img")].map((dir) => dir.replaceAll("\\", "/"));
  const done = spawnSync(`npx --yes --package=sharp-cli@5 sharp -i "${from}/*" -o "${to}" -f webp -q 80 resize ${width} --withoutEnlargement`, { shell: true, stdio: ["ignore", "ignore", "inherit"] });
  if (done.status) process.exit(done.status);
}
rmSync(raw, { recursive: true, force: true });

const weight = (dir) => (readdirSync(join(out, dir)).reduce((sum, f) => sum + statSync(join(out, dir, f)).size, 0) / 1e6).toFixed(1);
console.log(`${asked} answers: ${files.size} files (${weight("data")} MB), ${pictures.size} pictures (${weight("img")} MB)`);
