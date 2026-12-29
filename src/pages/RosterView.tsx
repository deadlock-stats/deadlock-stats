import { useMemo } from "react";
import { PlayerTags } from "../components/PlayerTags";
import { FEW_GAMES, HeroIcon, HeroPortrait, Icon, RankBadge, SteamButton, WinRate } from "../components/ui";
import { call, type GameState, type LivePlayer, type LiveRoster, type PlayerHeroStats, type RosterPlayer } from "../lib/api";
import { rankLabel, useHeroById, useRanks } from "../lib/assets";
import { errorText, kda, wilsonLower } from "../lib/format";
import { expectedPlayers, useHistoryWith, useLiveBoard, useParties, useRosterMatches, useRosterStats, useRosterTags } from "../lib/live";
import { partiesTogether, partyLabel, partyTag, type Party } from "../lib/parties";
import type { PlayerTag } from "../lib/playerTags";
import { modeOfName } from "../lib/profileStats";
import { averageBadge } from "../lib/rankHistory";
import { openSeats, rosterPending, rosterTeams } from "../lib/roster";
import { richestEnemy, shortSouls } from "../lib/souls";

type Props = {
  game: GameState;
  live: LiveRoster | null;
  onOpenProfile?: (accountId: number) => void;
  compact?: boolean;
  /** The Live page lists the enemies above the own team. */
  enemiesFirst?: boolean;
};

type PlayerView = RosterPlayer & {
  /** What to show as the name, also while it loads or when Steam has none. */
  label: string;
  badge: number | null;
  onHero: PlayerHeroStats | undefined;
  total: { matches: number; wins: number };
  main: PlayerHeroStats | undefined;
  withMe: { matches: number; wins: number } | null;
  againstMe: { matches: number; wins: number } | null;
  /** Their hero is known, their stats are loaded, and there is no match on it. */
  newOnHero: boolean;
  tags: PlayerTag[];
  party: Party | undefined;
};

/** For seats and names that are still on their way. */
const LOADING = "Loading \u2026";

/** From here on the overlay's rows show level, K/D/A and souls instead of rank and win rate. */
const ROWS_LIVE_FROM_S = 180;

const score = (p: LivePlayer) => (p.kills == null || p.deaths == null || p.assists == null ? null : `${p.kills}/${p.deaths}/${p.assists}`);

/** Everyone's values right now, by hero and side; the richest enemy apart. */
function useLiveValues(myTeam: number | null) {
  const board = useLiveBoard();
  return useMemo(() => {
    const richest = richestEnemy(board);
    const of = (p: RosterPlayer): LivePlayer | undefined =>
      myTeam == null || p.heroId <= 0 ? undefined : board?.players.find((x) => x.heroId === p.heroId && (x.side === "enemy") === (p.team !== myTeam));
    return { clockS: board?.clockS ?? 0, of, richest };
  }, [board, myTeam]);
}

/** Players per team, or 0 where it can be any number (private lobbies, bots). */
const teamSize = (game: GameState) => (modeOfName(game.matchMode) === "other" ? 0 : expectedPlayers(game) / 2);

export function RosterStatus({ live, expected }: { live: LiveRoster | null; expected: number }) {
  const count = live?.roster?.players.length ?? 0;
  if (live?.roster?.complete) return null;
  let text: string;
  const noHero = live?.roster?.players.filter((p) => p.heroId <= 0).length ?? 0;
  const allFromGame = count >= expected && live?.roster?.source === "Hud" && noHero > 0;
  if (allFromGame) text = noHero === count ? "Heroes still missing." : `${noHero} ${noHero === 1 ? "hero" : "heroes"} still missing.`;
  else if (live?.loading) text = count ? `${count} of ${expected} players, loading …` : "Loading players …";
  else if (live?.error && !count) text = `Players not available${live.nextRetryS != null ? " yet" : ""}: ${errorText(live.error)}`;
  else if (live && live.attempts > 0 && live.nextRetryS == null) text = count ? `${count} of ${expected} players.` : "No players found.";
  else if (count) text = `${count} of ${expected} players so far.`;
  else text = "Waiting for players …";
  const failed = !!live?.error && !count;
  return (
    <div className={`note ${failed ? "error" : "info"}`} role="status">
      <Icon name={failed ? "alert" : "info"} size={15} />
      <span style={{ flex: 1 }}>
        {text}
        {live?.nextRetryS != null && !live.loading && <span className="muted"> Next try in ~{live.nextRetryS} s.</span>}
      </span>
      {!live?.loading && (
        <button className="btn tiny" type="button" onClick={() => call("refresh_live_roster").catch(() => {})}>
          <Icon name="refresh" size={13} />
          Load now
        </button>
      )}
    </div>
  );
}

