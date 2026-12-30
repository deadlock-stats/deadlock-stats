import { useMemo, useState } from "react";
import { CounterItems, PhaseItems } from "../components/BuildPanel";
import { FilterMenu } from "../components/FilterMenu";
import { HeroFocus } from "../components/HeroFocus";
import { MatchDetail } from "../components/MatchDetail";
import { fromHistory, MatchTable } from "../components/MatchTable";
import { PlayerBuilds } from "../components/PlayerBuilds";
import { AbilityOrderView, ClosestBuilds, RecommendedBuildView } from "../components/RecommendedBuild";
import { BuildActions } from "../components/LoadBuild";
import { Mark, PageTabs, PillTabs, SubjectHead } from "../components/SubjectHead";
import { TeamPicker, type Teams } from "../components/TeamPicker";
import { Empty, ErrorNote, HeroIcon, HeroPortrait, Panel, Sample, Skeleton, WinRate } from "../components/ui";
import type { Hero } from "../lib/api";
import { useHeroById } from "../lib/assets";
import { useMatchups } from "../lib/builds";
import { useCounters, useSynergies, type Filters } from "../lib/filters";
import { compact, count, percent } from "../lib/format";
import { useHeroRows } from "../lib/heroRows";
import { useMatchHistory, usePlayerHeroStats } from "../lib/live";
import { MODES } from "../lib/profileStats";
import { loadingError } from "../lib/retry";
import type { OpenMatch } from "./Profile";

const TABS = [
  { id: "build", label: "Build" },
  { id: "skills", label: "Skills" },
  { id: "items", label: "Items" },
  { id: "players", label: "Player builds" },
  { id: "matchups", label: "Matchups" },
  { id: "you", label: "You" },
] as const;
export type HeroTab = (typeof TABS)[number]["id"];

/** The player's last matches on the hero. */
const OWN_MATCHES = 8;
/** Heroes per list in Matchups. */
const PAIRS = 10;

type Props = {
  heroId: number;
  teams: Teams;
  onTeams: (teams: Teams) => void;
  filters: Filters;
  onFilters: (filters: Filters) => void;
  ownAccountId: number | null;
  tab: HeroTab;
  onTab: (tab: HeroTab) => void;
  match: OpenMatch | null;
  onMatch: (match: OpenMatch | null) => void;
  onBack: () => void;
  onOpenProfile: (accountId: number) => void;
};

/** Everything about one hero, below a head that stays the same on every tab. */
export function HeroPage({ heroId, teams, onTeams, filters, onFilters, ownAccountId, tab, onTab, match, onMatch, onBack, onOpenProfile }: Props) {
  const heroById = useHeroById();
  const hero = heroById.get(heroId);
  const { rows, isPending } = useHeroRows(filters);
  const row = rows.find((r) => r.hero.id === heroId);
  const ownStats = usePlayerHeroStats(ownAccountId != null ? [ownAccountId] : [], MODES[0]?.params);
  const own = ownStats.data?.find((h) => h.hero_id === heroId && h.matches_played > 0);
  // A hero plays on one side only, so its own page leaves it out of both teams.
  const enemyIds = useMemo(() => teams.enemyIds.filter((id) => id !== heroId), [teams.enemyIds, heroId]);
  const allyIds = useMemo(() => teams.allyIds.filter((id) => id !== heroId), [teams.allyIds, heroId]);

  if (match != null && ownAccountId != null)
    return <MatchDetail key={match.id} matchId={match.id} heroById={heroById} highlight={ownAccountId} onClose={() => onMatch(null)} onSelect={onOpenProfile} />;

  const wait = isPending ? "…" : "–";
  const filterable = tab !== "players" && tab !== "you";
  return (
    <>
      <SubjectHead
        picture={<HeroPortrait hero={hero} height={60} />}
        onBack={onBack}
        name={
          <>
            <h1 className="ellipsis">{hero?.name ?? "…"}</h1>
            {row && (
              <span className={`tier tier-${row.tier}`} title="Its place in the tier list">
                {row.tier}
              </span>
            )}
          </>
        }
        marks={
          <>
            <Mark value={row ? percent(row.winRate) : wait} label={row ? `Win rate · ${compact(row.matches)}` : "Win rate"} title={row && `${count(row.matches)} matches`} />
            <Mark value={row ? percent(row.pickRate) : wait} label="Pick rate" title="Share of matches with this hero" />
            {own && <Mark own value={percent(own.wins / own.matches_played)} label={`You · ${compact(own.matches_played)}`} title={`Your win rate over ${count(own.matches_played)} matches`} />}
          </>
        }
        tabs={
          <PageTabs
            tabs={TABS.filter((t) => t.id !== "you" || ownAccountId != null)}
            value={tab}
            onChange={onTab}
            label="Hero"
            aside={filterable && <FilterMenu filters={filters} onChange={onFilters} />}
          />
        }
      />
      {tab === "build" && <BuildTab heroId={heroId} teams={teams} enemyIds={enemyIds} allyIds={allyIds} onTeams={onTeams} filters={filters} heroById={heroById} />}
      {tab === "skills" && (
        <Panel>
          <AbilityOrderView heroId={heroId} filters={filters} />
        </Panel>
      )}
      {tab === "items" && <ItemsTab heroId={heroId} enemyIds={enemyIds} allyIds={allyIds} filters={filters} heroById={heroById} />}
      {tab === "players" && hero && <PlayerBuildsTab hero={hero} enemyIds={enemyIds} filters={filters} />}
      {tab === "matchups" && <MatchupsTab heroId={heroId} filters={filters} heroById={heroById} />}
      {tab === "you" && ownAccountId != null && (
        <OwnTab heroId={heroId} accountId={ownAccountId} stats={own} pending={ownStats.isPending} error={loadingError(ownStats)} heroById={heroById} onOpen={(id) => onMatch({ id })} />
      )}
    </>
  );
}

