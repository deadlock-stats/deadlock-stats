import { useQueryClient } from "@tanstack/react-query";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import { useLayoutEffect, useRef, useState } from "react";
import { LiveSoulsView, TeamSouls } from "../components/LiveSouls";
import { BuildIconAction } from "../components/LoadBuild";
import { CompactBuild } from "../components/RecommendedBuild";
import { HeroIcon, Icon, LogoMark } from "../components/ui";
import { useCurrentHero } from "../lib/assets";
import { defaultFilters } from "../lib/filters";
import { useMatchTeams } from "../lib/enemies";
import { expectedPlayers, isMatchPhase, settingsViewKey, useGameState, useLiveRoster, useSettingsView, useTauriEvent } from "../lib/live";
import { WINDOWS } from "../lib/platform";
import { rosterPending, rosterTeams } from "../lib/roster";
import { RosterStatus, RosterView } from "./RosterView";

/** Wide enough for both teams side by side, so the overlay stays low (same number in `overlay.rs`). */
const WIDTH = 440;

/**
 * Borderless always-on-top window over the game (borderless windowed mode only). It never
 * takes focus, so clicking it does not throttle the game. The hotkey folds it down to its title
 * bar. The window grows and shrinks with its content, so nothing ever needs scrolling.
 */
export function OverlayPage() {
  const game = useGameState();
  const live = useLiveRoster();
  const root = useRef<HTMLDivElement>(null);
  const myHero = useCurrentHero(game);
  const inMatch = isMatchPhase(game);
  const { enemies } = useMatchTeams(game);
  const expected = expectedPlayers(game);
  const [folded, setFolded] = useState(false);
  const settings = useSettingsView();
  const foldKey = WINDOWS ? (settings?.hotkeyOverlay ?? "") : "";
  const closeKey = WINDOWS ? (settings?.hotkeyOverlayClose ?? "") : "";

  const queries = useQueryClient();
  useTauriEvent<null>("settings-changed", () => void queries.invalidateQueries({ queryKey: settingsViewKey }));
  useTauriEvent<null>("overlay-fold", () => setFolded((f) => !f));

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const win = getCurrentWindow();
    let last = 0;
    const fit = () => {
      const height = Math.ceil(el.getBoundingClientRect().height);
      if (Math.abs(height - last) < 2) return;
      last = height;
      win.setSize(new LogicalSize(WIDTH, Math.min(height, 1000))).catch(() => {});
    };
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    fit();
    return () => observer.disconnect();
  }, []);

  return (
    <div className="overlay" ref={root}>
      <header className="overlay-bar" data-tauri-drag-region>
        <span className="inline" data-tauri-drag-region>
          {myHero ? <HeroIcon hero={myHero} size={18} /> : <LogoMark size={16} />}
          <span className="overlay-title" data-tauri-drag-region>{myHero ? myHero.name : "Deadlock Stats"}</span>
        </span>
        <LiveSoulsView game={game} live={live} />
        <span className="row nowrap" style={{ gap: 2 }}>
          {foldKey && <kbd data-tauri-drag-region>{foldKey}</kbd>}
          {inMatch && myHero && <BuildIconAction heroId={myHero.id} enemyIds={enemies} filters={defaultFilters} />}
          <button
            type="button"
            className="icon-btn"
            title={`${folded ? "Unfold" : "Fold"} the overlay${foldKey ? ` (${foldKey})` : ""}`}
            aria-pressed={folded}
            onClick={() => setFolded((f) => !f)}
          >
            <Icon name={folded ? "maximize" : "minimize"} size={14} />
          </button>
          <button type="button" className="icon-btn" title={`Close overlay${closeKey ? ` (${closeKey})` : ""}`} onClick={() => getCurrentWindow().close()}>
            <Icon name="close" size={14} />
          </button>
        </span>
      </header>
      {!folded && <div className="overlay-body">
        {inMatch ? (
          <>
            {/* Once the first players are there, the open seats say what is missing. */}
            {!(live?.roster?.players.length && rosterPending(live)) && <RosterStatus live={live} expected={expected} />}
            <TeamSouls ownTeam={rosterTeams(live, game.localAccountId).myTeam ?? 0} />
            <RosterView game={game} live={live} compact />
            {myHero && <CompactBuild heroId={myHero.id} enemyIds={enemies} filters={defaultFilters} />}
          </>
        ) : (
          <p className="muted small" style={{ margin: 0 }}>No match running.</p>
        )}
      </div>}
    </div>
  );
}
