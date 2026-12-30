import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { call, type LaunchStatus, type SettingsView } from "../lib/api";
import { PageTabs } from "../components/SubjectHead";
import { ErrorNote, Note, Panel } from "../components/ui";
import { AddonsWarning } from "../components/ModNotes";
import { FullscreenWarning } from "../components/FullscreenWarning";
import { UninstallDialog } from "../components/UninstallDialog";
import { RecordingSettingsPanels } from "../components/RecordingSettings";
import { HotkeyRow, useRun, type PanelProps } from "../components/settingsParts";
import { errorText } from "../lib/format";
import { modPresent, settingsViewKey, useSettingsQuery } from "../lib/live";
import { FAST_DETAILS_HINT, WINDOWS } from "../lib/platform";
import { checkForUpdate, installUpdate, useUpdateState } from "../lib/updater";
import { getVersion } from "@tauri-apps/api/app";

const modTag: Record<SettingsView["buildMod"]["state"], { text: string; cls: string }> = {
  noGame: { text: "game not found", cls: "missing" },
  notInstalled: { text: "not installed", cls: "" },
  installed: { text: "installed", cls: "ok" },
  outdated: { text: "updates after the game", cls: "" },
};

function BuildLoaderPanel(props: PanelProps) {
  const { view } = props;
  const { busy, run } = useRun(props);
  const mod = view?.buildMod;
  const installed = modPresent(view);
  const tag = mod ? modTag[mod.state] : null;
  return (
    <Panel title="In-game mod" aside={tag && <span className={`tag ${tag.cls}`}>{tag.text}</span>}>
      <div className="stack">
        <p className="card-intro flat">Puts the build into the shop, reads live values and shows the result right after the match.</p>
        <AddonsWarning />
        <div className="row">
          {mod?.state !== "installed" && (
            <button className="btn primary" type="button" disabled={busy || !mod || mod.state === "noGame"} onClick={() => run("install_build_mod")}>
              {mod?.state === "outdated" ? "Update mod" : "Install mod"}
            </button>
          )}
          {installed && (
            <button className="btn" type="button" disabled={busy} onClick={() => run("remove_build_mod")}>
              Remove mod
            </button>
          )}
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={view?.autoLoad ?? true}
            disabled={!view || !installed || busy}
            onChange={(e) => run("set_auto_load", { enabled: e.target.checked })}
          />
          <span>
            Load builds automatically
            <span className="muted small" style={{ display: "block" }}>
              Off: a button in the shop loads them. Changes need a game restart.
            </span>
          </span>
        </label>
        <details className="why">
          <summary>What it does</summary>
          <p>
            It is one file{mod?.file ? <>, <code>{mod.file}</code>,</> : ""} in <code>game/citadel/addons</code>, kept up to date while
            Deadlock is closed. Close Deadlock before you remove it.
          </p>
          <p>
            It reads what the game shows you: both teams, everyone's souls and K/D/A, and the final score. It keeps one Deadlock Stats build per hero. The game only takes builds from the
            clipboard, so your clipboard is borrowed for about a second.
          </p>
        </details>
      </div>
    </Panel>
  );
}

