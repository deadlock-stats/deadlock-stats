import { invoke } from "@tauri-apps/api/core";
import { z } from "zod";
import { readableName } from "./itemName.ts";
import type { DamageMatrix } from "./matchDetail";
import type { RecordingSettings } from "./recordings";

export type ApiError = { status?: number | null; message: string; retryAfterS?: number | null };

export class ApiCallError extends Error {
  readonly status: number | null;
  readonly retryAfterS: number | null;
  constructor(error: ApiError) {
    super(error.message);
    this.status = error.status ?? null;
    this.retryAfterS = error.retryAfterS ?? null;
  }
}

function toError(raw: unknown): Error {
  if (raw && typeof raw === "object" && "message" in raw) return new ApiCallError(raw as ApiError);
  return new Error(String(raw));
}

/** GET a Deadlock API path through the Rust client (cache, rate limits, optional key). */
export async function apiGet<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await invoke("api_get", { path });
  } catch (error) {
    throw toError(error);
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Unexpected response from ${path.split("?")[0]}: ${parsed.error.issues[0]?.message ?? ""}`);
  }
  return parsed.data;
}

export async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw toError(error);
  }
}

/** Opens the project's website, Discord server or GitHub page in the browser. */
export const openProjectPage = (page: "website" | "discord" | "github") => void call("open_project_page", { page }).catch(() => {});

export function query(params: Record<string, string | number | undefined | null>): string {
  const parts = Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== null && value !== "")
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
  return parts.length ? `?${parts.join("&")}` : "";
}

// Schemas: only the fields the UI uses; everything else passes through untouched.
const num = z.number();
const optNum = z.number().nullish();

export const heroSchema = z.object({
  id: num,
  name: z.string(),
  class_name: z.string(),
  hero_type: z.string().nullish(),
  player_selectable: z.boolean().nullish(),
  disabled: z.boolean().nullish(),
  images: z
    .object({
      /** 128×128. */
      icon_image_small: z.string().nullish(),
      icon_image_small_webp: z.string().nullish(),
      /** 280×380 portrait. */
      icon_hero_card: z.string().nullish(),
      icon_hero_card_webp: z.string().nullish(),
      minimap_image: z.string().nullish(),
      top_bar_vertical_image: z.string().nullish(),
    })
    .loose(),
  /** Slot name (`signature1` … `signature4`) to item class name. */
  items: z.record(z.string(), z.string()).nullish(),
  /** `hero_select` lies in the hero's model folder, the name console.log uses for the hero. */
  models: z.object({ hero_select: z.string().nullish() }).loose().nullish(),
});
export type Hero = z.infer<typeof heroSchema>;

/** `GET /v1/assets/map`: the minimap picture and where the objectives stand on it. */
export const mapSchema = z
  .object({
    /** Half the side of the map in game units. */
    radius: num,
    images: z.object({ minimap: z.string() }).loose(),
    objective_positions: z.record(z.string(), z.object({ left_relative: num, top_relative: num }).loose()),
  })
  .loose();

export const itemSchema = z
  .object({
    id: num,
    /** New items can come without a name; the API then repeats the class name. */
    name: z.string().transform(readableName).nullish(),
    class_name: z.string().nullish(),
    type: z.string().nullish(),
    item_slot_type: z.string().nullish(),
    item_tier: optNum,
    cost: optNum,
    /** The item's current shop art. `image` is the old mod symbol, shared by several items. */
    shop_image: z.string().nullish(),
    shop_image_webp: z.string().nullish(),
    image: z.string().nullish(),
    shopable: z.boolean().nullish(),
    /** Set on items that are bound to one of the hero's abilities when bought, like Quicksilver Reload. */
    imbue: z.string().nullish(),
    /** Class names of the items this one is built from. */
    component_items: z.array(z.string()).nullish(),
  })
  .loose();
export type Item = z.infer<typeof itemSchema>;

export const rankSchema = z.object({
  tier: num,
  name: z.string(),
  color: z.string().nullish(),
  images: z.record(z.string(), z.string()).nullish(),
});
export type Rank = z.infer<typeof rankSchema>;

export const heroStatsRowSchema = z.object({ hero_id: num, wins: num, losses: num, matches: num }).loose();

export const counterRowSchema = z.object({
  hero_id: num,
  enemy_hero_id: num,
  wins: num,
  matches_played: num,
});
export const synergyRowSchema = z.object({ hero_id1: num, hero_id2: num, wins: num, matches_played: num });
export const itemStatsRowSchema = z
  .object({ item_id: num, bucket: optNum, wins: num, losses: num, matches: num, players: optNum, avg_buy_time_s: optNum, sold: optNum })
  .loose();
export type ItemStatsRow = z.infer<typeof itemStatsRowSchema>;

/** Percentage points an item adds to the chance to win, against others bought in the same situation, with the ends of its interval. */
export const itemValueSchema = z.object({ item_id: num, wpa: z.number(), wpa_low: z.number(), wpa_high: z.number() }).loose();
export type ItemValue = z.infer<typeof itemValueSchema>;

export const heroBuildStatsSchema = z.object({ hero_id: num, hero_build_id: num, wins: num, losses: num, matches: num, players: optNum }).loose();

/** The players whose ability order starts with `abilities` (one entry per point, unlocks included). */
export const abilityTreeNodeSchema = z
  .object({
    abilities: z.array(num),
    avg_upgrade_time_s: z.number().nullish(),
    wins: num,
    losses: num,
    matches: num,
  })
  .loose();
export type AbilityTreeNode = z.infer<typeof abilityTreeNodeSchema>;

const buildModSchema = z
  .object({ ability_id: num, annotation: z.string().nullish(), imbue_target_ability_id: optNum })
  .loose();
const buildCategorySchema = z
  .object({ name: z.string().nullish(), description: z.string().nullish(), optional: z.boolean().nullish(), mods: z.array(buildModSchema).nullish() })
  .loose();
/** One step of a build's ability order: currency 2 is an unlock, 1 ability points (delta < 0 = spent). */
const currencyChangeSchema = z.object({ ability_id: num, currency_type: num, delta: num, annotation: z.string().nullish() }).loose();

export const buildSearchSchema = z.object({
  hero_build: z
    .object({
      hero_id: num,
      hero_build_id: num,
      author_account_id: optNum,
      name: z.string().nullish(),
      description: z.string().nullish(),
      version: optNum,
      last_updated_timestamp: optNum,
      details: z
        .object({
          mod_categories: z.array(buildCategorySchema).nullish(),
          ability_order: z.object({ currency_changes: z.array(currencyChangeSchema).nullish() }).loose().nullish(),
        })
        .loose()
        .nullish(),
    })
    .loose(),
  num_favorites: optNum,
  num_weekly_favorites: optNum,
}).loose();

export type BuildSearch = z.infer<typeof buildSearchSchema>;

export const mateStatsSchema = z.object({ mate_id: num, wins: num, matches_played: num }).loose();
export const enemyStatsSchema = z.object({ enemy_id: num, wins: num, matches_played: num }).loose();

/** `GET /v1/matches/metadata` (bulk): teams are "Team0"/"Team1", times are UTC strings. */
export const bulkPlayerSchema = z
  .object({
    account_id: num,
    hero_id: num,
    team: z.string(),
    kills: optNum,
    deaths: optNum,
    assists: optNum,
    net_worth: optNum,
    last_hits: optNum,
    denies: optNum,
    player_level: optNum,
    mvp_rank: optNum,
  })
  .loose();
export const bulkMatchSchema = z
  .object({
    match_id: num,
    start_time: z.string(),
    winning_team: z.string().nullish(),
    duration_s: optNum,
    match_mode: z.string().nullish(),
    game_mode: z.string().nullish(),
    players: z.array(bulkPlayerSchema).nullish(),
  })
  .loose();

/** `GET /v1/matches/{id}/metadata`: full post-match data, only the parts the app shows. */
const metaItemSchema = z.object({ game_time_s: num, item_id: num, sold_time_s: optNum, upgrade_id: optNum }).loose();
/** A player's totals at one point of the match: every 3 minutes up to 15, then every 5, and at the end. */
const metaSnapshotSchema = z
  .object({
    time_stamp_s: num,
    net_worth: num,
    player_damage: optNum,
    player_damage_taken: optNum,
    player_healing: optNum,
    shots_hit: optNum,
    shots_missed: optNum,
    deaths: optNum,
    boss_damage: optNum,
    neutral_damage: optNum,
    hero_bullets_hit: optNum,
    hero_bullets_hit_crit: optNum,
  })
  .loose();
const metaDeathSchema = z
  .object({
    game_time_s: num,
    killer_player_slot: optNum,
    time_to_kill_s: optNum,
    death_duration_s: optNum,
    death_pos: z.object({ x: num, y: num }).loose().nullish(),
  })
  .loose();
/** Positions for the map replay, made compact by `matchcache.rs`. */
const replaySchema = z.object({
  radius: num,
  steps: num,
  players: z.array(z.object({ player_slot: num, x: z.array(num), y: z.array(num) })),
});
export const matchMetadataSchema = z
  .object({
    match_info: z
      .object({
        match_id: num,
        start_time: num,
        duration_s: num,
        winning_team: num,
        game_mode: optNum,
        match_mode: optNum,
        not_scored: z.boolean().nullish(),
        replay: replaySchema.nullish(),
        objectives: z.array(z.object({ team: num, team_objective_id: num, destroyed_time_s: optNum }).loose()).nullish(),
        mid_boss: z.array(z.object({ team_killed: optNum, destroyed_time_s: num }).loose()).nullish(),
        match_pauses: z.array(z.object({ game_time_s: num, pause_duration_s: num }).loose()).nullish(),
        /** Who dealt how much damage to whom, by source; read by `damageBySource`. */
        damage_matrix: z.custom<DamageMatrix>((v) => v == null || typeof v === "object").nullish(),
        players: z.array(
          z
            .object({
              account_id: num,
              hero_id: num,
              team: num,
              kills: num,
              deaths: num,
              assists: num,
              net_worth: num,
              last_hits: optNum,
              denies: optNum,
              level: optNum,
              player_slot: optNum,
              assigned_lane: optNum,
              items: z.array(metaItemSchema).nullish(),
              stats: z.array(metaSnapshotSchema).nullish(),
              death_details: z.array(metaDeathSchema).nullish(),
              /** 0 for everyone who stayed. */
              abandon_match_time_s: optNum,
            })
            .loose(),
        ),
      })
      .loose(),
  })
  .loose();

export type MatchInfo = z.infer<typeof matchMetadataSchema>["match_info"];

export const steamProfileSchema = z.object({
  account_id: num,
  personaname: z.string().nullish(),
  avatarmedium: z.string().nullish(),
  avatar: z.string().nullish(),
  countrycode: z.string().nullish(),
  matches_played_last_30d: optNum,
  last_team_avg_badge: optNum,
});

export const playerRankSchema = z.object({
  badge: optNum,
  rank: optNum,
  subrank: optNum,
  /** The last ranked match's rank data: points, placement and demotion protection. */
  last_match: z
    .object({
      start_time: optNum,
      player_rank_final_flat_progress: optNum,
      player_rank_initial_calibration_games: optNum,
      player_rank_initial_demotion_protection_games: optNum,
      player_rank_consumed_demotion_protection: z.boolean().nullish(),
    })
    .loose()
    .nullish(),
});

export type PlayerRank = z.infer<typeof playerRankSchema>;

/** `GET /v1/players/rank/distribution`: ranked players per badge. */
export const rankCountSchema = z.object({ badge: num, players: num }).loose();

/** `GET /v1/analytics/scoreboards/players?sort_by=rank`: `rank` is the place, `badge_progress` the points into the badge. */
export const scoreboardSchema = z.object({ rank: num, account_id: num, value: num, matches: num, badge: optNum, badge_progress: optNum }).loose();

/** `GET /v1/leaderboard/{region}`: Valve's board, which has names but no accounts. */
export const leaderboardSchema = z
  .object({
    entries: z.array(z.object({ account_name: z.string().nullish(), rank: optNum, possible_account_ids: z.array(num), top_hero_ids: z.array(num) }).loose()),
  })
  .loose();

/** `GET /v1/players/hero-stats` for many players: not loose, so the long match lists are dropped right away. */
export const rankedTotalsSchema = z.object({
  account_id: num,
  hero_id: num,
  matches_played: num,
  wins: num,
  kills: num,
  deaths: num,
  assists: num,
  time_played: optNum,
  networth_per_min: optNum,
  damage_per_min: optNum,
});

/** `GET /v1/assets/ranked-seasons`: points per subrank and per win. */
export const rankedSeasonSchema = z
  .object({
    ranked_type: z.string().nullish(),
    base_win_loss_point_grant: optNum,
    intervals: z.array(z.object({ interval: num, start_timestamp: optNum }).loose()).nullish(),
    rank_info: z.array(z.object({ sub_rank_xp: z.array(num).nullish() }).loose()).nullish(),
  })
  .loose();

/** One metric's spread over single matches (`/v1/analytics/player-stats/metrics`). */
const metricValuesSchema = z
  .object({
    avg: optNum,
    std: optNum,
    percentile1: optNum,
    percentile5: optNum,
    percentile10: optNum,
    percentile25: optNum,
    percentile50: optNum,
    percentile75: optNum,
    percentile90: optNum,
    percentile95: optNum,
    percentile99: optNum,
  })
  .loose();
export const playerMetricsSchema = z.record(z.string(), z.unknown()).transform((raw) => {
  const out: Record<string, z.infer<typeof metricValuesSchema>> = {};
  for (const [key, value] of Object.entries(raw)) {
    const parsed = metricValuesSchema.safeParse(value);
    if (parsed.success) out[key] = parsed.data;
  }
  return out;
});
/** The same with `bucket=hero`: one entry per hero. */
export const heroMetricsSchema = z.object({ bucket: num }).loose().transform(({ bucket, ...rest }) => ({ heroId: bucket, metrics: playerMetricsSchema.parse(rest) }));

/** `GET /v1/analytics/player-performance-curve`: averages at the game's own snapshot times. */
export const performancePointSchema = z
  .object({
    game_time: num,
    net_worth_avg: num,
    net_worth_std: num,
    deaths_avg: num,
    deaths_std: num,
    player_damage_avg: num,
    boss_damage_avg: num,
    samples: num,
  })
  .loose();

/** The same for one hero, with what the live grade reads. */
export const heroPerformancePointSchema = z
  .object({
    game_time: num,
    net_worth_avg: num,
    net_worth_std: num,
    kills_avg: num,
    kills_std: num,
    deaths_avg: num,
    deaths_std: num,
    assists_avg: num,
    assists_std: num,
    samples: num,
  })
  .loose();

/**
 * `GET /v1/matches/metadata` with only the columns the strengths chart needs. The `stats_*` lists
 * run along `stats_time_stamp_s`; their last entry is the end of the match.
 */
const column = z.array(num).nullish();
export const statMatchSchema = z
  .object({
    match_id: num,
    start_time: z.string(),
    duration_s: num,
    winning_team: z.string().nullish(),
    not_scored: z.boolean().nullish(),
    players: z.array(
      z
        .object({
          account_id: num,
          hero_id: num,
          team: z.string(),
          kills: num,
          deaths: num,
          assists: num,
          net_worth: num,
          last_hits: num,
          denies: num,
          stats_time_stamp_s: column,
          stats_net_worth: column,
          stats_deaths: column,
          stats_player_damage: column,
          stats_boss_damage: column,
          stats_neutral_damage: column,
          stats_shots_hit: column,
          stats_shots_missed: column,
          stats_hero_bullets_hit: column,
          stats_hero_bullets_hit_crit: column,
        })
        .loose(),
    ),
  })
  .loose();
export type StatMatch = z.infer<typeof statMatchSchema>;

/** A match with everyone's deaths, as the bulk metadata endpoint gives them. */
export const deathMatchSchema = z
  .object({
    match_id: num,
    not_scored: z.boolean().nullish(),
    players: z.array(
      z
        .object({
          account_id: num,
          hero_id: num,
          team: z.string(),
          player_slot: optNum,
          assigned_lane: optNum,
          death_details: z
            .array(
              z
                .object({ game_time_s: num, killer_player_slot: optNum, death_pos: z.array(num).nullish(), death_duration_s: optNum })
                .loose(),
            )
            .nullish(),
        })
        .loose(),
    ),
  })
  .loose();
export type DeathMatch = z.infer<typeof deathMatchSchema>;

export const matchHistorySchema = z.object({
  match_id: num,
  hero_id: num,
  start_time: num,
  match_duration_s: num,
  match_result: num,
  player_team: num,
  player_kills: num,
  player_deaths: num,
  player_assists: num,
  net_worth: num,
  match_mode: optNum,
  game_mode: optNum,
  /** The rank after this match, in ranked matches only. */
  ranked_display_badge: optNum,
});
export type MatchHistoryEntry = z.infer<typeof matchHistorySchema>;

export const playerHeroStatsSchema = z
  .object({ account_id: num, hero_id: num, matches_played: num, wins: num, kills: num, deaths: num, assists: num })
  .loose();
export type PlayerHeroStats = z.infer<typeof playerHeroStatsSchema>;

// Live data from the Rust side.
export type GamePhase = "NotRunning" | "MainMenu" | "Hideout" | "PartyHideout" | "InQueue" | "MatchIntro" | "InMatch" | "PostMatch" | "Spectating";

export type GameState = {
  phase: GamePhase;
  matchMode: string;
  heroKey: string | null;
  partySize: number;
  mapName: string | null;
  matchId: number | null;
  localAccountId: number | null;
  matchStartTime: number | null;
};

export type RosterPlayer = { accountId: number; name: string | null; team: number; heroId: number };
/** The enemy team as the build loader mod read it from the game's top bar (hero names). */
export type ModTeam = { enemies: string[]; total: number };

/** The last build on its way into the game's shop (see `autoload.rs`). */
export type BuildLoad = { id: string | null; phase: "idle" | "waiting" | "loading" | "loaded" | "failed" };

/** The own souls in the running match, from the build loader mod about every five seconds. */
export type LiveSouls = { clockS: number; souls: number };

/** Everyone's values in the game's top bar, about every five seconds; null for one it left empty. */
export type LivePlayer = {
  side: "own" | "ally" | "enemy";
  heroId: number;
  level: number | null;
  souls: number | null;
  kills: number | null;
  deaths: number | null;
  assists: number | null;
};
export type LiveBoard = { clockS: number; players: LivePlayer[] };

export type LiveRoster = {
  matchId: number | null;
  roster: Roster | null;
  loading: boolean;
  error: ApiError | null;
  attempts: number;
  nextRetryS: number | null;
};
export type LocalMatch = {
  matchId: number;
  accountId: number | null;
  heroKey: string | null;
  matchMode: string;
  startedAt: number | null;
  endedAt: number;
  known: boolean;
  reports: number;
  /** What the game showed at the end, until the API has the match; only with the build loader. */
  end: MatchEnd | null;
};
export type EndPlayer = LivePlayer & { accountId: number | null };
export type MatchEnd = {
  clockS: number;
  won: boolean | null;
  players: EndPlayer[];
  /** Both teams' souls, once a minute. */
  souls: { clockS: number; own: number; enemy: number }[];
};
/** What the app recommended in a match (see `buildlog.rs`). */
export type RecommendedBuildRecord = {
  matchId: number;
  heroId: number;
  enemyIds: number[];
  sections: { id: string; items: number[] }[];
  accountId: number | null;
  /** The build loader put it into the game. */
  loaded: boolean;
};
export type Roster = {
  matchId: number;
  source: "Hud" | "ActiveMatches" | "LiveBroadcast";
  players: RosterPlayer[];
  complete: boolean;
  elapsedMs: number;
  bytesRead: number;
};

/** Deadlock's Steam launch options (see `launchoptions.rs`). */
export type LaunchStatus = {
  accountId: number | null;
  /** "" when none are set; null when Steam's settings were not found. */
  options: string | null;
  condebug: boolean;
  steamRunning: boolean;
  gameRunning: boolean;
  /** `console.log` was written to in the last two hours. */
  logging: boolean;
};

export type SettingsView = {
  gamePath: string | null;
  detectedGamePath: string | null;
  effectiveGamePath: string | null;
  consoleLogPath: string | null;
  consoleLogExists: boolean;
  /** Where the deadlock-api.com key comes from; null without one. */
  apiKey: "saved" | "env" | null;
  reportMatches: boolean;
  buildMod: {
    state: "noGame" | "notInstalled" | "installed" | "outdated";
    file: string | null;
    /** Whether gameinfo.gi lets Deadlock load the addons folder; null without a game folder. */
    addons: "enabled" | "missing" | "unknown" | null;
  };
  autoLoad: boolean;
  autoOverlay: boolean;
  /** Deadlock is set to exclusive full screen, which hides the overlay. */
  gameFullscreen: boolean;
  /** Whether Windows' multiplane overlays (MPO) are set to off, and whether that still needs a restart; null outside Windows. */
  mpo: { off: boolean; needsRestart: boolean } | null;
  /** "" when off. */
  hotkeyOverlay: string;
  hotkeyOverlayClose: string;
  /** How each hotkey went when it was registered: id 1 folds the overlay, 2 marks in a recording, 3 closes the overlay. */
  hotkeys: { id: number; combo: string; error: string | null }[];
  recording: RecordingSettings;
  /** Where recordings go right now. */
  recordingFolder: string;
  /** The app was installed and can remove itself; false on Linux. */
  canUninstall: boolean;
  autostart: boolean;
  /** Install a new version when the app starts. */
  autoUpdate: boolean;
  /** Closing the window leaves the app running in the tray. */
  background: boolean;
  /** Bring up Live when a match starts. */
  showLive: boolean;
  setupDone: boolean;
};
