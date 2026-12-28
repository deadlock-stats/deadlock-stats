import { Fragment, useMemo, useState, type ReactNode } from "react";
import type { Hero } from "../lib/api";
import { shopItemIndex, useHeroById, useItems } from "../lib/assets";
import { buildCode, type GameBuild, type GameBuildCategory } from "../lib/buildCode";
import {
  abilityCurrencyChanges,
  useAbilityOrder,
  useClosestBuilds,
  useImbueTargets,
  useRecommendedBuild,
  type AbilityOrder,
  type ImbueTarget,
} from "../lib/builds";
import { BUILD_SECTIONS, hasItems, type BuildEntry, type RecommendedBuild } from "../lib/buildSelection";
import type { Filters } from "../lib/filters";
import { aboutMinutes, compact, percent, signedPoints } from "../lib/format";
import { AbilityIcon, buyTime, copyText, CopyIdButton, Delta, Empty, ErrorNote, HeroIcon, Icon, ImbueLine, ItemIcon, Sample, Skeleton, WinRate } from "./ui";

type Props = {
  heroId: number;
  enemyIds: number[];
  filters: Filters;
  heroById: Map<number, Hero>;
};

function Entry({ e, heroById, counter, imbue }: { e: BuildEntry; heroById: Map<number, Hero>; counter?: boolean; imbue?: ImbueTarget }) {
  const shown = e.against.slice(0, counter ? 3 : 2);
  return (
    <div className="build-item">
      <ItemIcon item={e.item} size={32} />
      <div className="build-item-text">
        <span className="item-name">{e.item.name}</span>
        <span className="item-stats">
          {counter ? <Delta value={e.delta} /> : <WinRate rate={e.winRate} digits={1} tone={false} />}
          {e.matches > 0 && <Sample n={e.matches} unit="buys" />}
        </span>
        {(shown.length > 0 || (!counter && (e.phase || e.avgBuyS != null))) && (
          <span className="item-stats">
            {!counter && (e.phase ? <span>{e.phase}</span> : e.avgBuyS != null && <span>{buyTime(e.avgBuyS)}</span>)}
            {shown.length > 0 && (
              <span className="inline" style={{ gap: 2 }} title={counter ? "Strong against" : "Also strong against these enemies"}>
                vs
                {shown.map((id) => (
                  <HeroIcon key={id} hero={heroById.get(id)} size={16} />
                ))}
              </span>
            )}
          </span>
        )}
        <ImbueLine target={imbue} />
      </div>
    </div>
  );
}

type SectionId = (typeof BUILD_SECTIONS)[number]["id"];
/** Five columns; the two small optional groups share the last one. */
const BUILD_COLUMNS: SectionId[][] = [["lane"], ["mid"], ["late"], ["counter"], ["ahead", "optional"]];

function SectionHead({ id }: { id: SectionId }) {
  const s = BUILD_SECTIONS.find((x) => x.id === id);
  return (
    <div className="col-head">
      <strong>{s?.label}</strong>
      <span>{s?.hint}</span>
    </div>
  );
}

/** The build for this hero against this enemy team, laid out like an in-game build. */
export function RecommendedBuildView({ heroId, enemyIds, filters, heroById }: Props) {
  const { build, error, countersPending, countersError } = useRecommendedBuild(heroId, enemyIds, filters);
  const { targets } = useImbueTargets(heroId, filters);
  if (error) return <ErrorNote error={error} prefix="Build could not be loaded. " />;
  if (!build)
    return (
      <div className="build-grid">
        {BUILD_COLUMNS.map((column) => (
          <div key={column.join()} className="build-col">
            {column.map((id) => (
              <SectionHead key={id} id={id} />
            ))}
            <Skeleton rows={5} height={40} />
          </div>
        ))}
      </div>
    );
  const empty = (id: SectionId) => {
    if (id === "counter")
      return enemyIds.length === 0
        ? "Needs the enemy team."
        : countersPending
          ? "Loading counters …"
          : countersError
            ? "Could not be loaded."
            : "Nothing stands out.";
    if (id === "ahead") return "Nothing stands out.";
    return "Not enough matches.";
  };
  return (
    <>
    <div className="build-grid">
      {BUILD_COLUMNS.map((column) => (
        <div key={column.join()} className={`build-col ${column.join(" ")}`}>
          {column.map((id) => (
            <section key={id} className={`build-section ${id}`}>
              <SectionHead id={id} />
              {build[id].map((e) => (
                <Entry key={e.item.id} e={e} heroById={heroById} counter={id === "counter"} imbue={targets.get(e.item.id)} />
              ))}
              {build[id].length === 0 && <span className="col-empty">{empty(id)}</span>}
            </section>
          ))}
        </div>
      ))}
    </div>
    <details className="why build-legend">
      <summary>How to read this</summary>
      <p>
        Win rate, purchases, average buy time. Lane and Mid game: a common item gives way to one that clearly helps more for the same price.
        Counter: points above the item's usual win rate. If ahead: strong when bought before 10 minutes.
      </p>
    </details>
    </>
  );
}