export function GameFolderPanel(props: PanelProps) {
  const { view } = props;
  const { busy, run } = useRun(props);
  const [path, setPath] = useState(view?.gamePath ?? "");
  useEffect(() => setPath(view?.gamePath ?? ""), [view?.gamePath]);
  const [searched, setSearched] = useState(false);
  const found = view?.effectiveGamePath != null;

  const pick = async () => {
    props.onError(null);
    setSearched(false);
    try {
      const folder = await call<string | null>("pick_folder");
      if (folder) await run("set_game_path", { path: folder });
    } catch (e) {
      props.onError(errorText(e));
    }
  };
  const detect = async () => {
    setSearched(false);
    setSearched(await run("set_game_path", { path: null }));
  };

  return (
    <Panel
      title="Game folder"
      aside={view && <span className={`tag ${found ? "ok" : "missing"}`}>{found ? "found" : "not found"}</span>}
    >
      <div className="stack">
        <div className="row">
          <button className={`btn${found ? "" : " primary"}`} type="button" disabled={busy || !view} onClick={pick}>
            Choose folder
          </button>
          <button className="btn" type="button" disabled={busy || !view} onClick={detect}>
            Detect automatically
          </button>
        </div>
        {searched && !found && <Note tone="warn">Deadlock was not found. Choose the folder it is installed in.</Note>}
        {found && (
          <dl className="kv">
            {view.detectedGamePath !== view.effectiveGamePath && (
              <>
                <dt>Detected</dt>
                <dd>{view.detectedGamePath ?? "not found"}</dd>
              </>
            )}
            <dt>In use</dt>
            <dd>{view.effectiveGamePath}</dd>
            <dt>console.log</dt>
            <dd>
              {view.consoleLogPath ?? "–"}{" "}
              {view.consoleLogPath && (
                <span className={`tag ${view.consoleLogExists ? "ok" : "missing"}`}>{view.consoleLogExists ? "found" : "missing"}</span>
              )}
            </dd>
          </dl>
        )}
        <details className="why">
          <summary>Enter the path</summary>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              setSearched(false);
              run("set_game_path", { path });
            }}
          >
            <input
              className="input wide"
              value={path}
              onChange={(e) => setPath(e.target.value)}
              placeholder={view?.detectedGamePath ?? (WINDOWS ? "…\\steamapps\\common\\Deadlock" : "…/steamapps/common/Deadlock")}
              aria-label="Game folder"
            />
            <button className="btn" type="submit" disabled={busy || !path.trim()}>
              Save
            </button>
          </form>
        </details>
      </div>
    </Panel>
  );
}

function CondebugPanel({ view }: { view: SettingsView | null }) {
  const [status, setStatus] = useState<LaunchStatus | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = () => call<LaunchStatus>("get_launch_options").then(setStatus, (e) => setError(errorText(e)));
  useEffect(() => {
    load();
  }, []);

  const add = async () => {
    setAsking(false);
    setBusy(true);
    setError(null);
    try {
      setStatus(await call<LaunchStatus>("add_condebug", { closeGame: true }));
    } catch (e) {
      setError(errorText(e));
      load();
    } finally {
      setBusy(false);
    }
  };
  // Closing Steam (and Deadlock) needs a yes first; with both closed there is nothing to ask.
  const start = async () => {
    const fresh = await call<LaunchStatus>("get_launch_options").catch(() => status);
    if (fresh) setStatus(fresh);
    if (fresh?.steamRunning || fresh?.gameRunning) setAsking(true);
    else add();
  };

  const set = status?.condebug ?? false;
  const tag = set ? (
    <span className="tag ok">set in Steam</span>
  ) : view?.consoleLogExists ? (
    <span className="tag">console.log found</span>
  ) : status ? (
    <span className="tag missing">not set</span>
  ) : null;

  return (
    <Panel title="Launch option -condebug" aside={tag}>
      <div className="stack">
        <p className="card-intro flat">Without it Live stays empty.</p>
        {status?.options != null && (
          <p className="muted small" style={{ margin: 0 }}>
            Launch options in Steam: {status.options.trim() ? <code>{status.options}</code> : "none"}
          </p>
        )}
        {error && <ErrorNote error={error} />}
        {!set && asking && status && (
          <Note tone="warn">
            <p style={{ margin: "0 0 8px" }}>
              Steam only keeps the change when it is closed, so Deadlock Stats closes{" "}
              {status.gameRunning ? (
                <>
                  <strong>Deadlock</strong> (a running match is left) and{" "}
                </>
              ) : null}
              <strong>Steam</strong>, adds <code>-condebug</code> and starts Steam again.
            </p>
            <div className="row">
              <button className="btn primary" type="button" onClick={add}>
                {status.gameRunning ? "Close Deadlock and Steam" : "Close Steam"}
              </button>
              <button className="btn" type="button" onClick={() => setAsking(false)}>
                Cancel
              </button>
            </div>
          </Note>
        )}
        {!set && !asking && (
          <div className="row">
            <button className="btn primary" type="button" disabled={busy || !status || status.options == null} onClick={start}>
              {busy ? "Waiting for Steam to close…" : "Add -condebug in Steam"}
            </button>
            <button className="btn ghost" type="button" disabled={busy} onClick={load}>
              Check again
            </button>
          </div>
        )}
        {status && status.options == null && !set && (
          <p className="muted small" style={{ margin: 0 }}>
            No Steam settings for Deadlock found. Start it once from Steam.
          </p>
        )}
        <details className="why">
          <summary>By hand</summary>
          <p>
            Steam › Library › right-click Deadlock › Properties › Launch Options, add <code>-condebug</code>, then restart
            Deadlock. The button does the same and keeps a copy of the file it changes.
          </p>
        </details>
      </div>
    </Panel>
  );
}

