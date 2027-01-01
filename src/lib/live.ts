import { useQuery, useQueryClient } from "@tanstack/react-query";
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { z } from "zod";
import {
  type BuildLoad,
  ApiCallError,
  apiGet,
  bulkMatchSchema,
  call,
  type SettingsView,
  enemyStatsSchema,
  matchHistorySchema,
  mateStatsSchema,
  playerHeroStatsSchema,
  query,
  steamProfileSchema,
  type GamePhase,
  type GameState,
  type LaunchStatus,
  type LiveBoard,
  type LiveRoster,
  type ModTeam,
} from "./api";
import { addHeroStats, endedEarly, fullMatchParams, mergeCounts, type StatsModeParams } from "./matchLength";
import { findParties, type Party } from "./parties";
import { modeOfName, sessions } from "./profileStats";
import { levelOf } from "./souls";
import { rosterTags, type PlayerTag, type TagMatch } from "./playerTags";

/** Calls `handle` with the payload of every `event` the Rust side sends, for as long as the component lives. */
export function useTauriEvent<T>(event: string, handle: (payload: T) => void) {
  const latest = useRef(handle);
  latest.current = handle;
  useEffect(() => {
    const stop = listen<T>(event, (e) => latest.current(e.payload));
    return () => {
      stop.then((unlisten) => unlisten());
    };
  }, [event]);
}

type BackendStore = { value: unknown; fromEvent: boolean; listeners: Set<() => void> };
const backendStores = new Map<string, BackendStore>();

/**
 * One store per Rust-side value and window: the first reader asks `command` once and listens to
 * `event` for as long as the window lives; every later reader shares that listener and value.
 */
function backendStore(command: string, event: string): BackendStore {
  let store = backendStores.get(event);
  if (!store) {
    const s: BackendStore = { value: null, fromEvent: false, listeners: new Set() };
    const set = (value: unknown) => {
      s.value = value;
      for (const notify of s.listeners) notify();
    };
    // Listening comes first, so nothing is lost before the initial read. An event that arrives
    // meanwhile is newer than its answer.
    listen(event, (e) => {
      s.fromEvent = true;
      set(e.payload);
    })
      .then(() => call(command))
      .then((v) => !s.fromEvent && set(v), () => {});
    backendStores.set(event, s);
    store = s;
  }
  return store;
}

/** Follows a Rust-side value: initial read via `command`, then every `event`. */
export function useBackendValue<T>(command: string, event: string): T | null {
  const store = backendStore(command, event);
  const subscribe = useCallback(
    (notify: () => void) => {
      store.listeners.add(notify);
      return () => store.listeners.delete(notify);
    },
    [store],
  );
  return useSyncExternalStore(subscribe, () => store.value as T | null);
}

export function useGameState(): GameState | null {
  return useBackendValue<GameState>("get_game_state", "game-state");
}

const launchStatusKey = ["launch-status"];
const launchStatus = () => call<LaunchStatus>("get_launch_options");

/** Deadlock's launch options and whether Steam and Deadlock run. `store` takes the answer of a change. */
export function useLaunchStatus(enabled = true) {
  const client = useQueryClient();
  const query = useQuery({ queryKey: launchStatusKey, queryFn: launchStatus, enabled, staleTime: 0, refetchOnWindowFocus: true });
  return {
    status: query.data ?? null,
    error: query.error,
    refresh: () => client.fetchQuery({ queryKey: launchStatusKey, queryFn: launchStatus, staleTime: 0 }),
    store: (status: LaunchStatus) => client.setQueryData(launchStatusKey, status),
  };
}

/** The player's account: the one Deadlock ran with, before that the one signed in to Steam. */
export function useOwnAccountId(): number | null {
  const game = useGameState();
  const played = game?.localAccountId ?? null;
  const steam = useQuery({ queryKey: launchStatusKey, queryFn: launchStatus, enabled: game != null && played == null, staleTime: Infinity });
  return played ?? steam.data?.accountId ?? null;
}

/** The enemy team from the build loader mod, read in game; empty until the mod reports it. */
export function useModTeam(): ModTeam | null {
  return useBackendValue<ModTeam>("get_mod_team", "mod-team");
}

/** How far the last build of this match is on its way into the shop. */
export function useBuildLoad(): BuildLoad | null {
  return useBackendValue<BuildLoad>("get_build_load", "build-load");
}

/** Everyone's souls, level and K/D/A from the build loader mod; null outside a match and without the mod. */
export function useLiveBoard(): LiveBoard | null {
  return useBackendValue<LiveBoard>("get_live_board", "live-board");
}

/** The roster is fetched by the Rust side (with retries) and shared by all windows. */
export function useLiveRoster(): LiveRoster | null {
  return useBackendValue<LiveRoster>("get_live_roster", "live-roster");
}

/** A player's stored matches; the Live and Profile pages share this cache entry. */
export function useMatchHistory(accountId: number | null) {
  return useQuery({
    queryKey: ["match-history", accountId],
    enabled: accountId != null,
    queryFn: () => apiGet(`/v1/players/${accountId}/match-history`, z.array(matchHistorySchema)),
  });
}