type TabProps = { heroId: number; enemyIds: number[]; allyIds: number[]; filters: Filters; heroById: Map<number, Hero> };

function BuildTab({ heroId, teams, enemyIds, allyIds, onTeams, filters, heroById }: TabProps & { teams: Teams; onTeams: (teams: Teams) => void }) {
  const matchups = useMatchups(heroId, enemyIds, allyIds, filters);
  return (
    <>
      <TeamPicker
        teams={enemyIds === teams.enemyIds && allyIds === teams.allyIds ? teams : { enemyIds, allyIds }}
        onTeams={onTeams}
        without={heroId}
        rate={(side, id) => {
          const m = (side === "enemyIds" ? matchups.vs : matchups.with).find((x) => x.heroId === id);
          return matchups.isPending || !m ? (
            <span className="muted">…</span>
          ) : (
            <span title={m.winRate == null ? "No matches" : `${percent(m.winRate)} over ${count(m.matches)} matches`}>
              <WinRate rate={m.winRate} games={m.matches} />
            </span>
          );
        }}
      >
        <BuildActions heroId={heroId} enemyIds={enemyIds} filters={filters} />
      </TeamPicker>
      <Panel>
        <RecommendedBuildView heroId={heroId} enemyIds={enemyIds} filters={filters} heroById={heroById} />
      </Panel>
    </>
  );
}

const ITEM_VIEWS = [
  { id: "phases", label: "By phase" },
  { id: "counters", label: "Against this team" },
] as const;

function ItemsTab(props: TabProps) {
  const [view, setView] = useState<(typeof ITEM_VIEWS)[number]["id"]>("phases");
  const counters = view === "counters" && props.enemyIds.length > 0;
  return (
    <>
      {props.enemyIds.length > 0 && <PillTabs tabs={ITEM_VIEWS} value={view} onChange={setView} label="Items" />}
      <Panel>{counters ? <CounterItems {...props} /> : <PhaseItems {...props} />}</Panel>
    </>
  );
}

const BUILD_VIEWS = [
  { id: "all", label: "All ranks", title: "Last 14 days" },
  { id: "high", label: "High elo", title: "Phantom and up, last 30 days" },
  { id: "closest", label: "Closest to ours", title: "Published builds with the most items of our build" },
] as const;

