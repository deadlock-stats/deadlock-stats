import { useQuery } from "@tanstack/react-query";
import { useDeferredValue, useMemo, useState } from "react";
import { FilterMenu } from "../components/FilterMenu";
import { FEW_TIER_MATCHES, TierBoard, ViewSwitch, type TierId } from "../components/TierBoard";
import { buyTime, Delta, Empty, ErrorNote, HeroIcon, ItemIcon, PageHeader, Panel, Sample, Skeleton, WinRate } from "../components/ui";
import type { Hero, Item, ItemStatsRow } from "../lib/api";
import { shopItemIndex, useHeroById, useItems } from "../lib/assets";
import { itemStats } from "../lib/builds";
import { sumByItem, totalsBy } from "../lib/buildSelection";
import { filterParams, useHeroStats, type Filters } from "../lib/filters";
import { compact, count, percent, signedPoints, wilsonLower } from "../lib/format";
import { loadingError } from "../lib/retry";

const SLOTS = [
  { id: "all", label: "All" },
  { id: "weapon", label: "Weapon" },
  { id: "vitality", label: "Vitality" },
  { id: "spirit", label: "Spirit" },
] as const;
type Slot = (typeof SLOTS)[number]["id"];

const TIERS = [
  { id: 0, label: "All" },
  { id: 1, label: "800" },
  { id: 2, label: "1.6k" },
  { id: 3, label: "3.2k" },
  { id: 4, label: "6.4k" },
] as const;

type SortKey = "score" | "delta" | "pick" | "buy";

/**
 * Item tiers by the win rate against items of the same price. The plain win rate would put
 * every 6,400 soul item on top, since whoever affords one is often ahead already.
 */
const ITEM_TIERS: { id: TierId; min: number; hint: string }[] = [
  { id: "S", min: 0.025, hint: "+2.5 or more" },
  { id: "A", min: 0.01, hint: "+1" },
  { id: "B", min: 0, hint: "+0" },
  { id: "C", min: -0.01, hint: "−1" },
  { id: "D", min: -0.025, hint: "−2.5" },
  { id: "F", min: -Infinity, hint: "below" },
];

function itemTier(delta: number): TierId {
  return ITEM_TIERS.find((t) => delta >= t.min)?.id ?? "F";
}

type ItemRow = {
  item: Item;
  wins: number;
  matches: number;
  winRate: number;
  /** Lower bound of the win rate: small samples don't top the list by luck. */
  score: number;
  /** Win rate minus the average of items that cost the same. */
  delta: number;
  /** Null while the number of games is not known. */
  pickRate: number | null;
  avgBuyS: number | null;
  sellRate: number | null;
};

const tierRate = (t: { wins: number; matches: number } | undefined) => (t?.matches ? t.wins / t.matches : 0.5);

/** From this many purchases on an item is in the table. */
const MIN_ITEM_MATCHES = 200;
/** From this many purchases on a hero is in an item's detail. */
const MIN_HERO_MATCHES = 20;

/** Item win rates over all heroes, summed from the purchases per hero. */
function useItemTable(filters: Filters) {
  const items = useItems();
  const heroStats = useHeroStats(filters);
  const stats = useItemsByHero(filters);

  const rows = useMemo<ItemRow[]>(() => {
    const itemById = shopItemIndex(items.data);
    const known = sumByItem(stats.data ?? []).filter((r) => itemById.has(r.item_id) && r.matches >= MIN_ITEM_MATCHES);
    // Every player of every match once: the base for "bought in x% of games".
    const playerGames = (heroStats.data ?? []).reduce((sum, r) => sum + r.matches, 0);
    const tiers = totalsBy(known, (r) => itemById.get(r.item_id)?.item_tier ?? 0);
    return known.map((r) => {
      const item = itemById.get(r.item_id) as Item;
      const winRate = r.wins / r.matches;
      return {
        item,
        wins: r.wins,
        matches: r.matches,
        winRate,
        score: wilsonLower(r.wins, r.matches),
        delta: winRate - tierRate(tiers.get(item.item_tier ?? 0)),
        pickRate: playerGames ? r.matches / playerGames : null,
        avgBuyS: r.avg_buy_time_s ?? null,
        sellRate: r.sold != null ? r.sold / r.matches : null,
      };
    });
  }, [items.data, stats.data, heroStats.data]);

  return {
    rows,
    isPending: items.isPending || stats.isPending,
    error: loadingError(items, stats),
  };
}

/**
 * Every item split by the hero that bought it, down to a single purchase so the sums are right.
 * One answer serves the table and every item's detail: the API reads 700 MB for it.
 */
function useItemsByHero(filters: Filters) {
  return useQuery({
    queryKey: ["item-meta-heroes", filters],
    queryFn: () => itemStats({ ...filterParams(filters), bucket: "hero", min_matches: 1 }),
  });
}

