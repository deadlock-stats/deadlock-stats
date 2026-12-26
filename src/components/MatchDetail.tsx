import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiCallError, apiGet, call, matchMetadataSchema, query, type Hero, type Item, type RecommendedBuildRecord } from "../lib/api";
import { useGameState, useLocalMatches, useSteamProfiles } from "../lib/live";
import { rankNameOf, shopItemIndex, useItems, useRanks } from "../lib/assets";
import { BUILD_SECTIONS, PHASES } from "../lib/buildSelection";
import { followedBuild, followedCount } from "../lib/followedBuild";
import { compact, count, duration, timeAgo } from "../lib/format";
import {
  damageBySource,
  deaths,
  flipOutcome,
  laneResults,
  playerSummary,
  purchases,
  soulsLead,
  type DamageMatrix,
  type DetailPlayer,
  type LaneOutcome,
  type LeadPoint,
  type Purchase,
} from "../lib/matchDetail";
import { isBrawl } from "../lib/matchEnd";
import { LANE_END_S } from "../lib/phases";
import { shortSouls } from "../lib/souls";
import { useMatchRanking } from "../lib/strengthsData";
import { MapReplay } from "./MapReplay";
import { MatchPreview } from "./MatchPreview";
import { MatchReview } from "./MatchReview";
import { PendingTag } from "./MatchTable";
import { GradeText } from "./PlayerGrade";
import { SoulsLead } from "./SoulsLead";
import { AbilityIcon, ErrorNote, HeroIcon, Icon, ItemIcon, Panel, Skeleton } from "./ui";

/**
 * One match: everyone's place, what went well and badly, the souls lead and the lanes; the replay on
 * the map; one player's numbers, purchases and deaths. The match itself is a single request.
 */
type Tab = "match" | "replay" | "players";
const TABS: [Tab, string][] = [
  ["match", "Match"],
  ["replay", "Map replay"],
  ["players", "Players"],
];

