import { useEffect, useRef, useState } from "react";
import { call, type GameState, type RecommendedBuildRecord } from "../lib/api";
import { BUILD_SECTIONS } from "../lib/buildSelection";
import { useCurrentHero } from "../lib/assets";
import { defaultFilters } from "../lib/filters";
import { useMatchTeams } from "../lib/enemies";
import { isMatchPhase } from "../lib/live";
import { ownBuildId, useGameBuildCode } from "../lib/gameBuild";

/** How long to wait for the enemy team before the build goes out without counters. */
const TEAM_WAIT_MS = 90_000;

/**
 * Hands the live build to the build loader mod: in a match the Rust side keeps it once the enemy
 * team is known (the mod reads it from the game's top bar at match start; without it the live
 * broadcast names it later, or the build goes out without counters after TEAM_WAIT_MS), and puts it
 * on the clipboard for a moment when the mod asks for it (see `autoload.rs`). The Rust side also
 * keeps which items it was, for the match details.
 * Renders nothing.
 */
export function AutoLoadBuild({ game }: { game: GameState | null }) {
  const teams = useMatchTeams(game);
  const hero = useCurrentHero(game);
  if (!isMatchPhase(game) || !hero) return null;
  return <MatchBuild key={game.matchId} matchId={game.matchId} heroId={hero.id} enemyIds={teams.enemies} teamComplete={teams.complete} />;
}

type BuildProps = { matchId: number; heroId: number; enemyIds: number[] };

function MatchBuild({ teamComplete, ...build }: BuildProps & { teamComplete: boolean }) {
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setWaited(true), TEAM_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, []);
  if (!teamComplete && !waited) return null;
  // A new team (the roster filled in) means a new build; the older one is replaced.
  return <Offer key={build.enemyIds.join(",")} {...build} />;
}

function Offer({ matchId, heroId, enemyIds }: BuildProps) {
  const { build, code, countersPending, countersError } = useGameBuildCode(heroId, enemyIds, defaultFilters);
  const sent = useRef<"no" | "without counters" | "whole">("no");

  useEffect(() => {
    if (!build || !code || countersPending) return;
    // Counters that failed to load are asked for again; once they are there, the whole build replaces this one.
    const now = countersError ? "without counters" : "whole";
    const before = sent.current;
    if (before === "whole" || before === now) return;
    sent.current = now;
    const record: Omit<RecommendedBuildRecord, "accountId" | "loaded"> = {
      matchId,
      heroId,
      enemyIds,
      sections: BUILD_SECTIONS.map(({ id }) => ({ id, items: build[id].map((e) => e.item.id) })),
    };
    call("offer_live_build", { id: ownBuildId(heroId, enemyIds, defaultFilters), text: code, build: record }).catch(() => {
      sent.current = before;
    });
  }, [build, code, countersPending, countersError, matchId, heroId, enemyIds]);

  return null;
}
