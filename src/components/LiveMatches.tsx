import { useState } from "react";
import { call, type LaunchStatus } from "../lib/api";
import { errorText } from "../lib/format";
import { useLaunchStatus } from "../lib/live";
import { canAddLive, closes, CLOSES } from "../lib/setup";
import { ErrorNote, Note } from "./ui";

/** Turns live matches on: adds `-condebug` in Steam, which only keeps it while closed, so it asks first. */
export function LiveMatchesSwitch() {
  const { status, error, refresh, store } = useLaunchStatus();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const attempt = async (what: () => Promise<void>) => {
    setBusy(true);
    setFailed(null);
    try {
      await what();
    } catch (e) {
      setFailed(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const add = async (closeGame: boolean) => {
    setAsking(false);
    store(await call<LaunchStatus>("add_condebug", { closeGame }));
  };
  const start = () =>
    attempt(async () => {
      const now = await refresh();
      if (closes(now, true) !== CLOSES.nothing) setAsking(true);
      else if (canAddLive(now)) await add(false);
    });

  const problem = failed ?? (error ? errorText(error) : null);
  if (status?.condebug) return null;
  return (
    <div className="stack">
      {problem && <ErrorNote error={problem} />}
      {asking && status ? (
        <Note tone="warn">
          <p style={{ margin: "0 0 8px" }}>
            {status.gameRunning ? "Deadlock and Steam have to close for this. A running match is left." : "Steam has to restart for this."}
          </p>
          <div className="row">
            <button className="btn primary" type="button" disabled={busy} onClick={() => attempt(() => add(status.gameRunning))}>
              {status.gameRunning ? "Close Deadlock and Steam" : "Restart Steam"}
            </button>
            <button className="btn" type="button" onClick={() => setAsking(false)}>
              Cancel
            </button>
          </div>
        </Note>
      ) : status && status.options == null ? (
        <p className="flat">Start Deadlock once from Steam, then come back here.</p>
      ) : (
        <div>
          <button className="btn primary" type="button" disabled={busy || !status} onClick={start}>
            {busy ? "Waiting for Steam to close…" : "Turn on live matches"}
          </button>
        </div>
      )}
    </div>
  );
}

/** On Live while the app cannot see a match. */
export function LiveMatchesOff() {
  const { status } = useLaunchStatus();
  return (
    <>
      <h1>{status?.condebug ? "Start Deadlock" : "Live matches are off"}</h1>
      <p>{status?.condebug ? "Your next match shows up here." : "Ranks and a build against the enemy team, during your match."}</p>
      <LiveMatchesSwitch />
    </>
  );
}