export function MatchDetail({
  matchId,
  heroById,
  highlight,
  replayAt,
  onClose,
  onSelect,
}: {
  matchId: number;
  heroById: Map<number, Hero>;
  highlight: number;
  /** Opens on the map replay at this second. */
  replayAt?: number;
  onClose: () => void;
  onSelect: (id: number) => void;
}) {
  const items = useItems();
  const itemById = shopItemIndex(items.data);
  const itemByClass = useMemo(() => new Map((items.data ?? []).map((i) => [(i.class_name ?? "").toLowerCase(), i])), [items.data]);
  const meta = useQuery({
    queryKey: ["match-metadata", matchId],
    // Without the Steam fallback: opening a match must not use the API's scarce Steam budget.
    queryFn: () => apiGet(`/v1/matches/${matchId}/metadata${query({ disable_steam: "true" })}`, matchMetadataSchema),
    staleTime: Infinity,
  });
  const recommended = useQuery({
    queryKey: ["recommended-build", matchId],
    queryFn: () => call<RecommendedBuildRecord | null>("recommended_build", { matchId }),
  });
  const players = useMemo(() => meta.data?.match_info.players ?? [], [meta.data]);
  const names = useSteamProfiles(players.map((p) => p.account_id));
  const nameOf = new Map((names.data ?? []).map((p) => [p.account_id, p.personaname ?? null]));
  const info = meta.data?.match_info;
  const local = useLocalMatches().find((m) => m.matchId === matchId);
  const preview = !info && local?.end ? { match: local, end: local.end } : null;
  const [focusId, setFocusId] = useState(highlight);
  const [tab, setTab] = useState<Tab>(replayAt != null ? "replay" : "match");
  const [watchAt, setWatchAt] = useState(replayAt);
  const focus = players.find((p) => p.account_id === focusId) ?? players.find((p) => p.account_id === highlight) ?? players[0];

  const ranking = useMatchRanking(info ?? null, highlight);
  const ranks = useRanks();
  const lead = useMemo(() => soulsLead(players), [players]);
  const lanes = useMemo(() => laneResults(players), [players]);
  // Everything is told from the side of the player whose profile this is.
  const profilePlayer = players.find((p) => p.account_id === highlight);
  const ownDeaths = profilePlayer ? deaths(profilePlayer, players) : [];
  const homeTeam = profilePlayer?.team === 1 ? 1 : 0;
  const isMe = useGameState()?.localAccountId === highlight;
  const homeTitle = isMe ? "Your team" : `${nameOf.get(highlight) ?? "This player"}'s team`;
  const teamTitle = useCallback((team: number) => (team === homeTeam ? homeTitle : "Enemy team"), [homeTeam, homeTitle]);
  const homeLead = useMemo(() => (homeTeam === 0 ? lead : lead.map((p): LeadPoint => ({ ...p, souls: [p.souls[1], p.souls[0]], lead: -p.lead }))), [lead, homeTeam]);
  const label = (p: DetailPlayer) => nameOf.get(p.account_id) ?? heroById.get(p.hero_id)?.name ?? `Account ${p.account_id}`;

  /** Items held at the end, most expensive first; the scoreboard shows six of them. */
  const finalItems = (list: DetailPlayer["items"]) =>
    (list ?? [])
      .filter((i) => !i.sold_time_s && itemById.has(i.item_id))
      .map((i) => i.item_id)
      .sort((a, b) => (itemById.get(b)?.cost ?? 0) - (itemById.get(a)?.cost ?? 0));

  // The detail takes the place of the page it was opened from: start at its top, and let Escape close it.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const smooth = window.matchMedia("(prefers-reduced-motion: no-preference)").matches;
    root.current?.scrollIntoView({ block: "start", behavior: smooth ? "smooth" : "auto" });
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const against = (p: DetailPlayer) => `${heroById.get(p.hero_id)?.name ?? "hero"} matches in ${rankNameOf(ranks.data, ranking.tier)}`;
  const ownPlace = profilePlayer && ranking.places.get(profilePlayer.hero_id);
  const teams = [homeTeam, 1 - homeTeam];

  return (
    <div ref={root} className="match-detail">
      <header className="match-head">
        <h1 title={`Match ${matchId}`}>Match</h1>
        {info && (
          <span className="muted small num">
            {duration(info.duration_s)} · {timeAgo(info.start_time)}
          </span>
        )}
        {preview && (
          <>
            <span className="muted small num">
              {!isBrawl(preview.match) && `${duration(preview.end.clockS)} · `}
              {timeAgo(preview.match.startedAt ?? preview.match.endedAt)}
            </span>
            <PendingTag endedAt={preview.match.endedAt} title="Items, places, lanes and the map replay come with deadlock-api.com's data" />
          </>
        )}
        {info && (
          <div className="tabs" role="tablist" aria-label="Match">
            {TABS.map(([id, text]) => (
              <button key={id} type="button" role="tab" className="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
                {text}
              </button>
            ))}
          </div>
        )}
        <button className="btn ghost tiny" type="button" onClick={onClose}>
          <Icon name="close" size={13} />
          Back
        </button>
      </header>

      {preview && <MatchPreview match={preview.match} end={preview.end} accountId={highlight} heroById={heroById} onSelect={onSelect} />}

      {!info && !preview && (
        <Panel>
          {meta.isPending ? (
            <Skeleton rows={6} height={40} />
          ) : meta.error instanceof ApiCallError && meta.error.status === 404 ? (
            <p className="small muted">No details for this match. It can take a few hours after the end; for some matches they never come.</p>
          ) : (
            <ErrorNote error={meta.error} prefix="Details not available. " />
          )}
        </Panel>
      )}

      {info && tab === "match" && (
        <div className="list-side">
          <div className="match-teams">
            {teams.map((team) => {
              const members = players.filter((p) => p.team === team);
              return (
                <section key={team} className={`card team-t${team}`}>
                  <div className="team-head">
                    <h2>{teamTitle(team)}</h2>
                    <strong className="num" title="Kills">
                      {members.reduce((sum, p) => sum + p.kills, 0)}
                    </strong>
                    <span className={`result ${info.winning_team === team ? "win" : "loss"}`}>{info.winning_team === team ? "Win" : "Loss"}</span>
                  </div>
                  {members
                    .sort((a, b) => (ranking.places.get(a.hero_id)?.place ?? 99) - (ranking.places.get(b.hero_id)?.place ?? 99) || b.net_worth - a.net_worth)
                    .map((p) => {
                      const place = ranking.places.get(p.hero_id);
                      const placeTitle = place && `Place ${place.place} of ${ranking.places.size}. Better than ${place.score} of 100 ${against(p)}`;
                      return (
                        <div key={p.account_id} className={`scoreboard-row${p.account_id === highlight ? " me" : ""}`}>
                          <span className={`place num${place && place.place <= 3 ? " top" : ""}`} title={placeTitle}>
                            {place ? place.place : ranking.pending ? "…" : "–"}
                          </span>
                          <button
                            type="button"
                            className="hero-pick"
                            title={`Show ${label(p)}'s match`}
                            onClick={() => {
                              setFocusId(p.account_id);
                              setTab("players");
                            }}
                          >
                            <HeroIcon hero={heroById.get(p.hero_id)} size={28} />
                          </button>
                          <button type="button" className="link name" onClick={() => onSelect(p.account_id)}>
                            {nameOf.get(p.account_id) ?? `Account ${p.account_id}`}
                          </button>
                          <span className="scoreboard-items">
                            {finalItems(p.items)
                              .slice(0, 6)
                              .map((id, i) => (
                                <ItemIcon key={`${i}-${id}`} item={itemById.get(id)} size={22} />
                              ))}
                          </span>
                          <span>{place && <GradeText grade={place.grade} title={placeTitle} />}</span>
                          <span className="num">
                            {p.kills}/{p.deaths}/{p.assists}
                          </span>
                          <span className="num muted">{shortSouls(p.net_worth)}</span>
                        </div>
                      );
                    })}
                </section>
              );
            })}
          </div>
          <div className="list-side-column">
            {profilePlayer && (ownPlace || ranking.pending) && (
              <Panel title={isMe ? "Your match" : <span className="ellipsis">{label(profilePlayer)}</span>} className="match-review">
                {ownPlace ? (
                  <MatchReview
                    place={ownPlace}
                    of={ranking.places.size}
                    against={against(profilePlayer)}
                    laneDeathAt={ownDeaths.find((d) => d.time < LANE_END_S)?.time ?? null}
                    deathAt={ownDeaths[0]?.time ?? null}
                    onWatch={(time) => {
                      setFocusId(highlight);
                      setWatchAt(time);
                      setTab("replay");
                    }}
                  />
                ) : (
                  <Skeleton rows={5} height={26} />
                )}
              </Panel>
            )}
            {homeLead.length > 1 && <SoulsLead points={homeLead} homeTeam={homeTeam} homeName={teamTitle(homeTeam)} />}
            {lanes.length > 0 && (
              <Panel title={`Lanes at ${duration(LANE_END_S)}`}>
                {lanes.map((l) => {
                  const [own, other] = homeTeam === 0 ? ([0, 1] as const) : ([1, 0] as const);
                  const outcome = homeTeam === 0 ? l.outcome : flipOutcome(l.outcome);
                  return (
                    <div key={l.lane} className={`lane-row${profilePlayer?.assigned_lane === l.lane ? " mine" : ""}`} title={`${l.name} lane: ${compact(l.souls[own])} vs ${compact(l.souls[other])} souls`}>
                      <LaneHeroes ids={l.heroes[own]} heroById={heroById} />
                      <span className={`num ${outcomeTone(outcome)}`}>
                        {OUTCOME_LABEL[outcome]} {signedPercent(own === 0 ? l.lead : -l.lead)}
                      </span>
                      <LaneHeroes ids={l.heroes[other]} heroById={heroById} />
                    </div>
                  );
                })}
              </Panel>
            )}
          </div>
        </div>
      )}

      {info && tab === "replay" && (
        <Panel>
          <MapReplay
            key={matchId}
            match={info}
            players={players}
            heroById={heroById}
            homeTeam={homeTeam}
            teamTitle={teamTitle}
            nameOf={(heroId) => {
              const p = players.find((q) => q.hero_id === heroId);
              return p ? label(p) : "";
            }}
            focusSlot={focus?.player_slot ?? null}
            startAt={watchAt}
          />
        </Panel>
      )}

      {info && tab === "players" && (
        <Panel className="match-players">
          <div className="row" style={{ gap: 6 }}>
            {teams.flatMap((team) =>
              players
                .filter((p) => p.team === team)
                .map((p) => (
                  <button
                    key={p.account_id}
                    type="button"
                    className="hero-pick"
                    aria-pressed={p.account_id === focus?.account_id}
                    title={label(p)}
                    onClick={() => setFocusId(p.account_id)}
                  >
                    <HeroIcon hero={heroById.get(p.hero_id)} size={32} />
                  </button>
                )),
            )}
          </div>
          {focus && (
            <PlayerFocus
              player={focus}
              players={players}
              durationS={info.duration_s}
              name={label(focus)}
              heroById={heroById}
              itemById={itemById}
              itemByClass={itemByClass}
              matrix={info.damage_matrix}
              recommended={recommended.data?.accountId === focus.account_id && recommended.data.heroId === focus.hero_id ? recommended.data : null}
            />
          )}
        </Panel>
      )}
    </div>
  );
}