const winRate = (rate: number) => `${percent(rate)} WR`;
const minutes = (s: number | null) => (s == null ? null : aboutMinutes(s));
const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ");

/** The recommendation as an in-game build, with the numbers as item notes. */
export function toGameBuild(
  build: RecommendedBuild,
  hero: Hero,
  enemyIds: number[],
  heroById: Map<number, Hero>,
  abilityOrder?: AbilityOrder | null,
  imbue: Map<number, ImbueTarget> = new Map(),
): GameBuild {
  const mod = (e: BuildEntry, annotation: string) => ({ abilityId: e.item.id, annotation, imbueAbilityId: imbue.get(e.item.id)?.ability.id });
  const names = (ids: number[]) => ids.map((id) => heroById.get(id)?.name).filter(Boolean).join(", ");
  const core = (name: string, entries: BuildEntry[]): GameBuildCategory => ({
    name,
    width: 340,
    height: 284,
    mods: entries.map((e) => mod(e, join(minutes(e.avgBuyS), winRate(e.winRate), e.against.length ? `strong vs ${names(e.against)}` : null))),
  });
  const categories: GameBuildCategory[] = [
    core("#Citadel_HeroBuilds_Lane", build.lane),
    core("#Citadel_HeroBuilds_MidGame", build.mid),
    core("#Citadel_HeroBuilds_LateGame", build.late),
    {
      name: "Counter",
      width: 520,
      height: 164,
      mods: build.counter.map((e) =>
        mod(e, `${signedPoints(e.delta)} pts${e.against.length ? ` vs ${names(e.against)}` : ""}`),
      ),
    },
    {
      name: "If ahead",
      width: 520,
      height: 164,
      optional: true,
      mods: build.ahead.map((e) => mod(e, join("buy early with spare souls", minutes(e.avgBuyS), winRate(e.winRate)))),
    },
    {
      name: "Optional",
      width: 520,
      height: 164,
      optional: true,
      mods: build.optional.map((e) => mod(e, join(e.phase, winRate(e.winRate)))),
    },
  ].filter((c) => c.mods.length > 0);
  const enemyNames = names(enemyIds);
  return {
    heroId: hero.id,
    // Only the hero: the game keeps the first name when the build loader overwrites the build.
    name: `${hero.name} (Deadlock Stats)`,
    description: enemyNames
      ? `Made by Deadlock Stats against ${enemyNames}. Counter: items that win more often than usual against them.`
      : "Made by Deadlock Stats from recent match statistics.",
    categories,
    abilityOrder: abilityOrder ? abilityCurrencyChanges(abilityOrder) : undefined,
  };
}

/**
 * The recommended build as the text of the game's "paste build" button. `code` is null until
 * the build, ability order and imbue targets are loaded, and stays null when the hero has too few
 * matches for a build. Counter items may still be pending.
 */
export function useGameBuildCode(heroId: number, enemyIds: number[], filters: Filters) {
  const heroById = useHeroById();
  const { build, countersPending, countersError } = useRecommendedBuild(heroId, enemyIds, filters);
  const abilities = useAbilityOrder(heroId, filters);
  const imbue = useImbueTargets(heroId, filters);
  const hero = heroById.get(heroId);
  const ready = build != null && hasItems(build) && hero != null && !abilities.isPending && !imbue.isPending;
  const code = useMemo(
    () => (ready ? buildCode(toGameBuild(build, hero, enemyIds, heroById, abilities.order, imbue.targets)) : null),
    [ready, build, hero, enemyIds, heroById, abilities.order, imbue.targets],
  );
  return { build, code, countersPending, countersError };
}

