import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { call, type SettingsView } from "../lib/api";
import { PageTabs } from "../components/SubjectHead";
import { ErrorNote, Note, Panel } from "../components/ui";
import { AddonsWarning } from "../components/ModNotes";
import { FullscreenWarning } from "../components/FullscreenWarning";
import { LiveMatchesSwitch } from "../components/LiveMatches";
import { UninstallDialog } from "../components/UninstallDialog";
import { RecordingSettingsPanels } from "../components/RecordingSettings";
import { HotkeyRow, useRun, type PanelProps } from "../components/settingsParts";
import { errorText } from "../lib/format";
import { modPresent, settingsViewKey, useLaunchStatus, useSettingsQuery } from "../lib/live";
import { seesMatches } from "../lib/setup";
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
        <label className="check" data-tour="auto-load">
          <input
            type="checkbox"
            checked={view?.autoLoad ?? true}
            disabled={!view || !installed || busy}
            onChange={(e) => run("set_auto_load", { enabled: e.target.checked })}
          />
          <span>
            Load builds automatically
            <span className="muted small" style={{ display: "block" }}>
              Also on Live. Off: “Load in game” loads them.
            </span>
          </span>
        </label>
        <details className="why">
          <summary>What it does</summary>
          <p>
            It is one file{mod?.file ? <>, <code>{mod.file}</code>,</> : ""} in <code>game/citadel/addons</code>, kept up to date while
            Deadlock is closed.
          </p>
          <p>
            It reads what the game shows you: both teams, everyone's souls and K/D/A, and the final score. It keeps one Deadlock Stats build per hero. The game only takes builds from the
            clipboard, so yours is borrowed for about a second.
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
        {found && <span className="path">{view.effectiveGamePath}</span>}
        <div className="row">
          <button className={`btn${found ? "" : " primary"}`} type="button" disabled={busy || !view} onClick={pick}>
            {found ? "Change" : "Choose folder"}
          </button>
          {found && view.detectedGamePath && view.detectedGamePath !== view.effectiveGamePath && (
            <button className="btn" type="button" title={view.detectedGamePath} disabled={busy} onClick={detect}>
              Use the one Steam knows
            </button>
          )}
          {view && !found && (
            <button className="btn" type="button" disabled={busy} onClick={detect}>
              Search again
            </button>
          )}
        </div>
        {searched && !found && <Note tone="warn">Deadlock was not found. Choose the folder it is installed in.</Note>}
        {view && !found && (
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
        )}
      </div>
    </Panel>
  );
}

function LiveMatchesPanel({ view }: { view: SettingsView | null }) {
  const { status } = useLaunchStatus();
  const on = seesMatches(status, view?.consoleLogExists ?? false);
  return (
    <Panel title="Live matches" aside={status && <span className={`tag ${on ? "ok" : "missing"}`}>{on ? "on" : "off"}</span>}>
      <div className="stack">
        {status && !on && <LiveMatchesSwitch />}
        <details className="why">
          <summary>What it does</summary>
          <p>
            It adds the launch option <code>-condebug</code> to Deadlock in Steam, and Deadlock then writes the log this app reads. By hand: Steam › Library › right-click Deadlock ›
            Properties › Launch Options, then restart Deadlock.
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
  tour,
  ...props
}: PanelProps & { label: string; hint: React.ReactNode; checked: boolean | undefined; command: string; tour?: string }) {
  const { busy, run } = useRun(props);
  return (
    <label className="check" data-tour={tour}>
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
              : null;
  return (
    <Panel title="Updates" aside={version && <span className="num">v{version}</span>}>
      {line && (
        <p className={`small${update.error ? " bad" : ""}`} role="status" style={{ margin: "0 0 10px" }}>
          {line}
        </p>
      )}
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
          tour="overlay"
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

type SettingsProps = { section: SettingsSection; onSection: (section: SettingsSection) => void; onTour: () => void };

export function SettingsPage({ section, onSection, onTour }: SettingsProps) {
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
            <button className="btn ghost tiny" type="button" onClick={onTour}>
              Take the tour
            </button>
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
              <LiveMatchesPanel view={view} />
            </div>
            <BuildLoaderPanel {...props} />
          </>
        )}
        {section === "recording" && <RecordingSettingsPanels {...props} />}
      </div>
    </>
  );
}
