import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { call, type SettingsView } from "../lib/api";
import { errorText } from "../lib/format";
import { settingsViewKey, useSettingsView } from "../lib/live";
import { Note } from "./ui";

/** What is wrong with the in-game mod, and the one click that puts it right. */
function ModNote({ command, button, details, children }: { command: string; button: string; details: ReactNode; children: ReactNode }) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fix = async () => {
    setBusy(true);
    setError(null);
    try {
      client.setQueryData(settingsViewKey, await call<SettingsView>(command));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Note tone="warn">
      <div className="stack tight">
        <span>{children}</span>
        <div className="row">
          <button className="btn primary" type="button" disabled={busy} onClick={fix}>
            {button}
          </button>
          <span className="small muted">From the next game start.</span>
        </div>
        {error && <span className="small bad">{error}</span>}
        <details className="why">
          <summary>What it changes</summary>
          <p>{details}</p>
        </details>
      </div>
    </Note>
  );
}

/** Live values, both teams, the result and builds in the shop all come through the mod. */
export function MissingMod() {
  const view = useSettingsView();
  if (view?.buildMod.state !== "notInstalled") return null;
  return (
    <ModNote
      command="install_build_mod"
      button="Install mod"
      details={
        <>
          Adds one file to <code>game/citadel/addons</code>. Remove it any time in Settings.
        </>
      }
    >
      <strong>The in-game mod is missing.</strong> It brings both teams, live values, the result and builds in the shop.
    </ModNote>
  );
}

/**
 * Shown when a game update took the addons line out of gameinfo.gi: Deadlock then ignores every
 * mod, the build loader included, without any error. One click puts the line back.
 */
export function AddonsWarning() {
  const view = useSettingsView();
  if (view?.buildMod.addons !== "missing") return null;
  return (
    <ModNote
      command="enable_addons"
      button="Turn mods back on"
      details={
        <>
          One line in <code>game/citadel/gameinfo.gi</code>, <code>Game citadel/addons</code>, the same one mod managers add. A copy of the
          old file is kept.
        </>
      }
    >
      <strong>Deadlock ignores mods right now.</strong> A game update switched them off.
    </ModNote>
  );
}
