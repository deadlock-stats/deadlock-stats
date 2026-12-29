import { getVersion } from "@tauri-apps/api/app";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { lazy, Suspense, useEffect, useRef, useState, type ComponentType } from "react";
import { AutoLoadBuild } from "./components/AutoLoadBuild";
import { Finder } from "./components/Finder";
import { ProjectLinks } from "./components/ProjectLinks";
import { NO_TEAMS, type Teams } from "./components/TeamPicker";
import { TitleBar } from "./components/TitleBar";
import { Icon, LogoMark, type IconName } from "./components/ui";
import { usePreloadedBuilds } from "./lib/builds";
import { useRecorderState } from "./lib/recordingData";
import { phaseText, useFrequentHeroes, useGameState, useOwnAccountId, useSettingsQuery, useTauriEvent } from "./lib/live";
import { defaultFilters, type Filters } from "./lib/filters";
import { LivePage, type BuildPreset } from "./pages/Live";
import type { ProfileSection } from "./pages/Profile";
import type { SettingsSection } from "./pages/Settings";
import { OverlayPage } from "./pages/Overlay";
import { installUpdate, useUpdateChecks, useUpdateState } from "./lib/updater";

/**
 * Pages other than Live load on first use: the overlay window and a start on Live don't parse
 * code for pages they never show. The chunks come from disk, so the wait is a few milliseconds.
 */
function lazyPage<P>(load: () => Promise<ComponentType<P>>) {
  return lazy(async () => ({ default: await load() }));
}
const loadProfile = () => import("./pages/Profile");
const loadHeroes = () => import("./pages/Heroes");
const loadHero = () => import("./pages/Hero");
const loadItems = () => import("./pages/Items");
const loadLeaderboard = () => import("./pages/Leaderboard");
const loadRecordings = () => import("./pages/Recordings");
const loadSettings = () => import("./pages/Settings");
const ProfilePage = lazyPage(() => loadProfile().then((m) => m.ProfilePage));
const HeroesPage = lazyPage(() => loadHeroes().then((m) => m.HeroesPage));
const HeroPage = lazyPage(() => loadHero().then((m) => m.HeroPage));
const ItemsPage = lazyPage(() => loadItems().then((m) => m.ItemsPage));
const LeaderboardPage = lazyPage(() => loadLeaderboard().then((m) => m.LeaderboardPage));
const RecordingsPage = lazyPage(() => loadRecordings().then((m) => m.RecordingsPage));
const SettingsPage = lazyPage(() => loadSettings().then((m) => m.SettingsPage));
const SetupPage = lazyPage(() => import("./pages/Setup").then((m) => m.SetupPage));
const TeamDialog = lazyPage(() => import("./components/TeamDialog").then((m) => m.TeamDialog));

type PageId = "live" | "profile" | "heroes" | "items" | "leaderboard" | "recordings" | "settings";

/** The sidebar. Pointing at an entry starts loading its code, so the click finds it parsed. */
const pages: { id: PageId; label: string; icon: IconName; load?: () => Promise<unknown> }[] = [
  { id: "live", label: "Live", icon: "live" },
  { id: "profile", label: "Profile", icon: "profile", load: loadProfile },
  // From the list the next click opens a hero.
  { id: "heroes", label: "Heroes", icon: "heroes", load: () => Promise.all([loadHeroes(), loadHero()]) },
  { id: "items", label: "Items", icon: "items", load: loadItems },
  { id: "leaderboard", label: "Leaderboard", icon: "leaderboard", load: loadLeaderboard },
  { id: "recordings", label: "Recordings", icon: "recordings", load: loadRecordings },
  { id: "settings", label: "Settings", icon: "settings", load: loadSettings },
];

/** Of how many of the player's heroes the build is loaded before a match. */
const PRELOADED_HEROES = 3;

const isOverlay = getCurrentWindow().label === "overlay";

export function App() {
  if (isOverlay) return <OverlayPage />;
  return <FirstStart />;
}