/** Every player in the roster with rank, hero stats and shared history. */
function useRosterViews(game: GameState, live: LiveRoster | null) {
  const own = game.localAccountId;
  // Memoised, so the player views below are only rebuilt when the roster or its stats change.
  const { players, myTeam, order } = useMemo(() => rosterTeams(live, own), [live, own]);
  const { ranks: playerRanks, heroStats, names } = useRosterStats(players.map((p) => p.accountId));
  const settled = !!live?.roster?.complete || (!!live && !live.loading && live.nextRetryS == null);
  const recent = useRosterMatches(players.map((p) => p.accountId), settled);
  const tags = useRosterTags(recent.data);
  const parties = useParties(players, recent.data);
  const history = useHistoryWith(own);

  const views: PlayerView[] = useMemo(() => {
    const badgeOf = new Map((playerRanks.data ?? []).map((r) => [r.account_id, r.badge ?? null]));
    const mates = new Map((history.mates.data ?? []).map((m) => [m.mate_id, m]));
    const enemies = new Map((history.enemies.data ?? []).map((m) => [m.enemy_id, m]));
    const steamName = new Map((names.data ?? []).map((n) => [n.account_id, n.personaname ?? null]));
    const statsOf = new Map<number, PlayerHeroStats[]>();
    for (const s of heroStats.data ?? []) {
      const list = statsOf.get(s.account_id);
      if (list) list.push(s);
      else statsOf.set(s.account_id, [s]);
    }
    const labelOf = (p: RosterPlayer) => p.name ?? steamName.get(p.accountId) ?? (names.isPending ? LOADING : `Account ${p.accountId}`);
    const seat = new Map(players.map((p) => [p.accountId, { label: labelOf(p), heroId: p.heroId }]));
    return partiesTogether(players, parties).map((p) => {
      const party = parties.find((x) => x.members.includes(p.accountId));
      const all = statsOf.get(p.accountId) ?? [];
      const total = all.reduce((acc, s) => ({ matches: acc.matches + s.matches_played, wins: acc.wins + s.wins }), { matches: 0, wins: 0 });
      const mate = p.accountId !== own ? mates.get(p.accountId) : undefined;
      const enemy = p.accountId !== own ? enemies.get(p.accountId) : undefined;
      const onHero = all.find((s) => s.hero_id === p.heroId);
      return {
        ...p,
        label: labelOf(p),
        badge: badgeOf.get(p.accountId) ?? null,
        onHero,
        newOnHero: p.heroId > 0 && heroStats.data != null && !onHero,
        total,
        main: all.slice().sort((a, b) => b.matches_played - a.matches_played)[0],
        withMe: mate ? { matches: mate.matches_played, wins: mate.wins } : null,
        againstMe: enemy ? { matches: enemy.matches_played, wins: enemy.wins } : null,
        tags: [...(party ? [partyTag(party, p.accountId, (id) => seat.get(id))] : []), ...(tags.get(p.accountId) ?? [])],
        party,
      };
    });
  }, [players, playerRanks.data, heroStats.data, names.data, names.isPending, history.mates.data, history.enemies.data, own, tags, parties]);
  return { own, myTeam, order, views, parties };
}

/**
 * How dangerous an enemy is on the hero they play: the lower bound of their win rate on it,
 * so 60% over 200 games outranks 80% over 5. A player with no games on it sits at 45%.
 */
function threat(p: PlayerView): number {
  const s = p.onHero;
  return s && s.matches_played > 0 ? wilsonLower(s.wins, s.matches_played) : 0.45;
}