const FREQUENT_MATCHES = 50;

/** The heroes a player has played most lately, most played first. */
export function useFrequentHeroes(accountId: number | null, count: number): number[] {
  const { data } = useMatchHistory(accountId);
  return useMemo(() => {
    const played = new Map<number, number>();
    const latest = [...(data ?? [])].sort((a, b) => b.start_time - a.start_time).slice(0, FREQUENT_MATCHES);
    for (const m of latest) played.set(m.hero_id, (played.get(m.hero_id) ?? 0) + 1);
    return [...played].sort((a, b) => b[1] - a[1]).slice(0, count).map(([hero]) => hero);
  }, [data, count]);
}

export const settingsViewKey = ["settings-view"];

/**
 * Deadlock Stats' own settings and what it found on disk (console.log, build loader). One cache entry per
 * window: Settings and the setup write each new view into it, so every page sees a change at once.
 */
export function useSettingsQuery() {
  // On focus too: the player may come back from changing something in the game.
  return useQuery({ queryKey: settingsViewKey, queryFn: () => call<SettingsView>("get_settings"), staleTime: 10_000, refetchOnWindowFocus: true });
}

/** The build loader is in the game folder, current or not. */
export function modPresent(view: SettingsView | null): boolean {
  return view?.buildMod.state === "installed" || view?.buildMod.state === "outdated";
}

export function useSettingsView(): SettingsView | null {
  return useSettingsQuery().data ?? null;
}

export const phaseText: Record<GamePhase, string> = {
  NotRunning: "Deadlock not running",
  MainMenu: "In the main menu",
  Hideout: "In the hideout",
  PartyHideout: "In the hideout with a party",
  InQueue: "In queue",
  MatchIntro: "Match loading",
  InMatch: "In match",
  PostMatch: "Match over",
  Spectating: "Spectating",
};

export function isMatchPhase(game: GameState | null): game is GameState & { matchId: number } {
  return !!game && game.matchId != null && (game.phase === "MatchIntro" || game.phase === "InMatch");
}

/** Players in a full match: 8 in Street Brawl, else 12 (like `GameState::expected_players`). */
export function expectedPlayers(game: GameState | null): number {
  return game?.matchMode === "StreetBrawl" ? 8 : 12;
}

const accountRankSchema = z.object({ account_id: z.number(), badge: z.number().nullish() }).loose();
const TEN_MIN = 10 * 60 * 1000;

/** Account ids as one cache key part: sorted as numbers, so every caller with the same players shares the entry. */
const idList = (ids: number[]) => [...new Set(ids)].sort((a, b) => a - b).join(",");
export const steamProfilesKey = (ids: number[]) => ["steam-profile", idList(ids)];
export const playerHeroStatsKey = (ids: number[], mode?: StatsModeParams) =>
  mode ? ["player-hero-stats", idList(ids), mode.game_mode ?? "", mode.match_mode ?? ""] : ["player-hero-stats", idList(ids)];
export const mateStatsKey = (id: number | null, mode?: StatsModeParams) =>
  mode ? ["mate-stats", id, mode.game_mode ?? "", mode.match_mode ?? ""] : ["mate-stats", id];

/** Steam names and avatars, one batched request. */
export function useSteamProfiles(accountIds: number[]) {
  const ids = idList(accountIds);
  return useQuery({
    queryKey: steamProfilesKey(accountIds),
    enabled: ids.length > 0,
    queryFn: () => apiGet(`/v1/players/steam${query({ account_ids: ids })}`, z.array(steamProfileSchema)),
    staleTime: TEN_MIN,
  });
}

/** One request per game mode of the filter, without the matches that ended too soon. */
const perGameMode = <T>(path: string, params: Record<string, string>, mode: StatsModeParams | undefined, schema: z.ZodType<T[]>) =>
  Promise.all(fullMatchParams(mode).map((part) => apiGet(`${path}${query({ ...params, ...part })}`, schema)));

/** Every hero each player has played, batched for all of them. */
export function usePlayerHeroStats(accountIds: number[], mode?: StatsModeParams) {
  const ids = idList(accountIds);
  return useQuery({
    queryKey: playerHeroStatsKey(accountIds, mode),
    enabled: ids.length > 0,
    queryFn: async () => mergeCounts(await perGameMode("/v1/players/hero-stats", { account_ids: ids }, mode, z.array(playerHeroStatsSchema)), (h) => `${h.account_id}:${h.hero_id}`, addHeroStats),
    staleTime: TEN_MIN,
  });
}

/** Who a player has played with, and how it went. */
export function useMateStats(accountId: number | null, mode?: StatsModeParams) {
  return useQuery({
    queryKey: mateStatsKey(accountId, mode),
    enabled: accountId != null,
    queryFn: async () => mergeCounts(await perGameMode(`/v1/players/${accountId}/mate-stats`, {}, mode, z.array(mateStatsSchema)), (m) => m.mate_id),
    staleTime: TEN_MIN,
  });
}

