import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { z } from "zod";
import { parseAccountId } from "../lib/accountId";
import { ApiCallError, apiGet, query, steamProfileSchema, type Item } from "../lib/api";
import { shopItems, useHeroes, useItems } from "../lib/assets";
import { useDismiss } from "../lib/dismiss";
import { matchNames, PLAYER_POOL, rankPlayers } from "../lib/search";
import { ErrorNote, HeroIcon, Icon, ItemIcon, Skeleton } from "./ui";

/** This many heroes and this many items are listed. */
const NAMES = 4;
/** Many players share a name, so the list goes on below the fold. */
const PLAYERS = 25;
/** A pause in typing this long starts the player search: one answer is about 1 MB. */
const PAUSE_MS = 300;

type Hit = { key: string; group: "Heroes" | "Items" | "Players"; icon: ReactNode; text: string; note?: string; go: () => void };

/** Players by Steam name, looked up at deadlock-api.com. */
function usePlayerSearch(name: string) {
  return useQuery({
    queryKey: ["steam-search", name],
    enabled: name.length >= 2,
    queryFn: async () => {
      try {
        const found = await apiGet(
          `/v1/players/steam-search${query({ search_query: name, limit: PLAYER_POOL, min_matches_played_last_30d: 0 })}`,
          z.array(steamProfileSchema),
        );
        return rankPlayers(found, name, PLAYERS);
      } catch (error) {
        // The API answers "no profile found" with a 404: that is an empty result, not a failure.
        if (error instanceof ApiCallError && error.status === 404) return [];
        throw error;
      }
    },
  });
}

/** The search field in the title bar: heroes and items while typing, players on Enter or once no hero or item is left. Ctrl+K gets there from everywhere. */
export function Finder({ onHero, onItem, onPlayer }: { onHero: (id: number) => void; onItem: (item: Item) => void; onPlayer: (accountId: number) => void }) {
  const heroes = useHeroes();
  const items = useItems();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  /** The name players are looked up for; typing on goes back to heroes and items. */
  const [name, setName] = useState("");
  const players = usePlayerSearch(name);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "k") return;
      e.preventDefault();
      input.current?.focus();
      input.current?.select();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  const typed = text.trim();
  const shopList = useMemo(() => shopItems(items.data), [items.data]);
  const done = (go: () => void) => () => {
    setText("");
    setName("");
    setOpen(false);
    input.current?.blur();
    go();
  };

  const hits: Hit[] = [];
  let onlyPlayers = false;
  if (name) {
    for (const p of players.data ?? []) {
      const played = p.matches_played_last_30d ?? 0;
      hits.push({
        key: `player-${p.account_id}`,
        group: "Players",
        icon: p.avatar ? <img className="hero-icon" src={p.avatar} alt="" loading="lazy" decoding="async" /> : <span className="hero-icon" />,
        text: p.personaname ?? String(p.account_id),
        note: `${played} ${played === 1 ? "match" : "matches"} in 30 days`,
        go: done(() => onPlayer(p.account_id)),
      });
    }
  } else if (typed) {
    for (const h of matchNames(heroes.data ?? [], typed, NAMES)) {
      hits.push({ key: `hero-${h.id}`, group: "Heroes", icon: <HeroIcon hero={h} title="" />, text: h.name, go: done(() => onHero(h.id)) });
    }
    for (const i of matchNames(shopList, typed, NAMES)) {
      hits.push({ key: `item-${i.id}`, group: "Items", icon: <ItemIcon item={i} size={28} />, text: i.name ?? "", note: i.cost ? `${i.cost.toLocaleString("en-US")} souls` : undefined, go: done(() => onItem(i)) });
    }
    const id = parseAccountId(typed);
    if (id != null) hits.push({ key: "id", group: "Players", icon: <Icon name="profile" size={18} />, text: `Open account ${id}`, go: done(() => onPlayer(id)) });
    else if (typed.length >= 2 && !hits.length && !heroes.isPending && !items.isPending) onlyPlayers = true;
    else if (typed.length >= 2)
      hits.push({
        key: "steam",
        group: "Players",
        icon: <Icon name="search" size={18} />,
        text: `Search players for “${typed}”`,
        go: () => {
          setName(typed);
          setAt(0);
        },
      });
  }

  useEffect(() => {
    if (!onlyPlayers) return;
    const timer = window.setTimeout(() => setName(typed), PAUSE_MS);
    return () => window.clearTimeout(timer);
  }, [onlyPlayers, typed]);

  const active = Math.min(at, hits.length - 1);
  const shown = open && typed !== "";
  useDismiss(box, shown, close);

  useEffect(() => {
    if (shown) box.current?.querySelector(`#finder-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [shown, active]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setOpen(true);
      if (hits.length) setAt((active + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (!shown) setOpen(true);
      else if (onlyPlayers) setName(typed);
      else hits[active]?.go();
    } else if (e.key === "Escape") {
      e.stopPropagation();
      input.current?.blur();
    }
  };

  return (
    <div className="finder" ref={box} onBlur={(e) => !box.current?.contains(e.relatedTarget) && close()}>
      <Icon name="search" size={15} />
      <input
        ref={input}
        className="input"
        type="text"
        role="combobox"
        spellCheck={false}
        autoComplete="off"
        value={text}
        placeholder="Hero, item or player"
        aria-label="Search heroes, items and players"
        title="Also takes a Steam ID or profile link"
        aria-expanded={shown}
        aria-controls="finder-list"
        aria-activedescendant={shown && hits.length ? `finder-${active}` : undefined}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setText(e.target.value);
          if (e.target.value.trim() !== typed) setName("");
          setAt(0);
          setOpen(true);
        }}
        onKeyDown={onKey}
      />
      {!text && <kbd aria-hidden="true">Ctrl K</kbd>}
      {shown && (
        <div className="popup finder-list" id="finder-list" role="listbox" aria-label="Results">
          {hits.map((hit, i) => (
            <div key={hit.key} role="presentation">
              {hits[i - 1]?.group !== hit.group && <span className="label">{hit.group}</span>}
              <div
                id={`finder-${i}`}
                role="option"
                aria-selected={i === active}
                className="finder-hit"
                // Keeps the focus in the field, so the list does not close before the click lands.
                onPointerDown={(e) => e.preventDefault()}
                onPointerMove={() => i !== active && setAt(i)}
                onClick={hit.go}
              >
                {hit.icon}
                <span className="ellipsis">{hit.text}</span>
                {hit.key === "steam" ? <kbd>Enter</kbd> : hit.note && <span className="muted small num">{hit.note}</span>}
              </div>
            </div>
          ))}
          {(onlyPlayers || (name && players.isPending)) && <Skeleton rows={4} height={32} />}
          {name && players.error && <ErrorNote error={players.error} prefix="Search failed. " />}
          {name && players.data?.length === 0 && <p className="empty">No player found. Try a profile link.</p>}
          {hits.length === 0 && !name && !onlyPlayers && <p className="empty">No match.</p>}
        </div>
      )}
    </div>
  );
}
