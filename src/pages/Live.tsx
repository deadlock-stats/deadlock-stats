import { useState, type ReactNode } from "react";
import { AddonsWarning, MissingMod } from "../components/ModNotes";
import { BuildCard } from "../components/BuildPanel";
import { FullscreenWarning } from "../components/FullscreenWarning";
import { LiveSoulsView, TeamSouls } from "../components/LiveSouls";
import { LiveMatchesOff } from "../components/LiveMatches";
import { BuildActions } from "../components/LoadBuild";
import { HeroPortrait, Icon, PageHeader, Skeleton } from "../components/ui";
import { call, type GameState, type SettingsView } from "../lib/api";
import { useCurrentHero, useHeroById } from "../lib/assets";
import { defaultFilters } from "../lib/filters";
import { useMatchTeams } from "../lib/enemies";
import { expectedPlayers, isMatchPhase, modPresent, phaseText, useLaunchStatus, useLiveRoster, useSettingsView } from "../lib/live";
import { rosterTeams } from "../lib/roster";
import { seesMatches } from "../lib/setup";
import { EnemyLedger, RosterStatus, RosterView } from "./RosterView";

const modeText: Record<string, string> = {
  Unknown: "unknown",
  Unranked: "Standard 6v6",
  Ranked: "Ranked 6v6",
  StreetBrawl: "Street Brawl 4v4",
  BotMatch: "vs bots",
  Sandbox: "Sandbox",
  PrivateLobby: "Private lobby",
  HeroLabs: "Hero Labs",
  Tutorial: "Tutorial",
  Calibration: "Placement",
};

export type BuildPreset = { heroId: number; enemyIds: number[]; allyIds: number[] };

type Props = {
  game: GameState | null;
  onOpenProfile: (accountId: number) => void;
  onOpenBuilds: (preset: BuildPreset) => void;
  onSettings: () => void;
};

export function LivePage({ game, onOpenProfile, onOpenBuilds, onSettings }: Props) {
  const live = useLiveRoster();
  const heroById = useHeroById();
  const hero = useCurrentHero(game);
  const inMatch = isMatchPhase(game);
  const { allies, enemies } = useMatchTeams(game);
  const expected = expectedPlayers(game);
  const settings = useSettingsView();
  const modInstalled = modPresent(settings);

  const [view, setView] = useState<"match" | "players">("match");
  const players = inMatch && view === "players";

  const overlayButton = (
    <button className="btn" type="button" onClick={() => call("open_overlay").catch(() => {})}>
      <Icon name="overlay" size={16} />
      Open overlay
    </button>
  );

  return (
    <>
      {game == null ? (
        <div className="card live-hero">
          <Skeleton rows={2} height={22} />
        </div>
      ) : hero ? (
        <div className="card live-hero">
          {hero.images.icon_hero_card_webp && (
            <img className="live-hero-art" src={hero.images.icon_hero_card_webp} alt="" aria-hidden="true" decoding="async" />
          )}
          <HeroPortrait hero={hero} height={64} />
          <div className="live-hero-text">
            <div className="chips">
              <span className={`badge${inMatch ? " live" : ""}`}>{phaseText[game.phase]}</span>
              {game.matchMode !== "Unknown" && <span className="badge">{modeText[game.matchMode] ?? game.matchMode}</span>}
              {game.partySize > 1 && <span className="badge">Party of {game.partySize}</span>}
            </div>
            <h1>{hero.name}</h1>
            <LiveSoulsView game={game} live={live} />
          </div>
          <div className="page-actions">
            <BuildActions heroId={hero.id} enemyIds={enemies} filters={defaultFilters} auto />
            {overlayButton}
          </div>
        </div>
      ) : (
        inMatch && <PageHeader title="Live" subtitle={phaseText[game.phase]} actions={overlayButton} />
      )}

      {modInstalled ? <AddonsWarning /> : <MissingMod />}

      {settings?.gameFullscreen && settings.autoOverlay && <FullscreenWarning />}

      {inMatch && <RosterStatus live={live} expected={expected} />}

      {inMatch && (
        <div className="tabs" role="tablist" aria-label="Live">
          <button type="button" role="tab" className="tab" aria-selected={!players} onClick={() => setView("match")}>
            Enemies and build
          </button>
          <button type="button" role="tab" className="tab" aria-selected={players} onClick={() => setView("players")}>
            Both teams
          </button>
        </div>
      )}

      {inMatch && <TeamSouls ownTeam={rosterTeams(live, game.localAccountId).myTeam ?? 0} />}

      {players && <RosterView game={game} live={live} onOpenProfile={onOpenProfile} enemiesFirst />}

      {inMatch && !players && <EnemyLedger game={game} live={live} onOpenProfile={onOpenProfile} />}

      {hero && !players && (
        <>
          <BuildCard
            heroId={hero.id}
            enemyIds={enemies}
            allyIds={allies}
            filters={defaultFilters}
            heroById={heroById}
            aside={
              <button
                className="btn ghost tiny"
                type="button"
                title="Change enemies, rank or period"
                onClick={() => onOpenBuilds({ heroId: hero.id, enemyIds: enemies, allyIds: allies })}
              >
                Hero page
              </button>
            }
          />
        </>
      )}

      {!hero && !inMatch && game != null && (
        <NoMatch
          game={game}
          settings={settings}
          onSettings={onSettings}
        >
          {overlayButton}
        </NoMatch>
      )}
    </>
  );
}

/** Nothing runs: says so, and what is missing if the app could not see a match either. */
function NoMatch({ game, settings, onSettings, children }: { game: GameState; settings: SettingsView | null; onSettings: () => void; children: ReactNode }) {
  const unseen = game.phase === "NotRunning" && settings != null;
  const { status } = useLaunchStatus(unseen);
  const missing = !unseen ? null : settings.effectiveGamePath == null ? "game" : seesMatches(status, settings.consoleLogExists) ? null : "log";
  const loading = game.phase === "MatchIntro" || game.phase === "InMatch";
  return (
    <div className="live-idle">
      <svg viewBox="0 0 100 100" width="112" height="112" fill="none" stroke="currentColor" strokeLinecap="round" aria-hidden="true">
        <path d="M87.7 75.4A45.5 45.5 0 0 1 12.3 75.4M9.1 70A45.5 45.5 0 0 1 46.8 4.6M53.2 4.6A45.5 45.5 0 0 1 90.9 70" strokeWidth="4" strokeLinecap="butt" />
        <path d="M22 46C30 57 39 62 50 62S70 57 78 46M50 62v9M36.5 59l-4 8M63.5 59l4 8" strokeWidth="4.5" />
      </svg>
      {missing === "game" ? (
        <>
          <h1>Deadlock not found</h1>
          <p>Pick the game folder in Settings.</p>
          <button className="btn primary" type="button" onClick={onSettings}>
            Open settings
          </button>
        </>
      ) : missing === "log" ? (
        <LiveMatchesOff />
      ) : loading ? (
        <h1>Match loading</h1>
      ) : (
        <>
          <h1>Nothing to see here right now</h1>
          <p>Come back when you are in a match.</p>
          {children}
        </>
      )}
    </div>
  );
}