function LaneHeroes({ ids, heroById }: { ids: number[]; heroById: Map<number, Hero> }) {
  return (
    <span className="lane-heroes">
      {ids.map((h) => (
        <HeroIcon key={h} hero={heroById.get(h)} size={24} />
      ))}
    </span>
  );
}

const OUTCOME_LABEL: Record<LaneOutcome, string> = { stomp: "Stomp", won: "Won", even: "Even", lost: "Lost", stomped: "Stomped" };
const outcomeTone = (o: LaneOutcome) => (o === "stomp" || o === "won" ? "good" : o === "even" ? "muted" : "bad");
const signedPercent = (x: number) => {
  const percent = Math.round(Math.abs(x) * 100);
  return `${percent === 0 ? "" : x > 0 ? "+" : "−"}${percent}%`;
};

function PlayerFocus({
  player,
  players,
  durationS,
  name,
  heroById,
  itemById,
  itemByClass,
  matrix,
  recommended,
}: {
  player: DetailPlayer;
  players: DetailPlayer[];
  durationS: number;
  name: string;
  heroById: Map<number, Hero>;
  itemById: Map<number, Item>;
  itemByClass: Map<string, Item>;
  matrix: DamageMatrix | null | undefined;
  recommended: RecommendedBuildRecord | null;
}) {
  const sum = playerSummary(player, durationS);
  const bought = purchases(player, (id) => itemById.has(id));
  const died = deaths(player, players);
  const values: [string, string][] = [
    ["Souls / min", count(Math.round(sum.soulsPerMin))],
    ["Hero damage", sum.damage != null ? compact(sum.damage) : "–"],
    ["Damage taken", sum.damageTaken != null ? compact(sum.damageTaken) : "–"],
    ["Healing", sum.healing != null ? compact(sum.healing) : "–"],
    ["Accuracy", sum.accuracy != null ? `${(sum.accuracy * 100).toFixed(1)}%` : "–"],
    ["Last hits / denies", `${player.last_hits ?? "–"} / ${player.denies ?? "–"}`],
  ];
  return (
    <section className="player-focus">
      <div className="player-focus-head">
        <HeroIcon hero={heroById.get(player.hero_id)} size={28} />
        <h3>{name}</h3>
        <span className="small muted">{heroById.get(player.hero_id)?.name}</span>
      </div>
      <div className="hero-focus">
        {values.map(([label, value]) => (
          <div key={label} className="hero-focus-cell">
            <span className="num strong">{value}</span>
            <span className="small muted">{label}</span>
          </div>
        ))}
      </div>
      {bought.length > 0 && (
        <div>
          <h4 className="label">Purchases</h4>
          <div className="purchase-row">
            {bought.map((b, i) => (
              <div key={`${i}-${b.itemId}`} className={`purchase${b.sold != null ? " sold" : ""}`} title={b.sold != null ? `Sold at ${duration(b.sold)}` : undefined}>
                <ItemIcon item={itemById.get(b.itemId)} size={28} />
                <span className="num">{duration(b.time)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {recommended && <FollowedBuild record={recommended} bought={bought} durationS={durationS} itemById={itemById} itemByClass={itemByClass} />}
      <DamageSources matrix={matrix} player={player} players={players} itemByClass={itemByClass} />
      <div>
        <h4 className="label">Deaths</h4>
        {died.length === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>
            No deaths.
          </p>
        ) : (
          <div className="death-row">
            {died.map((d, i) => (
              <span key={i} className="death-chip">
                <span className="num">{duration(d.time)}</span>
                {d.killerHeroId != null ? <HeroIcon hero={heroById.get(d.killerHeroId)} size={18} /> : <span className="muted">?</span>}
                {d.timeToKill != null && <span className="num muted">{d.timeToKill.toFixed(1)} s</span>}
              </span>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/** The build recommended in this match, with the items that were bought. */
function FollowedBuild({
  record,
  bought,
  durationS,
  itemById,
  itemByClass,
}: {
  record: RecommendedBuildRecord;
  bought: Purchase[];
  durationS: number;
  itemById: Map<number, Item>;
  itemByClass: Map<string, Item>;
}) {
  const componentsOf = (id: number) =>
    (itemById.get(id)?.component_items ?? []).map((name) => itemByClass.get(name.toLowerCase())?.id).filter((x): x is number => x != null);
  const startOf = (id: string) => PHASES.find((p) => p.id === id)?.min ?? 0;
  const sections = followedBuild(record.sections, bought, durationS, componentsOf, startOf).filter((s) => s.items.length > 0);
  const core = followedCount(sections, ["lane", "mid", "late"]);
  const counters = followedCount(sections, ["counter"]);
  return (
    <div>
      <h4 className="label">Recommended build</h4>
      <p className="small muted followed-sum">
        <span>
          <strong className="num">
            {core.bought} of {core.total}
          </strong>{" "}
          core items bought
        </span>
        {counters.total > 0 && (
          <span>
            <strong className="num">
              {counters.bought} of {counters.total}
            </strong>{" "}
            counter items bought
          </span>
        )}
        <span>{record.loaded ? "Loaded into the game" : "Not loaded by the build loader"}</span>
      </p>
      <div className="followed-build">
        {sections.map((s) => (
          <div key={s.id}>
            <span className="small muted">
              {BUILD_SECTIONS.find((b) => b.id === s.id)?.label ?? s.id}{" "}
              <span className="num">{s.reached ? `${s.bought}/${s.items.length}` : "not reached"}</span>
            </span>
            <div className="purchase-row">
              {s.items.map((i) => {
                const upgrade = i.within != null ? itemById.get(i.within)?.name : null;
                return (
                  <div key={i.itemId} className={`purchase${i.time == null ? " missed" : ""}`} title={upgrade ? `Bought as part of ${upgrade}` : undefined}>
                    <ItemIcon item={itemById.get(i.itemId)} size={28} />
                    <span className="num">{i.time == null ? "–" : duration(i.time)}</span>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <p className="small muted" style={{ margin: "8px 0 0" }}>
        Times are when you bought the item, or something built from it.
      </p>
    </div>
  );
}

/** How many named sources the damage list shows; the rest add up to one line. */
const SOURCE_ROWS = 6;

/** "ability_nano_clustergrenade" → "Nano clustergrenade", for sources the item list does not name. */
function sourceLabel(name: string): string {
  const words = name.replace(/^(citadel_weapon_|citadel_ability_|ability_|upgrade_|modifier_)/, "").replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function sourceKind(item: Item | undefined, name: string): string {
  if (name.includes("melee") || item?.name === "Melee") return "Melee";
  if (item?.type === "weapon" || name.startsWith("citadel_weapon_")) return "Gun";
  if (item?.type === "upgrade" || name.startsWith("upgrade_")) return "Item";
  return "Ability";
}

/** Damage to enemy heroes by weapon, ability and item, as shares of the player's hero damage. */
function DamageSources({
  matrix,
  player,
  players,
  itemByClass,
}: {
  matrix: DamageMatrix | null | undefined;
  player: DetailPlayer;
  players: DetailPlayer[];
  itemByClass: Map<string, Item>;
}) {
  const breakdown = useMemo(() => damageBySource(matrix, player, players), [matrix, player, players]);
  if (!breakdown) return null;
  const shown = breakdown.sources.slice(0, SOURCE_ROWS);
  const rest = breakdown.total - shown.reduce((a, s) => a + s.damage, 0);
  const top = shown[0]?.damage ?? 1;
  return (
    <div>
      <h4 className="label">Damage to heroes by source</h4>
      <div className="damage-list">
        {shown.map((s) => {
          const item = itemByClass.get(s.name.toLowerCase());
          const kind = sourceKind(item, s.name);
          const label = kind === "Gun" ? `${item?.name ? `${item.name} (gun)` : "Gun"}` : kind === "Melee" ? "Melee" : (item?.name ?? sourceLabel(s.name));
          return (
            <div key={s.name} className="damage-row" title={s.crit ? `${compact(s.crit)} of it from crits (${Math.round((s.crit / s.damage) * 100)}%)` : undefined}>
              <span className="damage-icon">
                {item && kind === "Item" ? <ItemIcon item={item} size={22} /> : item?.image ? <AbilityIcon ability={item} size={22} /> : <span className="ability-icon" style={{ width: 22, height: 22 }} />}
              </span>
              <span className="ellipsis small">{label}</span>
              <span className="damage-bar" aria-hidden="true">
                <span style={{ width: `${(s.damage / top) * 100}%` }} />
              </span>
              <span className="num small" style={{ textAlign: "right" }}>
                {Math.round((s.damage / breakdown.total) * 100)}%
              </span>
              <span className="num small muted" style={{ textAlign: "right" }}>
                {compact(s.damage)}
              </span>
            </div>
          );
        })}
        {rest > breakdown.total * 0.005 && (
          <div className="damage-row rest">
            <span className="damage-icon" />
            <span className="small muted">Everything else</span>
            <span />
            <span className="num small muted" style={{ textAlign: "right" }}>
              {Math.round((rest / breakdown.total) * 100)}%
            </span>
            <span className="num small muted" style={{ textAlign: "right" }}>
              {compact(rest)}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
