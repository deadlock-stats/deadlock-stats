// The app's own interface in the browser: Tauri's mock takes the place of the Rust side.
import { mockConvertFileSrc, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import { answer } from "./api";
import { LIVE_HEROES, NOW, OWN, people } from "./world";

declare const __APP_VERSION__: string;

const overlay = new URLSearchParams(location.search).get("window") === "overlay";
mockWindows(overlay ? "overlay" : "main", overlay ? "main" : "overlay");
mockConvertFileSrc("windows");

const MATCH = 99_000_001;
const start = NOW - 754;
const game = { phase: "InMatch", matchMode: "Ranked", heroKey: "inferno", partySize: 2, mapName: "street_test", matchId: MATCH, localAccountId: OWN, matchStartTime: start };
const roster = {
  matchId: MATCH, loading: false, error: null, attempts: 1, nextRetryS: null,
  roster: { matchId: MATCH, source: "Hud", complete: true, elapsedMs: 410, bytesRead: 0, players: people.map((p, i) => ({ accountId: p.id, name: p.name, team: i < 6 ? 0 : 1, heroId: LIVE_HEROES[i]! })) },
};
const enemies = { enemies: ["Seven", "Lash", "Wraith", "Warden", "Lady Geist", "Paradox"], total: 6 };

const settings: Record<string, unknown> = {
  gamePath: null, detectedGamePath: "C:\\Steam\\steamapps\\common\\Deadlock", effectiveGamePath: "C:\\Steam\\steamapps\\common\\Deadlock",
  consoleLogPath: "C:\\Steam\\steamapps\\common\\Deadlock\\game\\citadel\\console.log", consoleLogExists: true, apiKey: null, reportMatches: true,
  buildMod: { state: "installed", file: "pak01_dir.vpk", addons: "enabled" }, autoLoad: false, autoOverlay: true, gameFullscreen: false, mpo: { off: false, needsRestart: false },
  hotkeyOverlay: "Ctrl+Shift+O", hotkeyOverlayClose: "Ctrl+Shift+X", hotkeys: [],
  recording: { enabled: false, maxHeight: 1080, fps: 60, mbit: 12, sound: "game", microphone: false, overlayInVideo: false, hotkeyMark: "F9", folder: null, limits: { count: null, days: null, gigabytes: 10 } },
  recordingFolder: "C:\\Videos\\Deadlock Stats", autostart: false, autoUpdate: true, background: true, showLive: true, setupDone: true, canUninstall: true,
};
const change = (patch: Record<string, unknown>) => ({ ...Object.assign(settings, patch) });

function toggleOverlay() {
  if (overlay) return;
  const open = document.getElementById("demo-overlay");
  if (open) return open.remove();
  const frame = document.createElement("iframe");
  frame.id = "demo-overlay";
  frame.setAttribute("aria-label", "The overlay");
  frame.src = "?window=overlay";
  frame.allow = "clipboard-write";
  frame.style.cssText = "position:fixed;right:18px;top:52px;width:440px;height:560px;max-height:calc(100% - 70px);border:0;border-radius:10px;box-shadow:0 0 0 1px #4d453d,0 24px 60px #000c;z-index:50;color-scheme:dark";
  document.body.append(frame);
}

/** A build on its way into the shop, which "opens" by itself here. */
let buildLoad = { id: null as string | null, phase: "idle" };
function loadBuild(id: string) {
  const step = (phase: string) => {
    buildLoad = { id, phase };
    void emit("build-load", buildLoad);
  };
  step("waiting");
  window.setTimeout(step, 1800, "loading");
  window.setTimeout(step, 2800, "loaded");
}

/** Everyone's values, growing with the match like the own souls below. */
const clock = () => Math.floor(Date.now() / 1000) - start;
const ownSouls = () => Math.round(11800 + (clock() - 754) * 15 + Math.sin(clock() / 9) * 60);
function board() {
  const own = people.findIndex((p) => p.id === OWN);
  const players = LIVE_HEROES.map((heroId, i) => {
    const pace = [1, 0.94, 0.86, 1.08, 0.9, 0.79, 1.12, 0.83, 0.97, 0.88, 0.76, 0.91][i] ?? 0.9;
    const minutes = clock() / 60;
    return {
      heroId, side: i === own ? "own" : i < 6 ? "ally" : "enemy", level: Math.round(16 * pace + (minutes - 12) * 0.4), souls: Math.round(ownSouls() * (i === own ? 1 : pace)),
      kills: Math.round(pace * minutes * 0.33), deaths: (i * 5) % 4 + 1, assists: (i * 7) % 6 + 3,
    };
  });
  return { clockS: clock(), players };
}

mockIPC(
  async (cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case "api_get": return answer(String(a.path));
      case "get_game_state": return game;
      case "get_live_roster": case "refresh_live_roster": return roster;
      case "get_mod_team": return enemies;
      case "get_live_board": return board();
      case "local_matches": case "list_recordings": return [];
      case "get_recorder_state": return { phase: "off", since: null, problem: null };
      case "recording_cleanup": return { count: 0, bytes: 0 };
      case "recommended_build": case "kept_board": return null;
      case "refresh_profile": return { historySynced: true, historyWaitMin: null };
      case "get_launch_options": case "add_condebug": return { accountId: OWN, options: "-condebug", condebug: true, steamRunning: true, gameRunning: true, logging: true };
      case "get_build_load": return buildLoad;
      case "load_build": return loadBuild(String(a.id));
      case "set_auto_load": return change({ autoLoad: a.enabled });
      case "set_auto_overlay": return change({ autoOverlay: a.enabled });
      case "set_auto_update": return change({ autoUpdate: a.enabled });
      case "set_autostart": return change({ autostart: a.enabled });
      case "set_background": return change({ background: a.enabled });
      case "set_show_live": return change({ showLive: a.enabled });
      case "set_report_matches": return change({ reportMatches: a.enabled });
      case "set_recording_settings": return change({ recording: a.settings });
      case "set_mpo_off": return change({ mpo: { off: a.enabled, needsRestart: false } });
      case "set_hotkey": return change(a.id === 3 ? { hotkeyOverlayClose: a.combo } : { hotkeyOverlay: a.combo });
      case "set_game_path": return change({ gamePath: a.path });
      case "remove_build_mod": return change({ buildMod: { state: "notInstalled", file: null, addons: "enabled" } });
      case "install_build_mod": return change({ buildMod: { state: "installed", file: "pak01_dir.vpk", addons: "enabled" } });
      case "copy_text": return navigator.clipboard.writeText(String(a.text));
      case "open_overlay": return toggleOverlay();
      case "open_github": return void window.open("https://github.com/" + String(a.login), "_blank", "noopener");
      case "open_kofi": return void window.open("https://ko-fi.com/" + String(a.name), "_blank", "noopener");
      case "open_project_page": return void window.open({ website: "https://deadlockstats.app", discord: "https://discord.gg/Wf2VBpGdZR", github: "https://github.com/deadlock-stats" }[a.page as "website" | "discord" | "github"], "_blank", "noopener");
      case "github_user": throw { message: "Not part of the demo" };
      case "plugin:app|version": return __APP_VERSION__;
      case "plugin:window|is_maximized": return false;
      case "plugin:window|close": return overlay ? parent.document.getElementById("demo-overlay")?.remove() : null;
      case "plugin:window|set_size": {
        const size = (JSON.parse(JSON.stringify(a.value ?? {})) as { Logical?: { height: number } }).Logical;
        const frame = parent.document.getElementById("demo-overlay");
        if (overlay && size && frame) frame.style.height = `${size.height}px`;
        return null;
      }
      // Everything else in Settings answers with the settings.
      case "get_settings": case "enable_addons": case "finish_setup": return { ...settings };
      default: return null;
    }
  },
  { shouldMockEvents: true },
);

// In a frame, the browser's own version would scroll the website around it as well.
Element.prototype.scrollIntoView = function (options) {
  let box = this.parentElement;
  while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  if (!box) return;
  const [own, frame] = [this.getBoundingClientRect(), box.getBoundingClientRect()];
  const above = own.top - frame.top;
  const below = own.bottom - frame.bottom;
  const { block = "start", behavior = "auto" } = typeof options === "object" ? options : {};
  const top = block !== "nearest" || above < 0 ? above : Math.max(0, below);
  box.scrollBy({ top, behavior });
};

// The souls count up as the build loader would report them.
const souls = () => {
  void emit("live-souls", { clockS: clock(), souls: ownSouls() });
  void emit("live-board", board());
};
window.setInterval(souls, 5000);
for (const wait of [300, 1200, 2500]) window.setTimeout(souls, wait);

await import("../src/main");
await import("./demo.css");