/** Copies the build in the format of the game's own "paste build" button. */
export function CopyBuildButton({
  heroId,
  enemyIds,
  filters,
  iconOnly = false,
}: {
  heroId: number;
  enemyIds: number[];
  filters: Filters;
  /** For the overlay's title bar. */
  iconOnly?: boolean;
}) {
  const { code, countersPending } = useGameBuildCode(heroId, enemyIds, filters);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = code != null;
  const copy = async () => {
    if (!code) return;
    const failed = await copyText(code);
    setError(failed);
    setCopied(!failed);
    if (!failed) window.setTimeout(() => setCopied(false), 3000);
  };
  const icon = copied ? "check" : error ? "alert" : "copy";
  const hint = error ?? (countersPending ? "Counter items are still loading" : "Copies the build for the Paste button in Deadlock's build editor");
  if (iconOnly)
    return (
      <button className="icon-btn" type="button" disabled={!ready} onClick={copy} title={hint} aria-label="Copy build">
        <Icon name={icon} size={14} />
      </button>
    );
  return (
    <span className="inline">
      {error && <span className="small bad">{error}</span>}
      <button className={`btn primary copy-main${copied ? " done" : ""}`} type="button" disabled={!ready} onClick={copy} title={hint}>
        <Icon name={icon} size={16} />
        {copied ? "Copied" : error ? "Copy failed" : "Copy build"}
      </button>
    </span>
  );
}

/** How to get the copied build into the game, for players without the build loader. */
export function PasteSteps() {
  return (
    <details className="why">
      <summary>How to use it in game</summary>
      <p>
        Copy the build, then in the shop (B): <strong>Browse builds</strong> › <strong>Create new build</strong> › <strong>Paste</strong>. The
        in-game mod in Settings › Game does it for you.
      </p>
    </details>
  );
}

