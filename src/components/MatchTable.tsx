import type { Hero, MatchEnd, MatchHistoryEntry, MatchInfo } from "../lib/api";
import { duration, timeAgo } from "../lib/format";
import { ownEnd } from "../lib/matchEnd";
import { endedEarly } from "../lib/matchLength";
import { modeOfHistory, type MatchModeKind } from "../lib/profileStats";
import { endGrade, type MatchGrade } from "../lib/strengths";
import { useHeroCurve } from "../lib/strengthsData";
import { GradeText } from "./PlayerGrade";
import { HeroIcon } from "./ui";

/** One line of the match list, from the API history or from the local log. */
export type MatchRow = {
  matchId: number;
  heroId: number | null;
  startTime: number;
  durationS: number | null;
  won: boolean | null;
  kills: number | null;
  deaths: number | null;
  assists: number | null;
  netWorth: number | null;
  mode: MatchModeKind | null;
  /** `pending` is only in the local log so far; `fresh` came from the match itself, before the history had it. */
  source: "history" | "fresh" | "pending";
  /** Local matches only: how often Deadlock Stats has reported it, and when it ended. */
  reports?: number;
  endedAt?: number;
  /** What the build loader read at the end; the match can be opened with it. */
  end?: MatchEnd | null;
};

/** Over so soon that it says nothing about the player. The log's own length of a pending match ends when the player leaves. */
export const isEarly = (m: MatchRow) => m.source !== "pending" && endedEarly(m.durationS, m.mode);

/** A match of the stored history as a row. */
export function fromHistory(m: MatchHistoryEntry): MatchRow {
  return {
    matchId: m.match_id,
    heroId: m.hero_id,
    startTime: m.start_time,
    durationS: m.match_duration_s,
    won: m.match_result === m.player_team,
    kills: m.player_kills,
    deaths: m.player_deaths,
    assists: m.player_assists,
    netWorth: m.net_worth,
    mode: modeOfHistory(m.match_mode, m.game_mode),
    source: "history",
  };
}

/** A match the history does not list yet, from its own details; null when the player is not in it. */
export function fromDetails(m: MatchInfo, accountId: number): MatchRow | null {
  const me = m.players.find((p) => p.account_id === accountId);
  if (!me) return null;
  return {
    matchId: m.match_id,
    heroId: me.hero_id,
    startTime: m.start_time,
    durationS: m.duration_s,
    won: m.winning_team === me.team,
    kills: me.kills,
    deaths: me.deaths,
    assists: me.assists,
    netWorth: me.net_worth,
    mode: modeOfHistory(m.match_mode, m.game_mode),
    source: "fresh",
  };
}

/** After a day without data a match is no longer being processed: Valve rarely hands it out later. */
const DAY_S = 24 * 60 * 60;

function pendingTitle(m: MatchRow): string {
  const tries = m.reports ?? 0;
  return tries ? `Not on deadlock-api.com yet · reported ${tries} ${tries === 1 ? "time" : "times"}` : "Not on deadlock-api.com yet";
}

/** What a match only the local log knows is called: it may still come, or it did not. */
export function PendingTag({ endedAt, title }: { endedAt: number; title?: string }) {
  const late = Date.now() / 1000 - endedAt > DAY_S;
  return (
    <span className="tag" title={title ?? "Not on deadlock-api.com yet"}>
      {late ? "Partial" : "Processing"}
    </span>
  );
}

/** What the values at the end promise, against the same minute at the rank. */
function EndGrade({ end, tier, rankName }: { end: MatchEnd; tier: number | null | undefined; rankName?: string }) {
  const own = ownEnd(end);
  const curve = useHeroCurve(own?.heroId ?? null, tier ?? null, tier !== undefined);
  const grade = endGrade(curve.data ?? [], end.clockS, own);
  return grade ? <GradeText grade={grade.grade} title={`So far better than ${grade.score} of 100 in ${rankName}`} /> : <span className="muted">–</span>;
}

/** A player's matches, newest first; a click opens one. */
export function MatchTable({
  rows,
  heroById,
  oneHero = false,
  grades: all,
  rankName,
  tier,
  onOpen,
}: {
  rows: MatchRow[];
  heroById: Map<number, Hero>;
  /** All rows are on the hero named above the table: only the picture, not the name again. */
  oneHero?: boolean;
  /** By match id, against the rank `rankName`; the column is left out where no listed match has one. */
  grades?: Map<number, MatchGrade>;
  rankName?: string;
  /** The rank behind `rankName`; undefined while it loads. */
  tier?: number | null;
  onOpen: (matchId: number) => void;
}) {
  const grades = all && rows.some((m) => all.has(m.matchId)) ? all : undefined;
  return (
    <table className="table-tight match-table">
      <thead>
        <tr>
          <th className="outcome" aria-label="Result" />
          <th>Hero</th>
          {grades && (
            <th className="grade-cell" title={`All six strengths in this match, against ${rankName}`}>
              Grade
            </th>
          )}
          <th className="n">K/D/A</th>
          <th className="n souls">Souls</th>
          <th className="n length">Length</th>
          <th className="n">When</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((m) => {
          const h = m.heroId != null ? heroById.get(m.heroId) : undefined;
          const pending = m.source === "pending";
          const closed = pending && !m.end;
          const early = isEarly(m);
          const outcome = m.won == null ? "open" : m.won ? "win" : "loss";
          const resultName = m.won == null ? "No result" : m.won ? "Win" : "Loss";
          const result = <span className="outcome-bar" role="img" aria-label={resultName} />;
          const grade = grades?.get(m.matchId);
          /** What opens the match from the keyboard: the hero in its row. */
          const opener = (content: React.ReactNode) =>
            closed ? (
              <span className="inline">{content}</span>
            ) : (
              <button type="button" className="link inline strong" data-match={m.matchId}>
                {content}
              </button>
            );
          return (
            <tr
              key={m.matchId}
              className={closed ? undefined : "clickable"}
              onClick={() => !closed && onOpen(m.matchId)}
              title={pending ? pendingTitle(m) : early ? `Over after ${duration(m.durationS ?? 0)}, most likely because someone left. Not in the stats.` : "Show details"}
            >
              <td className={`outcome ${outcome}`} title={resultName}>{result}</td>
              <td>
                {opener(
                  <>
                    <HeroIcon hero={h} />
                    {!oneHero && (h?.name ?? "Unknown hero")}
                    {early && <span className="tag">Early</span>}
                    {pending && m.end && <PendingTag endedAt={m.endedAt ?? m.startTime} title={pendingTitle(m)} />}
                  </>,
                )}
              </td>
              {grades && (
                <td className="grade-cell">
                  {pending && m.end && m.mode !== "brawl" ? (
                    <EndGrade end={m.end} tier={tier} rankName={rankName} />
                  ) : grade ? (
                    <GradeText grade={grade.grade} title={`Better than ${grade.score} of 100 matches in ${rankName}`} />
                  ) : (
                    <span className="muted">–</span>
                  )}
                </td>
              )}
              <td className="n">
                {m.kills != null ? (
                  `${m.kills}/${m.deaths}/${m.assists}`
                ) : (
                  <span className="muted">{Date.now() / 1000 - (m.endedAt ?? m.startTime) > DAY_S ? "No data" : "Processing"}</span>
                )}
              </td>
              <td className="n souls">{m.netWorth != null ? `${(m.netWorth / 1000).toFixed(1)}k` : "–"}</td>
              <td className="n length">{m.durationS ? duration(m.durationS) : "–"}</td>
              <td className="n muted">{timeAgo(m.startTime)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