/** A checkbox that calls `command` with `{ enabled }`. */
function Toggle({
  label,
  hint,
  checked,
  command,
  ...props
}: PanelProps & { label: string; hint: React.ReactNode; checked: boolean | undefined; command: string }) {
  const { busy, run } = useRun(props);
  return (
    <label className="check">
      <input
        type="checkbox"
        checked={checked ?? false}
        disabled={!props.view || busy}
        onChange={(e) => run(command, { enabled: e.target.checked })}
      />
      <span>
        {label}
        <span className="muted small" style={{ display: "block" }}>
          {hint}
        </span>
      </span>
    </label>
  );
}

function AutoUpdateToggle(props: PanelProps) {
  return (
    <Toggle
      {...props}
      label="Update automatically"
      hint={`Installs when the window opens, then restarts the app. Never while Deadlock runs.${WINDOWS ? "" : " May ask for your password."}`}
      checked={props.view?.autoUpdate}
      command="set_auto_update"
    />
  );
}

/** The installed version, the newest release and whether it installs by itself. */
function UpdatePanel(props: PanelProps) {
  const update = useUpdateState();
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    getVersion().then(setVersion, () => {});
  }, []);
  const busy = update.phase === "checking" || update.phase === "downloading";
  const line =
    update.phase === "checking"
      ? "Checking …"
      : update.phase === "none"
        ? "Up to date."
        : update.phase === "available"
          ? update.error
            ? `Could not install version ${update.version}: ${update.error}`
            : `Version ${update.version} is out.`
          : update.phase === "downloading"
            ? `Downloading version ${update.version}${update.progress != null ? ` (${Math.round(update.progress * 100)}%)` : ""} …`
            : update.phase === "error"
              ? `Could not check for updates: ${update.error}`
              : "Checked when the window opens and every six hours.";
  return (
    <Panel title="Updates" aside={version && <span className="num">v{version}</span>}>
      <p className={`small${update.error ? " bad" : ""}`} role="status" style={{ margin: "0 0 10px" }}>
        {line}
      </p>
      <div className="row" style={{ gap: 8 }}>
        {update.phase === "available" ? (
          <button className="btn primary" type="button" onClick={() => void installUpdate()}>
            Install and restart
          </button>
        ) : (
          <button className="btn" type="button" disabled={busy} onClick={() => void checkForUpdate()}>
            Check now
          </button>
        )}
      </div>
      <div style={{ marginTop: 12 }}>
        <AutoUpdateToggle {...props} />
      </div>
    </Panel>
  );
}

function AutostartToggle(props: PanelProps) {
  return (
    <Toggle
      {...props}
      label="Start minimized when you sign in"
      hint="Ready before Deadlock is."
      checked={props.view?.autostart}
      command="set_autostart"
    />
  );
}

/** When the window is there: at sign-in, after closing it, at a match. */
function WindowToggles(props: PanelProps) {
  return (
    <>
      <AutostartToggle {...props} />
      {WINDOWS && (
        <Toggle
          {...props}
          label="Keep running when closed"
          hint="Next to the clock. Right-click the icon to quit."
          checked={props.view?.background}
          command="set_background"
        />
      )}
      <Toggle
        {...props}
        label="Show Live when a match starts"
        hint={WINDOWS ? "On your second screen. With one screen it stays behind Deadlock." : "Opens the page. The window stays where it is."}
        checked={props.view?.showLive ?? true}
        command="set_show_live"
      />
    </>
  );
}