/**
 * The enemy team at a glance, most dangerous first: one ruled column per enemy with their
 * hero, rank and win rate on that hero. The answer to "who do I watch out for" in one look.
 */
export function EnemyLedger({ game, live, onOpenProfile }: { game: GameState; live: LiveRoster | null; onOpenProfile?: (accountId: number) => void }) {
  const { myTeam, views } = useRosterViews(game, live);
  const rankAssets = useRanks();
  const heroById = useHeroById();
  const now = useLiveValues(myTeam);
  const enemies = useMemo(
    () => (myTeam == null ? [] : views.filter((p) => p.team !== myTeam).sort((a, b) => threat(b) - threat(a))),
    [views, myTeam],
  );
  if (enemies.length === 0) return null;
  const seats = openSeats(live, myTeam === 0 ? 1 : 0, teamSize(game));
  const seatText = rosterPending(live) ? LOADING : "No data";
  return (
    <section className="card">
      <div className="card-head">
        <h2 title="Most dangerous first: win rate on their hero, weighted by games">Enemies</h2>
      </div>
      <ol className="ledger" aria-label="Enemy players, most dangerous first">
        {enemies.map((p) => {
          const hero = heroById.get(p.heroId);
          const games = p.onHero?.matches_played ?? 0;
          const strong = games >= 30 && threat(p) >= 0.5;
          const live = now.of(p);
          const mainHero = p.main && p.main.hero_id !== p.heroId ? heroById.get(p.main.hero_id) : undefined;
          const body = (
            <>
              <HeroPortrait hero={hero} height={64} />
              <span className="ledger-hero">{hero?.name ?? "Unknown hero"}</span>
              <span className="ledger-player ellipsis">{p.label}</span>
              <span className="ledger-wr">{p.onHero ? <WinRate rate={p.onHero.wins / games} tone={false} games={games} /> : <span className="muted">–</span>}</span>
              <span className="stat-label num">{games ? `${games} ${games === 1 ? "game" : "games"}` : p.newOnHero ? "first game" : "on hero"}</span>
              <span className="ledger-rank-badge">
                <RankBadge ranks={rankAssets.data} badge={p.badge} size={20} label />
              </span>
              {live?.souls != null && (
                <span className="ledger-now num" title={live === now.richest ? "The most souls of the enemy team" : undefined}>
                  <strong className={live === now.richest ? "richest" : undefined}>{shortSouls(live.souls)}</strong>
                  {score(live)}
                  {live.level != null && <span className="muted">lvl {live.level}</span>}
                </span>
              )}
              <span className="ledger-tags">
                {strong && <span className="tag danger">Strong on hero</span>}
                {(p.newOnHero || (games > 0 && games < FEW_GAMES)) && <span className="tag">New on hero</span>}
                {mainHero && (
                  <span className="tag" title={`Plays ${mainHero.name} most`}>
                    main <HeroIcon hero={mainHero} size={14} />
                  </span>
                )}
                {p.againstMe && <span className="tag">{p.againstMe.matches}× vs you</span>}
                <PlayerTags tags={p.tags.slice(0, 2)} heroById={heroById} foe />
              </span>
            </>
          );
          return (
            <li key={p.accountId} className={strong ? "ledger-cell danger" : "ledger-cell"}>
              {onOpenProfile ? (
                <button type="button" className="ledger-open" onClick={() => onOpenProfile(p.accountId)} title="Open profile">
                  {body}
                </button>
              ) : (
                <div className="ledger-open">{body}</div>
              )}
            </li>
          );
        })}
        {Array.from({ length: seats }, (_, i) => (
          <li key={`seat-${i}`} className="ledger-cell">
            <div className="ledger-open">
              <HeroPortrait hero={undefined} height={64} />
              <span className="ledger-hero muted">{seatText}</span>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function RosterView({ game, live, onOpenProfile, compact, enemiesFirst }: Props) {
  const { own, myTeam, order, views, parties } = useRosterViews(game, live);
  const now = useLiveValues(myTeam);
  const rankAssets = useRanks();
  const heroById = useHeroById();

  if (views.length === 0) return null;
  const seatText = rosterPending(live) ? LOADING : "No data";

  /** A seat whose player is not known yet, as tall as a player. */
  const openSeat = (key: string) =>
    compact ? (
      <div key={key} className="player-compact open">
        <HeroIcon hero={undefined} size={22} />
        <span className="name muted">{seatText}</span>
      </div>
    ) : (
      <div key={key} className="player-row open">
        <HeroPortrait hero={undefined} height={56} />
        <div className="player-main">
          <span className="name muted">{seatText}</span>
        </div>
      </div>
    );

  const teamAverage = (team: PlayerView[]) => {
    // Every game counts once, so two lost games of a newcomer do not drag the whole team down.
    const games = team.reduce((a, p) => a + (p.onHero?.matches_played ?? 0), 0);
    const wins = team.reduce((a, p) => a + (p.onHero?.wins ?? 0), 0);
    return { avgBadge: averageBadge(team.map((p) => p.badge)), wr: games ? wins / games : null, games };
  };

  const known = (p: PlayerView) => {
    const tags: string[] = [];
    if (p.withMe) tags.push(`${p.withMe.matches}× with you`);
    if (p.againstMe) tags.push(`${p.againstMe.matches}× vs you`);
    return tags.length ? <span className="tag" title="From your match history">{tags.join(" · ")}</span> : null;
  };

  const fullRow = (p: PlayerView) => {
    const hero = heroById.get(p.heroId);
    const mainHero = p.main && p.main.hero_id !== p.heroId ? heroById.get(p.main.hero_id) : undefined;
    const isMe = p.accountId === own;
    const live = now.of(p);
    return (
      <div key={p.accountId} className={`player-row${isMe ? " me" : ""}`}>
        <HeroPortrait hero={hero} height={56} />
        <div className="player-main">
          <div className="row nowrap" style={{ gap: 6, minWidth: 0 }}>
            {onOpenProfile ? (
              <button type="button" className="link name" onClick={() => onOpenProfile(p.accountId)} title="Open profile">
                {p.label}
              </button>
            ) : (
              <span className="name">{p.label}</span>
            )}
            {isMe && <span className="tag accent">You</span>}
            {known(p)}
          </div>
          <div className="small muted inline">
            {hero?.name ?? "Unknown hero"}
            {mainHero && p.main && (
              <>
                <span>· main</span> <HeroIcon hero={mainHero} size={16} /> <span className="num">{p.main.matches_played}</span>
              </>
            )}
          </div>
          {p.tags.length > 0 && <PlayerTags tags={p.tags} heroById={heroById} foe={myTeam != null && p.team !== myTeam} />}
        </div>
        <div className="rank-cell">
          <RankBadge ranks={rankAssets.data} badge={p.badge} size={34} />
          <span className="stat-label">{rankLabel(rankAssets.data, p.badge)}</span>
        </div>
        <div className="stat">
          <span className="stat-value">{p.onHero ? <WinRate rate={p.onHero.wins / p.onHero.matches_played} games={p.onHero.matches_played} /> : <span className="muted">{p.newOnHero ? "new" : "–"}</span>}</span>
          <span className="stat-label">{p.onHero ? `${p.onHero.matches_played} on hero` : "on hero"}</span>
        </div>
        <div className="stat">
          <span className="stat-value">{p.onHero ? kda(p.onHero, 1) : "–"}</span>
          <span className="stat-label">KDA</span>
        </div>
        {live?.souls != null ? (
          <div className="stat live-now">
            <span className={`stat-value${live === now.richest ? " richest" : ""}`}>{shortSouls(live.souls)}</span>
            <span className="stat-label num">{score(live)}</span>
          </div>
        ) : <div className="stat total">
          <span className="stat-value">{p.total.matches ? <WinRate rate={p.total.wins / p.total.matches} games={p.total.matches} /> : "–"}</span>
          <span className="stat-label">{p.total.matches ? `${p.total.matches} total` : "total"}</span>
        </div>}
        <div className="player-actions">
          <SteamButton accountId={p.accountId} />
        </div>
      </div>
    );
  };

  const anyRank = views.some((p) => p.badge);
  /** A bracket joins the rows of a party: there is no room for its tag. */
  const partyEdge = (p: PlayerView) => {
    const members = p.party?.members;
    if (!members) return "";
    return ` party${members[0] === p.accountId ? " first" : ""}${members[members.length - 1] === p.accountId ? " last" : ""}`;
  };
  /** One line per player for the overlay; what does not fit is in the tooltip. */
  const compactRow = (p: PlayerView) => {
    const hero = heroById.get(p.heroId);
    const games = p.onHero?.matches_played ?? 0;
    const facts = [
      `${p.label}, ${hero?.name ?? "unknown hero"}`,
      p.onHero ? `${games} ${games === 1 ? "game" : "games"} on this hero, KDA ${kda(p.onHero, 1)}` : p.newOnHero ? "First game on this hero" : null,
      p.withMe && `${p.withMe.matches}× with you`,
      p.againstMe && `${p.againstMe.matches}× vs you`,
      ...p.tags.map((t) => t.reason.replace(/\.$/, "")),
    ];
    const live = now.clockS >= ROWS_LIVE_FROM_S ? now.of(p) : undefined;
    if (live?.souls != null) {
      return (
        <div key={p.accountId} className={`player-compact live num${p.accountId === own ? " me" : ""}`} title={facts.filter(Boolean).join("\n")}>
          <HeroIcon hero={hero} size={22} />
          <span className="muted compact-level">{live.level}</span>
          <span className="name">{p.label}</span>
          <span className="muted">{score(live)}</span>
          <span className={`compact-souls${live === now.richest ? " richest" : ""}`}>{shortSouls(live.souls)}</span>
        </div>
      );
    }
    const streak = p.tags.find((t) => t.id === "win-streak" || t.id === "losing-streak");
    return (
      <div key={p.accountId} className={`player-compact${p.accountId === own ? " me" : ""}${partyEdge(p)}`} title={facts.filter(Boolean).join("\n")}>
        <HeroIcon hero={hero} size={22} />
        {anyRank && (
          <span className="compact-rank">
            <RankBadge ranks={rankAssets.data} badge={p.badge} size={20} />
          </span>
        )}
        <span className="name">{p.label}</span>
        {streak && <span className={`compact-streak num ${streak.tone === "good" ? "good" : "bad"}`}>{streak.short}</span>}
        {p.onHero ? (
          <>
            <span className="num muted">{games}×</span>
            <span className="compact-rate">
              <WinRate rate={p.onHero.wins / games} games={games} />
            </span>
          </>
        ) : (
          p.newOnHero && <span className="muted">new</span>
        )}
      </div>
    );
  };

  const teams = enemiesFirst && myTeam != null ? order.slice().reverse() : order;
  return (
    <div className={compact ? "teams compact" : "teams"}>
      {teams.map((team) => {
        const members = views.filter((p) => p.team === team);
        // The richest first, once the rows are about souls.
        if (compact && now.clockS >= ROWS_LIVE_FROM_S) members.sort((a, b) => (now.of(b)?.souls ?? 0) - (now.of(a)?.souls ?? 0));
        const avg = teamAverage(members);
        const partyNames = parties.filter((x) => members.some((p) => p.accountId === x.members[0])).map((x) => partyLabel(x.members.length));
        const title = myTeam == null ? `Team ${team + 1}` : team === myTeam ? "Your team" : "Enemy team";
        const head = (
          <>
            <h2>{title}</h2>
            {compact && partyNames.length > 0 && <span className="compact-parties">{partyNames.join(" \u00b7 ")}</span>}
            <span className="team-avg">
              {avg.avgBadge != null && (
                <>
                  avg <RankBadge ranks={rankAssets.data} badge={avg.avgBadge} size={compact ? 18 : 22} label={!compact} />
                </>
              )}
              {!compact && avg.wr != null && (
                <>
                  {avg.avgBadge != null && "·"} on their heroes <WinRate rate={avg.wr} games={avg.games} />
                </>
              )}
            </span>
          </>
        );
        return (
          <div key={team} className={`${compact ? "" : "card "}team team-t${team}`}>
            <div className="team-head">{head}</div>
            {members.map(compact ? compactRow : fullRow)}
            {Array.from({ length: openSeats(live, team, teamSize(game)) }, (_, i) => openSeat(`seat-${i}`))}
          </div>
        );
      })}
    </div>
  );
}