/** All items as a tier list, one of them in detail beside it. `openItem` is the one to start on. */
export function ItemsPage({ openItem, filters, onFilters }: { openItem: number | null; filters: Filters; onFilters: (filters: Filters) => void }) {
  const heroById = useHeroById();
  const { rows, isPending, error } = useItemTable(filters);
  const [slot, setSlot] = useState<Slot>("all");
  const [tier, setTier] = useState<number>(0);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortKey>("score");
  const [selected, setSelected] = useState<number | null>(openItem);
  const [view, setView] = useState<"tiers" | "list">("tiers");
  // The list follows the search box a beat later, so typing stays smooth while ~150 rows re-render.
  const query = useDeferredValue(search);

  const shownRows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = rows.filter(
      (r) =>
        (slot === "all" || r.item.item_slot_type === slot) &&
        (tier === 0 || r.item.item_tier === tier) &&
        (!needle || (r.item.name ?? "").toLowerCase().includes(needle)),
    );
    const by: Record<SortKey, (r: ItemRow) => number> = {
      score: (r) => -r.score,
      delta: (r) => -r.delta,
      pick: (r) => -(r.pickRate ?? 0),
      buy: (r) => r.avgBuyS ?? Infinity,
    };
    return filtered.sort((a, b) => by[sort](a) - by[sort](b));
  }, [rows, slot, tier, query, sort]);

  // An item the filters hide gives way to the first one still listed.
  const shown = shownRows.find((r) => r.item.id === selected) ?? shownRows[0];

  const head = (key: SortKey, label: string, title: string) => (
    <th className="n" aria-sort={sort === key ? "descending" : undefined}>
      <button type="button" className={`sort${sort === key ? " active" : ""}`} onClick={() => setSort(key)} title={title}>
        {label}
      </button>
    </th>
  );

  return (
    <>
      <PageHeader
        title="Items"
        actions={<FilterMenu filters={filters} onChange={onFilters} />}
      />

      <div className="item-filters">
        <div className="tabs" role="tablist" aria-label="Item slot">
          {SLOTS.map((s) => (
            <button key={s.id} type="button" role="tab" className="tab" aria-selected={slot === s.id} onClick={() => setSlot(s.id)}>
              {s.label}
            </button>
          ))}
        </div>
        <div className="tabs" role="tablist" aria-label="Item price">
          {TIERS.map((t) => (
            <button key={t.id} type="button" role="tab" className="tab" aria-selected={tier === t.id} onClick={() => setTier(t.id)}>
              {t.label}
            </button>
          ))}
        </div>
        <input
          className="input item-search"
          type="search"
          placeholder="Search items"
          aria-label="Search items"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <div className="grid-even meta-grid items-grid">
        <Panel
          title={<span title="Win rate compared with items of the same price">Tier list</span>}
          aside={
            <>
              {shownRows.length > 0 && <span>{shownRows.length} items</span>}
              <ViewSwitch view={view} onView={setView} />
            </>
          }
          flush
        >
          {isPending ? (
            <Skeleton rows={10} height={30} />
          ) : error ? (
            <ErrorNote error={error} prefix="Item stats could not be loaded. " />
          ) : shownRows.length === 0 ? (
            <Empty>{rows.length ? "No item matches these filters." : "No matches. Widen the filters."}</Empty>
          ) : view === "tiers" ? (
            <TierBoard
              selected={shown?.item.id ?? null}
              onSelect={setSelected}
              tiers={ITEM_TIERS.map((t) => ({
                id: t.id,
                hint: t.hint,
                entries: shownRows
                  .filter((r) => itemTier(r.delta) === t.id)
                  .sort((a, b) => b.delta - a.delta)
                  .map((r) => ({
                    key: r.item.id,
                    label: `${r.item.name}: ${percent(r.winRate)} win rate, ${signedPoints(r.delta)} vs. same price, ${r.pickRate == null ? "" : `bought in ${percent(r.pickRate)} of games, `}${compact(r.matches)} purchases`,
                    icon: <ItemIcon item={r.item} size={38} />,
                    stat: <Delta value={r.delta} />,
                    few: r.matches < FEW_TIER_MATCHES,
                  })),
              }))}
            />
          ) : (
            <table className="item-table">
              <thead>
                <tr>
                  <th>Item</th>
                  {head("score", "Win rate", "Sorted by the lower bound of the win rate, so small samples don't top the list")}
                  {head("delta", "vs price", "Win rate compared with items of the same price")}
                  {head("pick", "Picked", "Share of players who bought it")}
                  <th className="n wide-only">
                    <button type="button" className={`sort${sort === "buy" ? " active" : ""}`} onClick={() => setSort("buy")} title="Average time of purchase, earliest first">
                      Bought at
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shownRows.map((r) => (
                  <tr
                    key={r.item.id}
                    className={`clickable${shown?.item.id === r.item.id ? " selected" : ""}`}
                    onClick={() => setSelected(r.item.id)}
                  >
                    <td>
                      <button type="button" className="link inline strong item-cell">
                        <ItemIcon item={r.item} size={28} />
                        <span className="item-name">{r.item.name}</span>
                      </button>
                    </td>
                    <td className="n strong">
                      <WinRate rate={r.winRate} digits={1} />
                    </td>
                    <td className="n">
                      <Delta value={r.delta} />
                    </td>
                    <td className="n">{r.pickRate == null ? "–" : percent(r.pickRate)}</td>
                    <td className="n muted wide-only">{buyTime(r.avgBuyS) || "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
        {shown && <ItemDetail row={shown} filters={filters} heroById={heroById} />}
      </div>
    </>
  );
}

type HeroRow = { hero: Hero; wins: number; matches: number; winRate: number; score: number; share: number };

function ItemDetail({ row, filters, heroById }: { row: ItemRow; filters: Filters; heroById: Map<number, Hero> }) {
  const byHero = useItemsByHero(filters);
  const heroStats = useHeroStats(filters);

  const heroRows = useMemo<HeroRow[]>(() => {
    const heroMatches = new Map((heroStats.data ?? []).map((r) => [r.hero_id, r.matches]));
    return (byHero.data ?? [])
      .filter((r: ItemStatsRow) => r.item_id === row.item.id && r.bucket != null && heroById.has(r.bucket) && r.matches >= MIN_HERO_MATCHES)
      .map((r) => ({
        hero: heroById.get(r.bucket as number) as Hero,
        wins: r.wins,
        matches: r.matches,
        winRate: r.wins / r.matches,
        score: wilsonLower(r.wins, r.matches),
        share: r.matches / (heroMatches.get(r.bucket as number) || r.matches),
      }));
  }, [byHero.data, heroStats.data, heroById, row.item.id]);

  // Small samples say little about a hero: rank only heroes with enough buys.
  const minMatches = Math.max(50, Math.round(row.matches / 400));
  const reliable = heroRows.filter((r) => r.matches >= minMatches);
  const mostBought = [...heroRows].sort((a, b) => b.share - a.share).slice(0, 6);
  const best = [...reliable].sort((a, b) => b.score - a.score).slice(0, 5);
  const worst = [...reliable].sort((a, b) => a.winRate - b.winRate).slice(0, 5);

  const line = (r: HeroRow, value: React.ReactNode) => (
    <div className="hero-line" key={r.hero.id}>
      <HeroIcon hero={r.hero} size={26} />
      <span className="ellipsis">{r.hero.name}</span>
      {value}
      <Sample n={r.matches} />
    </div>
  );

  return (
    <div className="stack">
      <Panel
        title={
          <span className="inline">
            <ItemIcon item={row.item} size={36} />
            <span>{row.item.name}</span>
          </span>
        }
        aside={
          <span className="small muted num">
            {row.item.cost ? `${count(row.item.cost)} souls` : ""}
            {row.item.item_slot_type ? ` · ${row.item.item_slot_type}` : ""}
          </span>
        }
      >
        <dl className="kv">
          <dt>Win rate</dt>
          <dd>
            <WinRate rate={row.winRate} digits={1} /> <span className="muted small">({<Delta value={row.delta} />} vs. same price)</span>
          </dd>
          <dt>Bought in</dt>
          <dd className="num">
            {row.pickRate != null && `${percent(row.pickRate)} of games · `}
            {compact(row.matches)} buys
          </dd>
          {row.avgBuyS != null && (
            <>
              <dt>Bought at</dt>
              <dd className="num">{buyTime(row.avgBuyS)} on average</dd>
            </>
          )}
          {row.sellRate != null && (
            <>
              <dt>Sold again</dt>
              <dd className="num">{percent(row.sellRate, 0)} of buys</dd>
            </>
          )}
        </dl>
      </Panel>

      <Panel title="Heroes">
        {byHero.isPending ? (
          <Skeleton rows={6} height={26} />
        ) : byHero.isLoadingError ? (
          <ErrorNote error={byHero.error} prefix="Hero split could not be loaded. " />
        ) : heroRows.length === 0 ? (
          <Empty>Not enough buys.</Empty>
        ) : (
          <div className="stack">
            <div className="stack tight">
              <span className="label">Bought most by</span>
              {mostBought.map((r) => line(r, <span className="num small">{percent(r.share, r.share < 0.01 ? 1 : 0)}</span>))}
            </div>
            <div className="stack tight">
              <span className="label" title={`Heroes with at least ${count(minMatches)} buys`}>Wins most on</span>
              {best.map((r) => line(r, <WinRate rate={r.winRate} digits={1} />))}
            </div>
            <div className="stack tight">
              <span className="label">Wins least on</span>
              {worst.map((r) => line(r, <WinRate rate={r.winRate} digits={1} />))}
            </div>
          </div>
        )}
      </Panel>
    </div>
  );
}
