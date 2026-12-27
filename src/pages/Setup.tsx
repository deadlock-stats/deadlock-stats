import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { RankBadge, ErrorNote, Icon, LogoMark } from "../components/ui";
import { apiGet, call, playerRankSchema, type LaunchStatus, type SettingsView } from "../lib/api";
import { useRanks } from "../lib/assets";
import { errorText } from "../lib/format";
import { modPresent, useLaunchStatus, useMatchHistory, useOwnAccountId, useSteamProfiles } from "../lib/live";
import { WINDOWS } from "../lib/platform";
import { GameFolderPanel, useSettingsPanel } from "./Settings";

/** One line of the setup: a box to tick, or a green check once it is done. */
function Choice({
  done,
  checked,
  disabled,
  onChange,
  title,
  hint,
  aside,
}: {
  done: boolean;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  title: string;
  hint: ReactNode;
  aside?: string;
}) {
  return (
    <label className={`setup-choice${done ? " done" : ""}`}>
      {done ? <Icon name="check" size={18} /> : <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />}
      <span>
        <strong>{title}</strong>
        <span className="muted small">{hint}</span>
      </span>
      <span className="muted small">{done ? "Done" : aside}</span>
    </label>
  );
}

/** Who the app is set up for: the Steam account's name, rank and matches, as soon as they are known. */
function Greeting() {
  const accountId = useOwnAccountId();
  const ranks = useRanks();
  const profile = useSteamProfiles(accountId == null ? [] : [accountId]).data?.[0];
  const rank = useQuery({
    queryKey: ["rank", accountId],
    enabled: accountId != null,
    queryFn: () => apiGet(`/v1/players/${accountId}/rank`, playerRankSchema),
  });
  const matches = useMatchHistory(accountId).data?.length;
  const name = profile?.personaname;
  return (
    <header className="setup-head">
      {profile?.avatarmedium ? <img className="setup-avatar" src={profile.avatarmedium} alt="" /> : <LogoMark size={48} />}
      <div>
        <h1>{name ? `Hi, ${name}` : "Welcome"}</h1>
        <p>
          {rank.data?.badge ? <RankBadge ranks={ranks.data} badge={rank.data.badge} size={20} label /> : null}
          {matches ? <span className="num">{matches.toLocaleString("en-US")} matches</span> : null}
        </p>
      </div>
    </header>
  );
}

/** Shown on the first start: everything the app needs on one page, done with one click. */
export function SetupPage({ onDone }: { onDone: () => void }) {
  const { view, setView, error, setError } = useSettingsPanel();
  const { status, refresh, store } = useLaunchStatus();
  const [live, setLive] = useState(true);
  const [mod, setMod] = useState(false);
  const [reports, setReports] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  const noFolder = view != null && view.effectiveGamePath == null;
  // Steam knows no launch options before Deadlock's first start; Live asks again then.
  const canLive = status?.options != null;
  const liveDone = status?.condebug === true;
  const modDone = modPresent(view);
  const addLive = live && canLive && !liveDone;
  const addMod = mod && !modDone && !noFolder;
  const reportMatches = reports ?? view?.reportMatches ?? true;

  const setUp = async () => {
    setBusy(true);
    setError(null);
    try {
      if (addLive) {
        // Closing Deadlock or Steam only happens after the button said so.
        const now = await refresh();
        if (now.gameRunning !== status.gameRunning || now.steamRunning !== status.steamRunning) return;
        store(await call<LaunchStatus>("add_condebug", { closeGame: now.gameRunning }));
      }
      if (addMod) setView(await call<SettingsView>("install_build_mod"));
      if (view && reportMatches !== view.reportMatches) setView(await call<SettingsView>("set_report_matches", { enabled: reportMatches }));
      // On by default, but only the first time: who runs the setup again keeps their choice. A
      // failure does not hold up the setup; Settings then shows the switch as off.
      if (view?.setupDone === false) {
        await call("set_autostart", { enabled: true }).catch(() => {});
        if (WINDOWS) await call("set_background", { enabled: true }).catch(() => {});
      }
      setView(await call<SettingsView>("finish_setup"));
      onDone();
    } catch (e) {
      setError(errorText(e));
      void refresh().catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  const action = !addLive ? (addMod ? "Set up" : "Start") : status.gameRunning ? "Close Deadlock and set up" : status.steamRunning ? "Set up and restart Steam" : "Set up";

  return (
    <div className="setup">
      <div className="setup-col">
        <Greeting />
        {error && <ErrorNote error={error} />}
        {noFolder && <GameFolderPanel view={view} onView={setView} onError={setError} />}
        <div className="setup-choices">
          <Choice
            done={liveDone}
            checked={live && (canLive || !status)}
            disabled={busy || !canLive}
            onChange={setLive}
            title="Live matches"
            hint={status && !canLive ? "Start Deadlock once from Steam first." : <>Adds <code>-condebug</code> to Deadlock in Steam.</>}
            aside={!canLive ? undefined : status.gameRunning ? "Closes Deadlock and restarts Steam" : status.steamRunning ? "Restarts Steam" : undefined}
          />
          <Choice
            done={modDone}
            checked={mod && !noFolder}
            disabled={busy || noFolder || !view}
            onChange={setMod}
            title="In-game mod"
            hint="Builds in the shop, live values, the result right after the match."
            aside="Optional"
          />
          <Choice
            done={false}
            checked={reportMatches}
            disabled={busy || !view}
            onChange={setReports}
            title="Match reports"
            hint="Sends match IDs to deadlock-api.com, so matches show up sooner."
            aside="Optional"
          />
        </div>
        <footer className="setup-foot">
          <button className="btn primary lg" type="button" disabled={busy || !view || !status} onClick={setUp}>
            {busy ? (addLive ? "Waiting for Steam to close…" : "Setting up…") : action}
          </button>
        </footer>
      </div>
    </div>
  );
}
