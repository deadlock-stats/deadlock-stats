import { useMemo, useState } from "react";
import { PublishedBuildActions } from "./LoadBuild";
import { AbilityOrderGrid } from "./RecommendedBuild";
import { AbilityIcon, Empty, ErrorNote, Icon, ItemIcon, Panel, Skeleton, WinRate } from "./ui";
import type { Hero, Item } from "../lib/api";
import { heroAbilities } from "../lib/abilityOrder";
import { indexById, useItems } from "../lib/assets";
import { useCommunityBuilds, type CommunityBuild, type CommunityBuildCategory } from "../lib/builds";
import { orderFromCurrencyChanges } from "../lib/buildOrder";
import { compact, timeAgo } from "../lib/format";

/** The game's own category names ("#Citadel_HeroBuilds_MidGame") as plain words. */
const CATEGORY_NAMES: Record<string, string> = {
  Lane: "Lane",
  EarlyGame: "Early game",
  MidGame: "Mid game",
  LateGame: "Late game",
};

function categoryName(name: string): string {
  const token = /^#Citadel_HeroBuilds_(\w+)$/.exec(name)?.[1];
  if (!token) return name || "Items";
  return CATEGORY_NAMES[token] ?? token.replace(/([a-z])([A-Z])/g, "$1 $2");
}

/**
 * The most successful published builds for one hero, all ranks or from Phantom up. Each
 * opens into the whole build: categories with the author's notes, imbue targets and the
 * skill order.
 */
export function PlayerBuilds({ hero, highElo }: { hero: Hero; highElo: boolean }) {
  const { builds, isPending, detailsPending, error } = useCommunityBuilds(hero.id, highElo);
  const items = useItems();
  const itemById = useMemo(() => indexById(items.data), [items.data]);
  const abilities = useMemo(() => heroAbilities(hero, items.data ?? []), [hero, items.data]);
  const [open, setOpen] = useState<number | null>(null);

  if (isPending) return <Skeleton rows={4} height={64} />;
  if (error) return <ErrorNote error={error} prefix="Builds could not be loaded. " />;
  if (builds.length === 0) {
    return <Empty>{highElo ? "No build has enough high elo matches yet." : "No build has enough matches yet."}</Empty>;
  }
  return (
    <Panel title={builds.length === 1 ? "1 build" : `${builds.length} builds`} flush>
      {builds.map((b, i) => (
        <div key={b.id} id={`build-${b.id}`} className={`community-build${open === b.id ? " open" : ""}`}>
          <div className="row between nowrap">
            <div className="row nowrap" style={{ gap: 10, minWidth: 0 }}>
              <span className="rank-num num">{i + 1}</span>
              <div className="stack tight" style={{ gap: 2, minWidth: 0 }}>
                <strong className="ellipsis">{b.name}</strong>
                <span className="small muted">
                  <WinRate rate={b.wins / b.matches} digits={1} /> · <span className="num">{compact(b.matches)}</span> matches ·{" "}
                  <span className="num">{compact(b.players)}</span> players · ID <span className="num">{b.id}</span>
                </span>
              </div>
            </div>
            <div className="row nowrap" style={{ gap: 6 }}>
              <PublishedBuildActions heroId={hero.id} build={b} />
              <button
                className={`btn tiny${open === b.id ? " primary" : ""}`}
                type="button"
                aria-expanded={open === b.id}
                onClick={() => setOpen(open === b.id ? null : b.id)}
              >
                <Icon name="chevron" size={13} />
                {open === b.id ? "Hide" : "Details"}
              </button>
            </div>
          </div>
          {open === b.id ? (
            <BuildDetail
              build={b}
              itemById={itemById}
              abilities={abilities}
              pending={detailsPending}
              onClose={() => {
                setOpen(null);
                document.getElementById(`build-${b.id}`)?.scrollIntoView({ block: "nearest" });
              }}
            />
          ) : (
            <div className="tiles-row">
              {b.itemIds
                .map((id) => itemById.get(id))
                .filter((it): it is Item => it?.type === "upgrade")
                .slice(0, 24)
                .map((it) => (
                  <ItemIcon key={it.id} item={it} size={26} />
                ))}
            </div>
          )}
        </div>
      ))}
    </Panel>
  );
}

