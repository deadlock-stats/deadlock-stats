import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { RankSpread, standingTitle } from "../components/Standing";
import { Empty, ErrorNote, HeroIcon, Icon, Note, PageHeader, Panel, RankBadge, Skeleton, WinRate } from "../components/ui";
import { apiGet, playerRankSchema } from "../lib/api";
import { useHeroById, useHeroes, useRanks } from "../lib/assets";
import { clock, compact, count, errorText, wilsonLower } from "../lib/format";
import { MIN_HERO_MATCHES, REGIONS, useNames, useRankCounts, useRankedSeason, useRankedTotals, useRegionBoard, useStanding, useTopPlayers, type RegionId } from "../lib/leaderboardData";
import { BOARD_DAYS, byPoints, placeText, topText, type PlayerTotals } from "../lib/standing";

/** The list grows in steps of this many. */
const STEP = 50;
const MOST_PLAYED = 3;

type Row = { place: number | null; accountId: number | null; name: string | null; badge: number | null; points: number | null; heroIds: number[] };
type SortKey = "place" | "matches" | "winRate" | "kda" | "souls" | "damage";

const SORT: Record<Exclude<SortKey, "place">, (t: PlayerTotals) => number> = {
  matches: (t) => t.matches,
  winRate: (t) => wilsonLower(t.wins, t.matches),
  kda: (t) => t.kda,
  souls: (t) => t.souls ?? 0,
  damage: (t) => t.damage ?? 0,
};