function PlayerBuildsTab({ hero, enemyIds, filters }: { hero: Hero; enemyIds: number[]; filters: Filters }) {
  const [view, setView] = useState<(typeof BUILD_VIEWS)[number]["id"]>("all");
  return (
    <>
      <PillTabs tabs={BUILD_VIEWS} value={view} onChange={setView} label="Player builds" />
      {view === "closest" ? (
        <Panel>
          <ClosestBuilds heroId={hero.id} enemyIds={enemyIds} filters={filters} />
        </Panel>
      ) : (
        <PlayerBuilds key={view} hero={hero} highElo={view === "high"} />
      )}
    </>
  );
}

type Pair = { id: number; rate: number; matches: number };

function MatchupsTab({ heroId, filters, heroById }: Pick<TabProps, "heroId" | "filters" | "heroById">) {
  const counters = useCounters(filters);
  const synergies = useSynergies(filters);
  const enemies = useMemo(
    () =>
      (counters.data ?? [])
        .filter((r) => r.hero_id === heroId && heroById.has(r.enemy_hero_id) && r.matches_played > 0)
        .map((r): Pair => ({ id: r.enemy_hero_id, rate: r.wins / r.matches_played, matches: r.matches_played }))
        .sort((a, b) => a.rate - b.rate),
    [counters.data, heroId, heroById],
  );
  const partners = useMemo(
    () =>
      (synergies.data ?? [])
        .filter((r) => (r.hero_id1 === heroId || r.hero_id2 === heroId) && r.matches_played > 0)
        .map((r): Pair => ({ id: r.hero_id1 === heroId ? r.hero_id2 : r.hero_id1, rate: r.wins / r.matches_played, matches: r.matches_played }))
        .filter((r) => heroById.has(r.id))
        .sort((a, b) => b.rate - a.rate),
    [synergies.data, heroId, heroById],
  );
  const list = (title: string, pairs: Pair[], state: { isPending: boolean; isLoadingError: boolean; error: Error | null }) => (
    <Panel title={title} flush>
      {state.isPending ? (
        <Skeleton rows={PAIRS} height={26} />
      ) : state.isLoadingError ? (
        <ErrorNote error={state.error} prefix="Matchups could not be loaded. " />
      ) : pairs.length === 0 ? (
        <Empty>Not enough matches. Widen the filters.</Empty>
      ) : (
        <div className="own-heroes">
          {pairs.slice(0, PAIRS).map((p) => (
            <div key={p.id} className="hero-line">
              <HeroIcon hero={heroById.get(p.id)} size={26} title="" />
              <span className="ellipsis">{heroById.get(p.id)?.name}</span>
              <WinRate rate={p.rate} digits={1} tone={false} />
              <Sample n={p.matches} />
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
  return (
    <div className="grid-three">
      {list("Hard against", enemies, counters)}
      {list("Easy against", [...enemies].reverse(), counters)}
      {list("Good with", partners, synergies)}
    </div>
  );
}

function OwnTab({
  heroId,
  accountId,
  stats,
  pending,
  error,
  heroById,
  onOpen,
}: {
  heroId: number;
  accountId: number;
  stats: Parameters<typeof HeroFocus>[0]["stats"] | undefined;
  pending: boolean;
  error: Error | null;
  heroById: Map<number, Hero>;
  onOpen: (matchId: number) => void;
}) {
  const history = useMatchHistory(accountId);
  const matches = useMemo(
    () => (history.data ?? []).filter((m) => m.hero_id === heroId).sort((a, b) => b.start_time - a.start_time).slice(0, OWN_MATCHES).map(fromHistory),
    [history.data, heroId],
  );
  if (error) return <ErrorNote error={error} prefix="Your stats could not be loaded. " />;
  if (!pending && !stats) return <Empty>You have not played {heroById.get(heroId)?.name ?? "this hero"} yet.</Empty>;
  return (
    <Panel title="Your matches" aside={stats && <span className="num">{count(stats.matches_played)} matches</span>} flush>
      {stats ? <HeroFocus stats={stats} /> : <Skeleton rows={2} height={40} />}
      {history.isPending ? (
        <Skeleton rows={6} height={30} />
      ) : history.isLoadingError ? (
        <ErrorNote error={history.error} prefix="Match history could not be loaded. " />
      ) : (
        <MatchTable rows={matches} heroById={heroById} oneHero onOpen={onOpen} />
      )}
    </Panel>
  );
}