/** Published in-game builds closest to the recommendation, ready to pick by ID. */
export function ClosestBuilds({ heroId, enemyIds, filters }: Omit<Props, "heroById">) {
  const { build, error: buildError } = useRecommendedBuild(heroId, enemyIds, filters);
  const { closest, isPending, error } = useClosestBuilds(heroId, build);
  const items = useItems();
  const itemById = shopItemIndex(items.data);
  const wanted = useMemo(() => recommendedIds(build), [build]);

  return (
    <div className="stack">
      {buildError ? (
        <ErrorNote error={buildError} prefix="Build could not be loaded. " />
      ) : isPending || !build ? (
        <Skeleton rows={2} height={92} />
      ) : error ? (
        <ErrorNote error={error} prefix="Published builds could not be searched. " />
      ) : closest.length === 0 ? (
        <Empty>No published build comes close.</Empty>
      ) : (
        <div className="closest-grid">
        {closest.map((b, i) => (
          <div key={b.id} className={`closest-build${i === 0 ? " best" : ""}`}>
            <div className="row between nowrap">
              <div className="stack tight" style={{ gap: 2, minWidth: 0 }}>
                <span className="row nowrap" style={{ gap: 8, minWidth: 0 }}>
                  <strong className="ellipsis">{b.name}</strong>
                  <span className="tag accent">{Math.round(b.match * 100)}% match</span>
                </span>
                <span className="small muted">
                  ID <span className="num">{b.id}</span>
                  {b.winRate != null && (
                    <>
                      {" "}
                      · <WinRate rate={b.winRate} digits={1} /> in <span className="num">{compact(b.matches)}</span> matches
                    </>
                  )}
                  {b.weeklyFavorites ? ` · ${compact(b.weeklyFavorites)} favorites` : ""}
                </span>
              </div>
              <CopyIdButton id={b.id} label="Copy ID" />
            </div>
            <div className="closest-categories">
              {b.categories.slice(0, 6).map((c, ci) => (
                <div key={ci} className="closest-category">
                  <span className="small muted ellipsis">{c.name || `Group ${ci + 1}`}</span>
                  <div className="tiles-row">
                    {c.itemIds.map((id) => (
                      <span key={id} className={wanted.has(id) ? "" : "item-tile-dim"}>
                        <ItemIcon item={itemById.get(id)} size={24} />
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            {b.missing.length > 0 && (
              <div className="row small muted" style={{ gap: 4 }}>
                Missing:
                {b.missing.slice(0, 8).map((id) => (
                  <ItemIcon key={id} item={itemById.get(id)} size={20} />
                ))}
              </div>
            )}
          </div>
        ))}
        </div>
      )}
    </div>
  );
}

function recommendedIds(build: RecommendedBuild | null) {
  const ids = new Set<number>();
  if (!build) return ids;
  for (const s of BUILD_SECTIONS) for (const e of build[s.id]) ids.add(e.item.id);
  return ids;
}

/** Skill order as a grid: one row per ability, one column per ability point. */
export function AbilityOrderView({ heroId, filters }: { heroId: number; filters: Filters }) {
  const { order, isPending, error } = useAbilityOrder(heroId, filters);
  if (isPending) return <Skeleton rows={4} height={26} />;
  if (error) return <ErrorNote error={error} prefix="Skill order could not be loaded. " />;
  if (!order) return <Empty>Not enough matches for a skill order yet.</Empty>;
  return (
    <AbilityOrderGrid
      order={order}
      summary={
        <>
          <span className="num">{compact(order.matches)}</span> matches
        </>
      }
      footnote="The most common pick at each ability point. Outline: unlock. Darker: upgrade 1 to 3."
    />
  );
}

/** An ability order as a grid: one row per ability, one column per ability point. */
export function AbilityOrderGrid({ order, summary, footnote }: { order: AbilityOrder; summary?: ReactNode; footnote?: ReactNode }) {
  return (
    <div className="stack">
      <div className="skill-head">
        <div className="skill-chain">
          <span className="label">Max order</span>
          {order.maxOrder.map((a, i) => (
            <span key={a.id} className="inline">
              {i > 0 && <span className="muted">›</span>}
              <AbilityIcon ability={a} size={26} />
              <span className="strong small">{a.name}</span>
            </span>
          ))}
        </div>
        {summary && <span className="skill-result small muted">{summary}</span>}
      </div>
      <div className="skill-grid" style={{ gridTemplateColumns: `minmax(96px, 150px) repeat(${order.steps.length}, minmax(18px, 1fr))` }}>
          {order.abilities.map((a) => (
            <div key={a.id} className="skill-row">
              <span className="skill-name">
                <AbilityIcon ability={a} size={24} />
                <span className="small ellipsis">{a.name}</span>
              </span>
              {order.steps.map((s, i) => (
                <span
                  key={i}
                  className={`skill-cell${s.ability.id === a.id ? (s.level === 0 ? " unlock" : ` tier${s.level}`) : ""}`}
                  title={s.ability.id === a.id ? stepTitle(s, order.matches > 0) : undefined}
                >
                  {s.ability.id === a.id ? i + 1 : ""}
                </span>
              ))}
            </div>
          ))}
      </div>
      {footnote && (
        <details className="why">
          <summary>How to read this</summary>
          <p>{footnote}</p>
        </details>
      )}
    </div>
  );
}

function stepTitle(s: AbilityOrder["steps"][number], fromStats: boolean) {
  const parts = [
    s.level === 0 ? "Unlock" : `Upgrade ${s.level}`,
    s.pickShare != null ? `${Math.round(s.pickShare * 100)}% of players pick this here` : fromStats ? "finishes the abilities already started" : null,
    s.avgTimeS != null ? aboutMinutes(s.avgTimeS) : null,
  ];
  return parts.filter(Boolean).join(" · ");
}

/** The overlay's build, same as on the Live page: the three phases on the left, what depends on the match on the right. */
export function CompactBuild({ heroId, enemyIds, filters }: { heroId: number; enemyIds: number[]; filters: Filters }) {
  const { build, error } = useRecommendedBuild(heroId, enemyIds, filters);
  const { order } = useAbilityOrder(heroId, filters);
  if (!build) return <span className="muted small">{error ? "Build could not be loaded." : "Loading build …"}</span>;
  const row = (id: (typeof BUILD_SECTIONS)[number]["id"]) =>
    build[id].length > 0 && (
      <div key={id} className="compact-row">
        <span className="muted">{BUILD_SECTIONS.find((s) => s.id === id)?.short}</span>
        {build[id].map((e) => (
          <ItemIcon key={e.item.id} item={e.item} size={22} />
        ))}
      </div>
    );
  return (
    <div className="compact-build">
      <div>{(["lane", "mid", "late"] as const).map(row)}</div>
      <div>
        {(["counter", "ahead"] as const).map(row)}
        {order && (
          <div className="compact-row">
            <span className="muted">Skills</span>
            {order.maxOrder.map((a, i) => (
              <Fragment key={a.id}>
                {i > 0 && "›"}
                <AbilityIcon ability={a} size={22} />
              </Fragment>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
