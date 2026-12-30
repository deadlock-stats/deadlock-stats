import { useMemo, useState, type ReactNode } from "react";
import { useHeroById, useHeroes } from "../lib/assets";
import { filterHeroes, HeroGrid, HeroSearch, HeroSlots, toggleCapped } from "./HeroSearch";
import { HeroIcon } from "./ui";

/** Who the player is up against and plays with. Shared by the hero list and every hero's page. */
export type Teams = { enemyIds: number[]; allyIds: number[] };
export const NO_TEAMS: Teams = { enemyIds: [], allyIds: [] };

const MAX = { enemyIds: 6, allyIds: 5 } as const;
type Side = keyof Teams;

/**
 * One row with the enemies; the hero grid to pick them folds out below it. `rate` puts a number
 * beside each hero, `children` stand at the row's right end.
 */
export function TeamPicker({
  teams,
  onTeams,
  without,
  rate,
  children,
}: {
  teams: Teams;
  onTeams: (teams: Teams) => void;
  /** The hero whose page this is: on neither side. */
  without?: number;
  rate?: (side: Side, heroId: number) => ReactNode;
  children?: ReactNode;
}) {
  const heroes = useHeroes();
  const heroById = useHeroById();
  const [open, setOpen] = useState(false);
  const [side, setSide] = useState<Side>("enemyIds");
  const [search, setSearch] = useState("");
  const listed = useMemo(() => filterHeroes((heroes.data ?? []).filter((h) => h.id !== without), search), [heroes.data, without, search]);
  const { enemyIds, allyIds } = teams;
  const any = enemyIds.length + allyIds.length > 0;

  const remove = (from: Side, id: number) => onTeams({ ...teams, [from]: teams[from].filter((x) => x !== id) });
  const pick = (id: number) => {
    setSearch("");
    if (teams[side === "enemyIds" ? "allyIds" : "enemyIds"].includes(id)) return;
    onTeams({ ...teams, [side]: toggleCapped(teams[side], id, MAX[side]) });
  };
  const team = (of: Side) =>
    rate && !open && teams[of].length > 0 ? (
      <span className="against-list">
        {teams[of].map((id) => (
          <span key={id} className="against-hero">
            <HeroIcon hero={heroById.get(id)} size={26} />
            {rate(of, id)}
          </span>
        ))}
      </span>
    ) : (
      <HeroSlots
        ids={teams[of]}
        max={MAX[of]}
        heroById={heroById}
        size={30}
        label={of === "enemyIds" ? "Pick enemies" : "Pick your teammates"}
        onRemove={(id) => remove(of, id)}
        onPick={() => {
          setSide(of);
          setOpen(true);
        }}
      />
    );

  return (
    <section className="card against">
      <div className="against-row">
        <span className="label">Against</span>
        {team("enemyIds")}
        {(allyIds.length > 0 || (open && side === "allyIds")) && (
          <>
            <span className="label">With</span>
            {team("allyIds")}
          </>
        )}
        <button className={`btn tiny${any ? " ghost" : ""}`} type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Done" : any ? "Change" : "Pick enemies"}
        </button>
        {children && <span className="against-end">{children}</span>}
      </div>
      {open && (
        <div className="against-pick">
          <div className="row">
            <div className="tabs" role="tablist" aria-label="Team">
              <button type="button" role="tab" className="tab" aria-selected={side === "enemyIds"} onClick={() => setSide("enemyIds")}>
                Enemies <span className="num">{enemyIds.length}/{MAX.enemyIds}</span>
              </button>
              <button type="button" role="tab" className="tab" aria-selected={side === "allyIds"} onClick={() => setSide("allyIds")}>
                Your team <span className="num">{allyIds.length}/{MAX.allyIds}</span>
              </button>
            </div>
            <HeroSearch
              value={search}
              onChange={setSearch}
              onEnter={() => listed[0] && pick(listed[0].id)}
              placeholder={side === "enemyIds" ? "Type an enemy's hero" : "Type a teammate's hero"}
            />
            {any && (
              <button type="button" className="btn ghost tiny" onClick={() => onTeams(NO_TEAMS)}>
                Clear
              </button>
            )}
          </div>
          <HeroGrid
            heroes={listed}
            search={search}
            label={side === "enemyIds" ? "Pick enemies" : "Pick your teammates"}
            stateOf={(id) => (enemyIds.includes(id) ? "enemy" : allyIds.includes(id) ? "ally" : "")}
            onPick={pick}
          />
        </div>
      )}
    </section>
  );
}
