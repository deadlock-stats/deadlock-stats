import { getVersion } from "@tauri-apps/api/app";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { AutoLoadBuild } from "./components/AutoLoadBuild";
import { Finder } from "./components/Finder";
import { ProjectLinks } from "./components/ProjectLinks";
import { NO_TEAMS, type Teams } from "./components/TeamPicker";
import { TitleBar } from "./components/TitleBar";
import { Tour } from "./components/Tour";
import { Icon, LogoMark, type IconName } from "./components/ui";
import { usePreloadedBuilds } from "./lib/builds";
import { useRecorderState } from "./lib/recordingData";
import { isMatchPhase, phaseText, useFrequentHeroes, useGameState, useOwnAccountId, useSettingsQuery, useTauriEvent } from "./lib/live";
import { defaultFilters, type Filters } from "./lib/filters";
import { asksForTour, TOUR_STEPS, type Tour as TourState } from "./lib/tour";
import { closeTo, goAhead, goBack, goOut, goTo, startTrail } from "./lib/trail";
import { LivePage, type BuildPreset } from "./pages/Live";
import type { HeroTab } from "./pages/Hero";
import type { OpenMatch, ProfileSection } from "./pages/Profile";
import type { OpenVideo } from "./pages/Recordings";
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

/** What the main window shows: a step for the mouse's back and forward buttons. */
type Place = {
  page: PageId;
  /** The player on the profile page; null for the own profile. */
  accountId: number | null;
  section: ProfileSection;
  /** The hero whose page is open; null for the list. */
  heroId: number | null;
  heroTab: HeroTab;
  /** The item the search field led to. */
  itemId: number | null;
  settings: SettingsSection;
  /** Open on top of the page. */
  match: OpenMatch | null;
  video: OpenVideo | null;
};
const FIRST_VIEWS: Omit<Place, "page"> = { accountId: null, section: "overview", heroId: null, heroTab: "build", itemId: null, settings: "general", match: null, video: null };

/** `button` of a mouse event for the two buttons at the side. */
const MOUSE_BACK = 3;
const MOUSE_FORWARD = 4;
/** A worn button sends one press twice, faster than anyone presses it again. */
const SAME_PRESS_MS = 100;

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
  const game = useGameState();
  // Set once the setup is asked for again or finished; until then the stored flag decides.
  const [forced, setForced] = useState<boolean | null>(null);
  const [tour, setTour] = useState<TourState>(null);
  // The setup can wait a minute for Steam; what counts is the phase at its end.
  const phase = useRef(game?.phase);
  useEffect(() => {
    phase.current = game?.phase;
  }, [game?.phase]);
  useEffect(() => {
    const again = () => setForced(true);
    window.addEventListener("deadlock-stats:setup", again);
    return () => window.removeEventListener("deadlock-stats:setup", again);
  }, []);
  if (forced == null && (settings.isPending || game == null)) return null;
  const setup = forced ?? (settings.data ? !settings.data.setupDone : false);
  if (setup) {
    // The setup keeps this function from the click on, and with it the value from before.
    const onDone = () => {
      setForced(false);
      if (asksForTour(settings.data?.setupDone, phase.current)) setTour("ask");
    };
    return (
      <div className="setup-shell">
        <TitleBar />
        <Suspense fallback={null}>
          <SetupPage onDone={onDone} />
        </Suspense>
      </div>
    );
  }
  // Without a match there is something to see on the own profile, and nothing on Live.
  return <MainWindow start={isMatchPhase(game) ? "live" : "profile"} tour={tour} onTour={setTour} />;
}

