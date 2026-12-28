import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { useEffect, useSyncExternalStore } from "react";
import { call } from "./api";
import { errorText } from "./format";

// Updates come from the latest GitHub release (latest.json, signed with the project's key).
// Installing is the user's click, or happens at the start when Settings says so.

export type UpdateState = {
  phase: "idle" | "checking" | "none" | "available" | "downloading" | "error";
  version?: string;
  /** 0..1 while downloading, when the size is known. */
  progress?: number;
  /** Why the check failed, or with "available" why installing did: the update stays on offer. */
  error?: string;
};

let state: UpdateState = { phase: "idle" };
let pending: Update | null = null;
const listeners = new Set<() => void>();

function set(next: UpdateState) {
  state = next;
  listeners.forEach((l) => l());
}

const busy = () => state.phase === "checking" || state.phase === "downloading";

export async function checkForUpdate(): Promise<void> {
  if (busy()) return;
  // An update already on offer stays there while the background check runs, and when it fails.
  const offered = state.phase === "available";
  if (!offered) set({ ...state, phase: "checking", error: undefined });
  try {
    const found = await check();
    // The one on offer can be installing by now.
    if (offered && busy()) return;
    pending = found;
    set(found ? { phase: "available", version: found.version } : { phase: "none" });
  } catch (e) {
    if (offered) return;
    set({ phase: "error", error: checkError(errorText(e)) });
  }
}

/** The plugin says "valid release JSON" when GitHub has no published release with update files. */
function checkError(text: string): string {
  return /valid release JSON/i.test(text) ? "GitHub has no published release with update files yet." : text;
}

/** Downloads and installs the update, then restarts Deadlock Stats into it. */
export async function installUpdate(): Promise<void> {
  if (!pending || state.phase !== "available") return;
  const version = pending.version;
  let total = 0;
  let done = 0;
  set({ phase: "downloading", version });
  try {
    await call<null>("hold_page", { on: true });
    await pending.downloadAndInstall((event) => {
      if (event.event === "Started") total = event.data.contentLength ?? 0;
      else if (event.event === "Progress") {
        done += event.data.chunkLength;
        if (total) set({ ...state, progress: done / total });
      }
    });
    await relaunch();
  } catch (e) {
    set({ phase: "available", version, error: errorText(e) });
    call<null>("hold_page", { on: false }).catch(() => {});
  }
}

export function useUpdateState(): UpdateState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

const RETRY_MS = 60_000;
const EVERY_MS = 6 * 3600_000;
let startChecked = false;

/** Right after signing in to Windows the network can be missing, so a failed check gets a second try. */
async function checkAtStart() {
  await checkForUpdate();
  if (state.phase === "error") {
    await new Promise((resolve) => window.setTimeout(resolve, RETRY_MS));
    await checkForUpdate();
  }
  // The backend knows the setting, whether Deadlock runs and which version was tried before.
  if (state.phase !== "available" || !state.version) return;
  if (await call<boolean>("begin_auto_update", { version: state.version })) await installUpdate();
}

/** Looks for a new version at the start and every six hours. Main window only. */
export function useUpdateChecks() {
  useEffect(() => {
    if (import.meta.env.DEV) return;
    // The window comes back after "Run setup again"; that is not a start.
    if (!startChecked) {
      startChecked = true;
      // An update that did not begin stays on offer in the sidebar.
      checkAtStart().catch(() => {});
    }
    const every = window.setInterval(() => void checkForUpdate(), EVERY_MS);
    return () => window.clearInterval(every);
  }, []);
}
