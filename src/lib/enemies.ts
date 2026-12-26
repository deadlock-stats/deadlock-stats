import { useMemo, useRef } from "react";
import type { GameState } from "./api";
import { heroByName, useHeroes } from "./assets";
import { useLiveRoster, useModTeam } from "./live";
import { enemyTeam, rosterTeams } from "./roster";

export type MatchTeams = {
  enemies: number[];
  allies: number[];
  /** All enemies are known. */
  complete: boolean;
};

/**
 * The enemy heroes of the current match. The build loader mod reads them from the game's top
 * bar at match start; without the mod they come from the live broadcast, which starts later.
 */
export function useMatchTeams(game: GameState | null): MatchTeams {
  const live = useLiveRoster();
  const mod = useModTeam();
  const heroes = useHeroes();
  const next = useMemo(() => {
    const roster = rosterTeams(live, game?.localAccountId ?? null);
    const fromGame = (mod?.enemies ?? []).map((name) => heroByName(heroes.data, name)?.id).filter((id): id is number => id != null);
    if (fromGame.length > 0 && mod) {
      const enemies = [...enemyTeam(fromGame, roster.enemies)].sort((a, b) => a - b);
      return { enemies, allies: roster.allies, complete: enemies.length >= mod.total };
    }
    return { enemies: roster.enemies, allies: roster.allies, complete: !!live?.roster?.complete };
  }, [live, mod, heroes.data, game?.localAccountId]);
  // The roster is sent again on every load step and retry, mostly with the same players. Keeping
  // the old object then spares every build hook below a new build code and a render.
  const last = useRef(next);
  const prev = last.current;
  if (prev !== next && (prev.complete !== next.complete || !sameIds(prev.enemies, next.enemies) || !sameIds(prev.allies, next.allies))) {
    last.current = next;
  }
  return last.current;
}

function sameIds(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}