function BuildDetail({
  build,
  itemById,
  abilities,
  pending,
  onClose,
}: {
  build: CommunityBuild;
  itemById: Map<number, Item>;
  abilities: Item[];
  pending: boolean;
  onClose: () => void;
}) {
  const order = useMemo(() => orderFromCurrencyChanges(build.abilityChanges, abilities), [build.abilityChanges, abilities]);
  const [longText, setLongText] = useState(false);
  if (build.error) return <ErrorNote error={build.error} prefix="This build could not be loaded. " />;
  if (!build.loaded) return pending ? <Skeleton rows={3} height={40} /> : <Empty>No details for this build.</Empty>;
  const withItems = build.categories.filter((c) => c.mods.some((m) => itemById.get(m.itemId)?.type === "upgrade"));
  // Categories without items are the author's notes ("How to play", ...).
  const notes = build.categories.filter((c) => !withItems.includes(c) && (c.description || c.name));
  const facts = [
    build.version != null ? `Version ${build.version}` : null,
    build.updatedAt ? `updated ${timeAgo(build.updatedAt)}` : null,
    build.favorites ? `${compact(build.favorites)} favorites` : null,
  ].filter(Boolean);

  return (
    <div className="build-detail">
      {facts.length > 0 && <span className="small muted">{facts.join(" · ")}</span>}
      {build.description && (
        <div className="build-text">
          <p className={longText ? "" : "clamp"}>{build.description}</p>
          {build.description.length > 220 && (
            <button className="btn ghost tiny" type="button" onClick={() => setLongText(!longText)}>
              {longText ? "Show less" : "Show all"}
            </button>
          )}
        </div>
      )}

      <div className="stack tight">
        <span className="label">Skill order</span>
        {order ? (
          <AbilityOrderGrid order={order} footnote="Outline: unlock. Darker: upgrade 1 to 3." />
        ) : (
          <span className="small muted">This build sets no skill order.</span>
        )}
      </div>

      <div className="stack tight">
        <span className="label">Items</span>
        <div className="build-categories">
        {withItems.map((c, i) => (
          <Category key={i} category={c} itemById={itemById} />
        ))}
        </div>
      </div>

      {notes.length > 0 && (
        <div className="stack tight">
          {notes.map((c, i) => (
            <div key={i} className="build-note">
              {c.name && <strong className="small">{categoryName(c.name)}</strong>}
              {c.description && <p>{c.description}</p>}
            </div>
          ))}
        </div>
      )}

      <div className="row between">
        <span />
        <button className="btn tiny" type="button" onClick={onClose}>
          Hide details
        </button>
      </div>
    </div>
  );
}

function Category({ category, itemById }: { category: CommunityBuildCategory; itemById: Map<number, Item> }) {
  const mods = category.mods.filter((m) => itemById.get(m.itemId)?.type === "upgrade");
  return (
    <section className="build-category">
      <header>
        <strong>{categoryName(category.name)}</strong>
        {category.optional && <span className="tag">optional</span>}
      </header>
      {category.description && <p className="small muted">{category.description}</p>}
      <ul>
        {mods.map((m, i) => {
          const item = itemById.get(m.itemId);
          const imbue = m.imbueId != null ? itemById.get(m.imbueId) : undefined;
          return (
            <li key={`${m.itemId}-${i}`}>
              <ItemIcon item={item} size={30} />
              <div className="build-mod-text">
                <span className="item-name">{item?.name}</span>
                {imbue && (
                  <span className="item-stats inline">
                    on <AbilityIcon ability={imbue} size={16} /> {imbue.name}
                  </span>
                )}
                {m.annotation && <span className="build-annotation">{m.annotation}</span>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