/** The rank of each player, one batched request. */
export function usePlayerRanks(accountIds: number[]) {
  const ids = idList(accountIds);
  return useQuery({
    queryKey: ["ranks", ids],
    enabled: ids.length > 0,
    queryFn: () => apiGet(`/v1/players/rank${query({ account_ids: ids })}`, z.array(accountRankSchema)),
    staleTime: TEN_MIN,
  });
}

/** Ranks and hero stats for everyone in the roster: batched requests. */
export function useRosterStats(accountIds: number[]) {
  const ranks = usePlayerRanks(accountIds);
  const heroStats = usePlayerHeroStats(accountIds);
  // The top-match list has no names; one batched request fills them in.
  const names = useSteamProfiles(accountIds);
  return { ranks, heroStats, names };
}

const DAY_S = 24 * 60 * 60;

/**
 * The last two weeks of everyone in a match, for their tags and who plays together: one request of
 * about 100 KB for all twelve. `ready` waits for the whole roster, so it is asked only once.
 */
export function useRosterMatches(accountIds: number[], ready: boolean) {
  const ids = idList(accountIds);
  return useQuery({
    queryKey: ["roster-matches", ids],
    enabled: ready && ids.length > 0,
    staleTime: 30 * 60 * 1000,
    queryFn: async () => {
      const today = Math.floor(Date.now() / 1000 / DAY_S) * DAY_S;
      try {
        return await apiGet(
          `/v1/matches/metadata${query({
            account_ids: ids,
            only_filtered_players: "true",
            include_info: "true",
            include_player_kda: "true",
            extra_player_columns: "hero_id,team",
            min_unix_timestamp: today - 14 * DAY_S,
            order_by: "match_id",
            order_direction: "desc",
            limit: 300,
          })}`,
          z.array(bulkMatchSchema),
        );
      } catch (error) {
        // 404: none of them has a stored match in that time.
        if (error instanceof ApiCallError && error.status === 404) return [];
        throw error;
      }
    },
  });
}

export type RosterMatches = z.infer<typeof bulkMatchSchema>[];
const startOf = (m: RosterMatches[number]) => Date.parse(`${m.start_time.replace(" ", "T")}Z`) / 1000;

/** Who of the roster plays together lately, by team. */
export function useParties(players: { accountId: number; team: number }[], matches: RosterMatches | undefined): Party[] {
  return useMemo(() => {
    const shared = (matches ?? []).map((m) => ({ startTime: startOf(m), players: (m.players ?? []).map((p) => ({ accountId: p.account_id, team: p.team })) }));
    return findParties(players, shared, Date.now() / 1000);
  }, [players, matches]);
}

/** Tags for everyone in a match: streaks, KDA, one-trick … */
export function useRosterTags(matches: RosterMatches | undefined): Map<number, PlayerTag[]> {
  return useMemo(() => {
    const byPlayer = new Map<number, TagMatch[]>();
    for (const m of matches ?? []) {
      const mode = modeOfName(m.match_mode, m.game_mode);
      if (mode === "other" || endedEarly(m.duration_s, mode)) continue;
      const startTime = startOf(m);
      for (const p of m.players ?? []) {
        const list = byPlayer.get(p.account_id) ?? [];
        byPlayer.set(p.account_id, list);
        list.push({
          startTime,
          durationS: m.duration_s ?? null,
          won: m.winning_team ? m.winning_team === p.team : null,
          heroId: p.hero_id,
          kills: p.kills,
          deaths: p.deaths,
          assists: p.assists,
        });
      }
    }
    const now = Date.now() / 1000;
    return new Map(
      [...byPlayer].map(([id, list]) => {
        const played = list.map((m) => ({ startTime: m.startTime, durationS: m.durationS, won: m.won, heroId: m.heroId }));
        return [id, rosterTags(list, sessions(played)[0]?.length ?? 0, now)];
      }),
    );
  }, [matches]);
}

function useEnemyStats(accountId: number | null) {
  return useQuery({
    queryKey: ["enemy-stats", accountId],
    enabled: accountId != null,
    queryFn: async () => (await perGameMode(`/v1/players/${accountId}/enemy-stats`, {}, undefined, z.array(enemyStatsSchema))).flat(),
    staleTime: TEN_MIN,
  });
}

/** Who the local player has played with and against before. */
export function useHistoryWith(ownAccountId: number | null) {
  const mates = useMateStats(ownAccountId);
  const enemies = useEnemyStats(ownAccountId);
  return { mates, enemies };
}

/**
 * About which rank tier an unranked player plays at: the average of the ranked players among a
 * hundred opponents, or null with fewer than five of them. `accountId` null asks nothing.
 */
export function useLevelFromOpponents(accountId: number | null): number | null {
  const enemies = useEnemyStats(accountId);
  const ids = (enemies.data ?? []).slice(0, 100).map((e) => e.enemy_id);
  const ranks = usePlayerRanks(ids);
  const known = (ranks.data ?? []).map((r) => r.badge ?? 0).filter((b) => b > 0);
  return known.length >= 5 ? levelOf(known) : null;
}

export function useLocalMatches() {
  return useBackendValue<import("./api").LocalMatch[]>("local_matches", "local-matches") ?? [];
}
