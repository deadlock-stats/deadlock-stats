import { useQuery } from "@tanstack/react-query";
import { apiGet, playerRankSchema, type EndPlayer, type Hero, type LocalMatch, type MatchEnd } from "../lib/api";
import { badgeParts, rankNameOf, useRanks } from "../lib/assets";
import { useSteamProfiles } from "../lib/live";
import { endLead, endTeams, isBrawl, ownEnd, teamKills } from "../lib/matchEnd";
import { shortSouls } from "../lib/souls";
import { liveGrade, liveReadings, type LiveReading } from "../lib/strengths";
import { useHeroCurve } from "../lib/strengthsData";
import { GradeText } from "./PlayerGrade";
import { SoulsLead } from "./SoulsLead";
import { HeroIcon, Panel } from "./ui";

/** How the match stood when it ended, as the build loader read it, until deadlock-api.com has the rest. */
export function MatchPreview({
  match,
  end,
  accountId,
  heroById,
  onSelect,
}: {
  match: LocalMatch;
  end: MatchEnd;
  accountId: number;
  heroById: Map<number, Hero>;
  onSelect: (id: number) => void;
}) {
  const names = useSteamProfiles(end.players.flatMap((p) => p.accountId ?? []));
  const nameOf = new Map((names.data ?? []).map((p) => [p.account_id, p.personaname ?? null]));
  const teams = endTeams(end);
  const lead = isBrawl(match) ? [] : endLead(end);
  const row = (p: EndPlayer) => {
    const hero = heroById.get(p.heroId);
    const name = (p.accountId != null && nameOf.get(p.accountId)) || hero?.name || "Unknown hero";
    return (
      <div key={p.heroId} className={`scoreboard-row preview${p.side === "own" ? " me" : ""}`}>
        <HeroIcon hero={hero} size={28} />
        {p.accountId != null ? (
          <button type="button" className="link name" onClick={() => onSelect(p.accountId!)}>
            {name}
          </button>
        ) : (
          <span className="name">{name}</span>
        )}
        <span className="small muted num">{p.level != null && `lvl ${p.level}`}</span>
        <span className="num">{p.kills != null ? `${p.kills}/${p.deaths}/${p.assists}` : "–"}</span>
        <span className="num muted">{p.souls != null ? shortSouls(p.souls) : "–"}</span>
      </div>
    );
  };
  return (
    <div className="list-side">
      <div className="match-teams">
        {teams.map((team, i) => {
          const kills = teamKills(team);
          const won = end.won == null ? null : end.won === (i === 0);
          return (
            <section key={i} className={`card team-t${i}`}>
              <div className="team-head">
                <h2>{i === 0 ? "Your team" : "Enemy team"}</h2>
                {kills != null && (
                  <strong className="num" title="Kills">
                    {kills}
                  </strong>
                )}
                {won != null && <span className={`result ${won ? "win" : "loss"}`}>{won ? "Win" : "Loss"}</span>}
              </div>
              {team.map(row)}
            </section>
          );
        })}
      </div>
      <div className="list-side-column">
        {!isBrawl(match) && <OwnMatch end={end} accountId={accountId} heroById={heroById} />}
        {lead.length > 1 && <SoulsLead points={lead} homeTeam={0} homeName="Your team" />}
      </div>
    </div>
  );
}

function OwnMatch({ end, accountId, heroById }: { end: MatchEnd; accountId: number; heroById: Map<number, Hero> }) {
  const own = ownEnd(end);
  const rank = useQuery({ queryKey: ["rank", accountId], queryFn: () => apiGet(`/v1/players/${accountId}/rank`, playerRankSchema) });
  const ranks = useRanks();
  const tier = badgeParts(rank.data?.badge)?.tier || null;
  const curve = useHeroCurve(own?.heroId ?? null, tier, !rank.isPending);
  const grade = liveGrade(curve.data ?? [], end.clockS, own);
  const readings = liveReadings(curve.data ?? [], end.clockS, own);
  if (!grade || !readings) return null;
  const against = `${heroById.get(own?.heroId ?? 0)?.name ?? "hero"} players in ${rankNameOf(ranks.data, tier)}`;
  const line = (label: string, { value, usual, score }: LiveReading, show: (n: number) => string) => (
    <div className="review-line" title={`Better than ${Math.round(score)} of 100 ${against}`}>
      <span className="strong ellipsis">{label}</span>
      <span className="small muted num">
        {show(value)}
        <span className="usual">, usual {show(usual)}</span>
      </span>
      <span className="score num">{Math.round(score)}</span>
    </div>
  );
  const one = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
  return (
    <Panel title="Your match" className="match-review">
      <div className="review-place" title={`Better than ${grade.score} of 100 ${against}. Can change once the match is processed.`}>
        <GradeText grade={grade.grade} />
        <span className="small muted">so far, better than {grade.score}%</span>
      </div>
      {line("Souls", readings.souls, shortSouls)}
      {line("Kills + assists", readings.fights, one)}
      {line("Deaths", readings.deaths, one)}
    </Panel>
  );
}