export function OverlayPanel(props: PanelProps) {
  const mpo = props.view?.mpo;
  return (
    <Panel title="Overlay">
      <div className="stack">
        {props.view?.gameFullscreen && <FullscreenWarning />}
        <Toggle
          {...props}
          label="Open the overlay when a match starts"
          hint="Not in full screen. Use borderless window."
          checked={props.view?.autoOverlay ?? true}
          command="set_auto_overlay"
        />
        {mpo && (
          <Toggle
            {...props}
            label="Fix stutter while the overlay is open"
            hint={mpo.needsRestart ? <span className="strong">Restart your PC to apply.</span> : "Turns off MPO in Windows, for all programs. Needs a PC restart."}
            checked={mpo.off}
            command="set_mpo_off"
          />
        )}
      </div>
    </Panel>
  );
}

export function OverlayHotkeysPanel(props: PanelProps) {
  const { view } = props;
  const { busy, run } = useRun(props);
  const errorOf = (id: number) => view?.hotkeys.find((h) => h.id === id)?.error;
  const set = (id: number) => (combo: string) => run("set_hotkey", { id, combo });
  return (
    <Panel title="Hotkeys">
      <div className="stack">
        <HotkeyRow
          label="Fold the overlay"
          hint="Deadlock does not get these keys."
          combo={view?.hotkeyOverlay ?? ""}
          error={errorOf(1)}
          busy={busy}
          disabled={!view}
          onSet={set(1)}
        />
        <HotkeyRow
          label="Close the overlay"
          hint="Again to open it."
          combo={view?.hotkeyOverlayClose ?? ""}
          error={errorOf(3)}
          busy={busy}
          disabled={!view}
          onSet={set(3)}
        />
      </div>
    </Panel>
  );
}

function ReportPanel(props: PanelProps) {
  return (
    <Panel title="Matches">
      <Toggle
        {...props}
        label="Fast match details"
        hint={FAST_DETAILS_HINT}
        checked={props.view?.reportMatches ?? true}
        command="set_report_matches"
      />
    </Panel>
  );
}

/** The settings view for the panels: the shared query, and an error line for the last command. */
export function useSettingsPanel() {
  const client = useQueryClient();
  const settings = useSettingsQuery();
  const [error, setError] = useState<string | null>(null);
  const setView = useCallback((v: SettingsView) => client.setQueryData(settingsViewKey, v), [client]);
  return { view: settings.data ?? null, setView, error: error ?? (settings.error ? errorText(settings.error) : null), setError };
}

const TABS = [
  { id: "general", label: "General" },
  { id: "game", label: "Game" },
  { id: "recording", label: "Recording" },
] as const;
export type SettingsSection = (typeof TABS)[number]["id"];

export function SettingsPage({ section, onSection }: { section: SettingsSection; onSection: (section: SettingsSection) => void }) {
  const { view, setView, error, setError } = useSettingsPanel();
  const props = { view, onView: setView, onError: setError };
  const [uninstalling, setUninstalling] = useState(false);

  return (
    <>
      <PageTabs
        tabs={TABS}
        value={section}
        onChange={onSection}
        label="Settings"
        aside={
          <div className="row nowrap">
            <button className="btn ghost tiny" type="button" onClick={() => window.dispatchEvent(new Event("deadlock-stats:setup"))}>
              Run setup again
            </button>
            {view?.canUninstall && (
              <button className="btn danger tiny" type="button" onClick={() => setUninstalling(true)}>
                Uninstall
              </button>
            )}
          </div>
        }
      />
      {uninstalling && view && <UninstallDialog view={view} onClose={() => setUninstalling(false)} />}
      {error && <ErrorNote error={error} />}
      <div className="settings">
        {section === "general" && (
          <>
            <div className="settings-group">
              <Panel title="Window">
                <div className="stack">
                  <WindowToggles {...props} />
                </div>
              </Panel>
              <OverlayPanel {...props} />
              <ReportPanel {...props} />
            </div>
            <div className="settings-group">
              <OverlayHotkeysPanel {...props} />
              <UpdatePanel {...props} />
            </div>
          </>
        )}
        {section === "game" && (
          <>
            <div className="settings-group">
              <GameFolderPanel {...props} />
              <CondebugPanel view={view} />
            </div>
            <BuildLoaderPanel {...props} />
          </>
        )}
        {section === "recording" && <RecordingSettingsPanels {...props} />}
      </div>
    </>
  );
}