/** The setup on the first start (and when Settings asks for it), the app after that. */
function FirstStart() {
  const settings = useSettingsQuery();
  // Set once the setup is asked for again or finished; until then the stored flag decides.
  const [forced, setForced] = useState<boolean | null>(null);
  useEffect(() => {
    const again = () => setForced(true);
    window.addEventListener("deadlock-stats:setup", again);
    return () => window.removeEventListener("deadlock-stats:setup", again);
  }, []);
  if (forced == null && settings.isPending) return null;
  const setup = forced ?? (settings.data ? !settings.data.setupDone : false);
  if (setup) {
    return (
      <div className="setup-shell">
        <TitleBar />
        <Suspense fallback={null}>
          <SetupPage onDone={() => setForced(false)} />
        </Suspense>
      </div>
    );
  }
  // Straight from the setup, the own profile: there is something to see without a match.
  return <MainWindow start={forced === false ? "profile" : "live"} />;
}

function MainWindow({ start }: { start: PageId }) {
  const game = useGameState();
  const recorder = useRecorderState();
  const inMatch = game?.phase === "InMatch" || game?.phase === "MatchIntro";
  const [page, setPage] = useState<PageId>(start);
  const ownAccountId = useOwnAccountId();
  usePreloadedBuilds(useFrequentHeroes(ownAccountId, PRELOADED_HEROES), game != null && !inMatch);
  /** The player on the profile page; null for the own profile. */
  const [profileAccount, setProfileAccount] = useState<number | null>(null);
  const [profileSection, setProfileSection] = useState<ProfileSection>("overview");
  /** The hero whose page is open; null for the list. */
  const [heroId, setHeroId] = useState<number | null>(null);
  /** The item the search field led to; the count tells two searches for the same item apart. */
  const [itemJump, setItemJump] = useState<{ id: number | null; n: number }>({ id: null, n: 0 });
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
  /** Counts clicks in the sidebar: a page opens anew, without the match or video open on it. */
  const [visit, setVisit] = useState(0);
  // Picked once, they count on the hero list, on every hero's page and for the items.
  const [teams, setTeams] = useState<Teams>(NO_TEAMS);
  const [filters, setFilters] = useState<Filters>(defaultFilters);
  const mainRef = useRef<HTMLElement>(null);
  const [teamOpen, setTeamOpen] = useState(false);
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    getVersion().then(setVersion, () => {});
  }, []);
  useUpdateChecks();
  const update = useUpdateState();

  const openProfile = (accountId: number) => {
    setProfileAccount(accountId === ownAccountId ? null : accountId);
    setProfileSection("overview");
    setPage("profile");
  };
  const openHero = (id: number) => {
    setHeroId(id);
    setPage("heroes");
  };
  /** From Live: the hero against the teams of the match, with the numbers Live shows. */
  const openBuild = (preset: BuildPreset) => {
    setTeams({ enemyIds: preset.enemyIds, allyIds: preset.allyIds });
    setFilters(defaultFilters);
    openHero(preset.heroId);
  };
  const openSettings = (section: SettingsSection) => {
    setSettingsSection(section);
    setPage("settings");
  };
  /** An entry of the sidebar always leads to its first view: the own profile, the hero list. */
  const openPage = (id: PageId) => {
    if (id === "profile") {
      setProfileAccount(null);
      setProfileSection("overview");
    }
    if (id === "heroes") setHeroId(null);
    if (id === "items") setItemJump({ id: null, n: 0 });
    if (id === "settings") setSettingsSection("general");
    setVisit((n) => n + 1);
    setPage(id);
  };
  useTauriEvent<null>("show-live", () => setPage("live"));
  // Each view starts at the top, not where the last one was scrolled to.
  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [page, profileAccount, profileSection, heroId, settingsSection]);

  const status = game == null ? "Waiting for the game log" : phaseText[game.phase];
  const running = game != null && game.phase !== "NotRunning";

  return (
    <div className="shell">
      <nav className="sidebar" aria-label="Main navigation">
        <div className="brand" data-tauri-drag-region>
          <LogoMark />
          <span>Deadlock Stats</span>
        </div>
        <div className="nav-list">
          {pages.map((p) => (
            <button
              key={p.id}
              type="button"
              className="nav"
              aria-current={page === p.id ? "page" : undefined}
              onPointerEnter={() => void p.load?.()}
              onFocus={() => void p.load?.()}
              onClick={() => openPage(p.id)}
            >
              <Icon name={p.icon} size={18} />
              <span>{p.label}</span>
              {p.id === "live" && inMatch && <span className="badge live">Live</span>}
              {p.id === "recordings" && recorder?.phase === "recording" && <span className="badge rec">Rec</span>}
            </button>
          ))}
        </div>
        <div className="sidebar-foot">
          <div className={`status${inMatch ? " live" : running ? " on" : ""}`}>
            <span className="status-dot" aria-hidden="true" />
            {status}
          </div>
          {update.phase === "available" && update.error && (
            <p className="small bad ellipsis flat" role="alert" title={update.error}>
              Update failed: {update.error}
            </p>
          )}
          {(update.phase === "available" || update.phase === "downloading") && (
            <button
              type="button"
              className="btn primary tiny update-btn"
              disabled={update.phase === "downloading"}
              onClick={() => void installUpdate()}
              title="Downloads the new version, installs it and restarts Deadlock Stats"
            >
              {update.phase === "downloading"
                ? `Updating${update.progress != null ? ` ${Math.round(update.progress * 100)}%` : ""} …`
                : `Update to v${update.version}`}
            </button>
          )}
          <div className="credit">
            {version && <span className="num">v{version}</span>}
            <ProjectLinks iconsOnly />
            <button type="button" className="credit-link" title="Also the data source" onClick={() => setTeamOpen(true)}>
              Team & contributors
            </button>
          </div>
        </div>
      </nav>
      <div className="main-col">
        <TitleBar>
          <Finder
            onHero={openHero}
            onItem={(item) => {
              setItemJump(({ n }) => ({ id: item.id, n: n + 1 }));
              setPage("items");
            }}
            onPlayer={openProfile}
          />
        </TitleBar>
        <main ref={mainRef}>
          <Suspense fallback={null}>
            {page === "live" && <LivePage game={game} onOpenProfile={openProfile} onOpenBuilds={openBuild} onSettings={() => openSettings("game")} />}
            {page === "profile" && (
              <ProfilePage
                key={visit}
                accountId={profileAccount}
                section={profileSection}
                onSection={setProfileSection}
                onSelect={(id) => setProfileAccount(id === ownAccountId ? null : id)}
                ownAccountId={ownAccountId}
              />
            )}
            {page === "heroes" &&
              (heroId != null ? (
                <HeroPage
                  key={heroId}
                  heroId={heroId}
                  teams={teams}
                  onTeams={setTeams}
                  filters={filters}
                  onFilters={setFilters}
                  ownAccountId={ownAccountId}
                  onBack={() => setHeroId(null)}
                  onOpenProfile={openProfile}
                />
              ) : (
                <HeroesPage teams={teams} onTeams={setTeams} filters={filters} onFilters={setFilters} ownAccountId={ownAccountId} onHero={setHeroId} />
              ))}
            {page === "items" && <ItemsPage key={itemJump.n} openItem={itemJump.id} filters={filters} onFilters={setFilters} />}
            {page === "leaderboard" && <LeaderboardPage ownAccountId={ownAccountId} onOpenProfile={openProfile} />}
            {page === "recordings" && <RecordingsPage key={visit} ownAccountId={ownAccountId} onSettings={() => openSettings("recording")} />}
            {page === "settings" && <SettingsPage section={settingsSection} onSection={setSettingsSection} />}
          </Suspense>
        </main>
      </div>
      {teamOpen && (
        <Suspense fallback={null}>
          <TeamDialog version={version} onClose={() => setTeamOpen(false)} />
        </Suspense>
      )}
      <AutoLoadBuild game={game} />
    </div>
  );
}