/** The best ranked players of the season, by region and hero, with the own place above. */
export function LeaderboardPage({ ownAccountId, onOpenProfile }: { ownAccountId: number | null; onOpenProfile: (accountId: number) => void }) {
  const heroes = useHeroes();
  const heroById = useHeroById();
  const ranks = useRanks();
  const season = useRankedSeason();
  const start = season.data?.start;
  const [region, setRegion] = useState<RegionId | null>(null);
  const [heroId, setHeroId] = useState<number | null>(null);
  const [sort, setSort] = useState<SortKey>("place");
  const [shown, setShown] = useState(STEP);

  const counts = useRankCounts(start);
  const world = useTopPlayers(start, null);
  const onHero = useTopPlayers(start, heroId, heroId != null);
  const board = useRegionBoard(region, world.data, (counts.data ?? []).reduce((sum, c) => sum + c.players, 0));
  const ownRank = useQuery({
    queryKey: ["rank", ownAccountId],
    enabled: ownAccountId != null,
    queryFn: () => apiGet(`/v1/players/${ownAccountId}/rank`, playerRankSchema),
  });
  const own = useStanding(ownAccountId, ownRank.data);
  const ownLoading = own.pending || ownRank.isLoading;
  /** Why the own rank is not known, which is not the same as having none. */
  const ownUnknown = ownAccountId == null ? "Start Deadlock once" : ownRank.error ? "Could not be loaded" : null;

  const all = useMemo((): Row[] => {
    const best = heroId == null ? world.data : onHero.data && byPoints(onHero.data, world.data);
    const fromWorld = (p: NonNullable<typeof best>[number], place: number): Row => ({ place, accountId: p.account_id, name: null, badge: p.badge ?? null, points: p.badge_progress ?? null, heroIds: [] });
    if (region == null) return (best ?? []).map((p) => fromWorld(p, p.rank));
    if (!board.accounts) return [];
    if (heroId != null) {
      const here = new Set(board.accounts.values());
      return (best ?? []).filter((p) => here.has(p.account_id)).map((p, i) => fromWorld(p, i + 1));
    }
    const byId = new Map((best ?? []).map((p) => [p.account_id, p]));
    return (board.data ?? []).map((entry): Row => {
      const player = byId.get(board.accounts?.get(entry.place) ?? -1);
      return player ? { ...fromWorld(player, entry.place), name: entry.name } : { place: entry.place, accountId: null, name: entry.name, badge: null, points: null, heroIds: entry.heroIds };
    });
  }, [heroId, region, world.data, onHero.data, board.data, board.accounts]);

  const listed = useMemo(() => all.slice(0, shown), [all, shown]);
  const groups = useMemo(() => {
    const out: number[][] = [];
    for (let i = 0; i < listed.length; i += STEP) out.push(listed.slice(i, i + STEP).flatMap((r) => r.accountId ?? []));
    return out;
  }, [listed]);
  const ownListed = listed.some((r) => r.accountId === ownAccountId);
  const ownGroup = useMemo(() => (ownAccountId != null && own.standing ? [[ownAccountId]] : []), [ownAccountId, own.standing]);
  const { totals, isPending: totalsPending, error: totalsError } = useRankedTotals(groups, start, heroId);
  const names = useNames(groups);
  const ownTotals = useRankedTotals(ownGroup, start, heroId).totals;
  const ownName = useNames(ownGroup);

  const rows = useMemo(() => {
    if (sort === "place") return listed;
    const value = (r: Row) => {
      const t = r.accountId != null ? totals.get(r.accountId) : undefined;
      return t ? SORT[sort](t) : -1;
    };
    return [...listed].sort((a, b) => value(b) - value(a));
  }, [listed, sort, totals]);

  // What is loaded stays on screen when only its update fails.
  const used = [season, world, ...(heroId != null ? [onHero] : []), ...(region ? [board] : [])];
  const error = used.find((q) => q.error && !q.data)?.error ?? null;
  const outdated = error ? undefined : used.find((q) => q.error);
  const pending = !error && (season.isPending || world.isPending || (heroId != null && onHero.isPending) || (region != null && (board.isPending || !board.accounts)));

  const list = heroId != null ? onHero : region != null ? board : world;

  const pick = (change: () => void) => {
    change();
    setShown(STEP);
    setSort("place");
  };
  const head = (key: SortKey, label: string, title: string, className = "n") => (
    <th className={className} aria-sort={sort === key ? "descending" : undefined}>
      <button type="button" className={`sort${sort === key ? " active" : ""}`} title={title} onClick={() => setSort(key)}>
        {label}
      </button>
    </th>
  );

  const missing = totalsPending ? "…" : "–";

  const line = (r: Row, isOwn: boolean, pinned = false) => {
    const t = r.accountId != null ? (pinned ? ownTotals : totals).get(r.accountId) : undefined;
    const steam = r.accountId != null ? (pinned ? ownName : names).get(r.accountId) : undefined;
    const name = steam?.personaname ?? r.name ?? (r.accountId != null ? `Account ${r.accountId}` : "Unknown");
    const played = (t?.heroIds ?? r.heroIds).slice(0, MOST_PLAYED);
    const open = r.accountId;
    return (
      <tr key={pinned ? "own" : `${r.place}-${r.accountId ?? r.name}`} className={`${open != null ? "clickable" : ""}${isOwn ? " selected" : ""}`} title={open == null ? "Valve only publishes the name, and no account fits for certain" : undefined} onClick={() => open != null && onOpenProfile(open)}>
        <td className="n place">{pinned && !own.standing?.exact && r.place != null ? `≈ ${compact(r.place)}` : r.place != null ? count(r.place) : "–"}</td>
        <td>
          <div className="board-player">
            {steam?.avatar ? <img className="mate-avatar" src={steam.avatar} alt="" loading="lazy" decoding="async" /> : <span className="mate-avatar" />}
            {open != null ? (
              <button type="button" className="link strong ellipsis">
                {name}
              </button>
            ) : (
              <span className="ellipsis">{name}</span>
            )}
            {isOwn && <span className="tag accent">You</span>}
          </div>
        </td>
        <td>
          <span className="board-rank">
            {r.badge ? <RankBadge ranks={ranks.data} badge={r.badge} size={26} /> : <span className="muted">–</span>}
            {r.points != null && <span className="num muted">{count(r.points)}</span>}
          </span>
        </td>
        <td className="n">{t ? count(t.matches) : missing}</td>
        <td className="n">{t ? <WinRate rate={t.wins / t.matches} games={t.matches} /> : missing}</td>
        <td className="n">{t ? t.kda.toFixed(2) : missing}</td>
        <td className="n">{t?.souls != null ? count(Math.round(t.souls)) : missing}</td>
        <td className="n board-damage">{t?.damage != null ? count(Math.round(t.damage)) : missing}</td>
        {heroId == null && (
          <td className="board-heroes">
            <span className="inline">
              {played.map((id) => (
                <HeroIcon key={id} hero={heroById.get(id)} size={24} />
              ))}
            </span>
          </td>
        )}
      </tr>
    );
  };

  const ownPlace = region == null && heroId == null ? own.standing?.place : all.find((r) => r.accountId === ownAccountId)?.place;
  // Which region a player below its board belongs to is not known, so there the row stays away.
  const ownRow: Row | null =
    ownAccountId != null && own.standing && !ownListed && (region == null || ownPlace != null)
      ? { place: ownPlace ?? null, accountId: ownAccountId, name: null, badge: ownRank.data?.badge ?? null, points: null, heroIds: [] }
      : null;

  return (
    <div className="stack">
      <PageHeader
        title="Leaderboard"
        subtitle={list.data && `As of ${clock(list.dataUpdatedAt)}${list.isFetching ? ", updating…" : ""}`}
        actions={
          <>
            <select className="select" aria-label="Region" value={region ?? ""} onChange={(e) => pick(() => setRegion(REGIONS.find((r) => r.id === e.target.value)?.id ?? null))}>
              <option value="">World</option>
              {REGIONS.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
            <select className="select" aria-label="Hero" value={heroId ?? ""} onChange={(e) => pick(() => setHeroId(e.target.value ? Number(e.target.value) : null))}>
              <option value="">All heroes</option>
              {(heroes.data ?? []).map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </>
        }
      />
      {counts.error && !counts.data && <ErrorNote error={counts.error} prefix="Your place could not be loaded. " />}
      {counts.data && (
        <section className="card standing-card">
          <div className="standing-own" title={own.standing ? standingTitle(own.standing) : undefined}>
            <h2>{own.standing ? topText(own.standing) : ownLoading ? "…" : ownUnknown ? "Your rank" : "Unranked"}</h2>
            <span className="muted num">
              {own.standing
                ? `${placeText(own.standing)} of ${count(own.standing.total)}`
                : ownLoading
                  ? "Loading"
                  : ownUnknown ?? "No ranked match this season"}
            </span>
          </div>
          <RankSpread counts={counts.data} own={own.standing ? (ownRank.data?.badge ?? null) : null} ranks={ranks.data} />
        </section>
      )}
      {totalsError && <ErrorNote error={totalsError} prefix="Some stats could not be loaded. " />}
      {outdated && <Note plain>{errorText(outdated.error)}</Note>}
      <Panel flush>
        {error ? (
          <ErrorNote error={error} prefix="The leaderboard could not be loaded and is tried again by itself. " />
        ) : pending ? (
          <Skeleton rows={10} height={34} />
        ) : listed.length === 0 ? (
          <Empty>No players here yet.</Empty>
        ) : (
          <table className="table-tight board-table">
            <thead>
              <tr>
                {head("place", "#", heroId == null ? `By rank points, with a ranked match in the last ${BOARD_DAYS} days` : `By rank points, with ${MIN_HERO_MATCHES}+ ranked matches on the hero in ${BOARD_DAYS} days`, "n place")}
                <th>Player</th>
                <th title="Rank, and the points since its start">Rank</th>
                {head("matches", "Matches", "Ranked matches this season")}
                {head("winRate", "Win rate", "Sorts by win rate, few matches count less")}
                {head("kda", "KDA", "Kills and assists per death")}
                {head("souls", "Souls/min", "Souls per minute")}
                {head("damage", "Dmg/min", "Damage to players per minute", "n board-damage")}
                {heroId == null && <th className="board-heroes">Heroes</th>}
              </tr>
            </thead>
            <tbody>
              {ownRow && line(ownRow, true, true)}
              {rows.map((r) => line(r, r.accountId != null && r.accountId === ownAccountId))}
            </tbody>
          </table>
        )}
        {!pending && !error && all.length > shown && (
          <div className="more-row">
            <button type="button" className="more" onClick={() => setShown(shown + STEP)}>
              Show more
              <Icon name="chevron" size={15} />
            </button>
          </div>
        )}
      </Panel>
    </div>
  );
}