function MainWindow({ start, tour, onTour }: { start: PageId; tour: TourState; onTour: (tour: TourState) => void }) {
  const game = useGameState();
  const recorder = useRecorderState();
  const inMatch = game?.phase === "InMatch" || game?.phase === "MatchIntro";
  const mainRef = useRef<HTMLElement>(null);
  const [trail, setTrail] = useState(() => startTrail<Place>({ ...FIRST_VIEWS, page: start }));
  const step = typeof tour === "number" ? TOUR_STEPS[tour] : undefined;
  // The tour's pages stay out of the trail, so the way back does not lead through them.
  const place: Place = step ? { ...FIRST_VIEWS, page: step.page, settings: step.settings ?? FIRST_VIEWS.settings } : trail.now.place;
  const { page, accountId, section, heroId, heroTab, itemId, settings, match, video } = place;
  const scrolled = () => mainRef.current?.scrollTop ?? 0;
  /** On to another view. Naming the page opens it on its first view, but for what else is named. */
  const go = (change: Partial<Place>) => {
    const at = scrolled();
    setTrail((t) => goTo(t, { ...t.now.place, ...(change.page ? FIRST_VIEWS : { match: null, video: null }), ...change }, at));
  };
  /** Closes the match or video on top of the page. */
  const close = () => {
    const at = scrolled();
    setTrail((t) => closeTo(t, { ...t.now.place, match: null, video: null }, at));
  };
  /** Leaves the player or hero for the view they were opened from, whatever was looked at on them. */
  const leave = () => {
    const at = scrolled();
    setTrail((t) => {
      const { page, accountId, heroId } = t.now.place;
      return goOut(t, (p) => p.page === page && p.accountId === accountId && p.heroId === heroId, at) ?? goTo(t, { ...FIRST_VIEWS, page }, at);
    });
  };
  const ownAccountId = useOwnAccountId();
  usePreloadedBuilds(useFrequentHeroes(ownAccountId, PRELOADED_HEROES), game != null && !inMatch);
  /** Tells two searches for the same item apart. */
  const [itemSearches, setItemSearches] = useState(0);
  /** Counts clicks in the sidebar: a page opens anew, without the match or video open on it. */
  const [visit, setVisit] = useState(0);
  // Picked once, they count on the hero list, on every hero's page and for the items.
  const [teams, setTeams] = useState<Teams>(NO_TEAMS);
  const [filters, setFilters] = useState<Filters>(defaultFilters);
  const [teamOpen, setTeamOpen] = useState(false);
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    getVersion().then(setVersion, () => {});
  }, []);
  useUpdateChecks();
  const update = useUpdateState();

  const openProfile = (id: number) => go({ page: "profile", accountId: id === ownAccountId ? null : id });
  const openHero = (id: number) => go({ page: "heroes", heroId: id });
  /** From Live: the hero against the teams of the match, with the numbers Live shows. */
  const openBuild = (preset: BuildPreset) => {
    setTeams({ enemyIds: preset.enemyIds, allyIds: preset.allyIds });
    setFilters(defaultFilters);
    openHero(preset.heroId);
  };
  const openSettings = (id: SettingsSection) => go({ page: "settings", settings: id });
  /** The profile shown last, for the way back to it from another page. */
  const lastProfile = useRef<Pick<Place, "accountId" | "section">>(FIRST_VIEWS);
  useEffect(() => {
    if (page === "profile") lastProfile.current = { accountId, section };
  }, [page, accountId, section]);
  /**
   * An entry of the sidebar leads to its first view, such as the hero list. Only Profile leads to the
   * player shown last, and from there to the own profile.
   */
  const openPage = (id: PageId) => {
    setVisit((n) => n + 1);
    const { accountId, section } = lastProfile.current;
    go(id === "profile" && page !== "profile" ? { page: id, accountId, section } : { page: id });
  };
  useTauriEvent<null>("show-live", () => go({ page: "live" }));
  /** However the tour ends, it ends on the page the app starts on. */
  const endTour = () => {
    onTour(null);
    setTrail((t) => goTo(t, { ...FIRST_VIEWS, page: inMatch ? "live" : "profile" }, 0));
  };
  // Only a match that begins: in a running one the tour can be started from Settings.
  useEffect(() => {
    if (inMatch && tour != null) endTour();
  }, [inMatch]);
  useEffect(() => {
    if (tour != null) void loadSettings();
  }, [tour]);
  // A new view starts at its top; back and forward lead to where it was left.
  useLayoutEffect(() => {
    mainRef.current?.scrollTo({ top: step ? 0 : trail.now.scroll });
  }, [trail.now, step]);
  const pressedAt = useRef(-SAME_PRESS_MS);
  useEffect(() => {
    const onMouse = (e: MouseEvent) => {
      if (e.button !== MOUSE_BACK && e.button !== MOUSE_FORWARD) return;
      const next = (e.button === MOUSE_BACK ? goBack : goAhead)(trail, mainRef.current?.scrollTop ?? 0);
      if (next === trail || document.querySelector("dialog[open]")) return;
      // The website's demo is a page in a browser, which would leave it.
      e.preventDefault();
      if (e.timeStamp - pressedAt.current < SAME_PRESS_MS) return;
      pressedAt.current = e.timeStamp;
      setTrail(next);
    };
    window.addEventListener("mouseup", onMouse);
    return () => window.removeEventListener("mouseup", onMouse);
  }, [trail]);

  const status = game == null ? "Waiting for Deadlock" : phaseText[game.phase];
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
              // A double click is meant as one: its second half would leave the player just opened.
              onClick={(e) => e.detail < 2 && openPage(p.id)}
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
              setItemSearches((n) => n + 1);
              go({ page: "items", itemId: item.id });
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
                accountId={accountId}
                section={section}
                onSection={(id) => go({ section: id })}
                match={match}
                onMatch={(open) => (open ? go({ match: open }) : close())}
                onSelect={openProfile}
                onBack={leave}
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
                  tab={heroTab}
                  onTab={(id) => go({ heroTab: id })}
                  match={match}
                  onMatch={(open) => (open ? go({ match: open }) : close())}
                  onBack={leave}
                  onOpenProfile={openProfile}
                />
              ) : (
                <HeroesPage teams={step ? NO_TEAMS : teams} onTeams={setTeams} filters={filters} onFilters={setFilters} ownAccountId={ownAccountId} onHero={openHero} />
              ))}
            {page === "items" && <ItemsPage key={`${itemId}:${itemSearches}`} openItem={itemId} filters={filters} onFilters={setFilters} />}
            {page === "leaderboard" && <LeaderboardPage ownAccountId={ownAccountId} onOpenProfile={openProfile} />}
            {page === "recordings" && <RecordingsPage key={visit} ownAccountId={ownAccountId} open={video} onOpen={(open) => (open ? go({ video: open }) : close())} onSettings={() => openSettings("recording")} />}
            {page === "settings" && <SettingsPage section={settings} onSection={(id) => go({ settings: id })} onTour={() => onTour(0)} />}
          </Suspense>
        </main>
      </div>
      {teamOpen && (
        <Suspense fallback={null}>
          <TeamDialog version={version} onClose={() => setTeamOpen(false)} />
        </Suspense>
      )}
      {tour != null && <Tour tour={tour} onTour={onTour} onEnd={endTour} />}
      <AutoLoadBuild game={game} />
    </div>
  );
}
