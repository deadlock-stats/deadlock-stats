import type { Hero } from "../lib/api";
import { HeroIcon, Icon } from "./ui";

/** Heroes whose name contains the typed text, in the order given. */
export function filterHeroes(heroes: Hero[], search: string): Hero[] {
  const q = search.trim().toLowerCase();
  return q ? heroes.filter((h) => h.name.toLowerCase().includes(q)) : heroes;
}

/**
 * The text field above a hero grid: typing narrows the grid, Enter picks the first match,
 * Escape clears the text.
 */
export function HeroSearch({
  value,
  onChange,
  onEnter,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  onEnter: () => void;
  placeholder: string;
}) {
  return (
    <label className="search hero-search">
      <Icon name="search" size={15} />
      <input
        className="input"
        type="search"
        autoFocus
        value={value}
        placeholder={placeholder}
        aria-label="Filter heroes by name"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onEnter();
          if (e.key === "Escape" && value) {
            e.stopPropagation();
            onChange("");
          }
        }}
      />
    </label>
  );
}

/** Adds `id` to the list, or takes it out if it is there; a full list stays as it is. */
export function toggleCapped(list: number[], id: number, max: number): number[] {
  return list.includes(id) ? list.filter((x) => x !== id) : list.length >= max ? list : [...list, id];
}

/** A team's picked heroes as slots, empty slots up to `max`; a click on a hero takes it out, one on an empty slot is `onPick`. */
export function HeroSlots({
  ids,
  max,
  heroById,
  size,
  label,
  onRemove,
  onPick,
}: {
  ids: number[];
  max: number;
  heroById: Map<number, Hero>;
  size: number;
  /** What a click on an empty slot does. */
  label: string;
  onRemove: (id: number) => void;
  onPick: () => void;
}) {
  return (
    <div className="slots">
      {Array.from({ length: max }, (_, i) => {
        const id = ids[i];
        return id != null ? (
          <button key={i} type="button" className="slot filled" title={`Remove ${heroById.get(id)?.name ?? ""}`} onClick={() => onRemove(id)}>
            <HeroIcon hero={heroById.get(id)} size={size} title="" />
          </button>
        ) : (
          // One tab stop is enough: they all do the same.
          <button key={i} type="button" className="slot" title={label} aria-label={label} tabIndex={i === ids.length ? 0 : -1} style={{ width: size, height: size }} onClick={onPick} />
        );
      })}
    </div>
  );
}

/** The grid of heroes to pick from; `stateOf` marks a hero as yours, an enemy or an ally. */
export function HeroGrid({
  heroes,
  search,
  label,
  stateOf,
  onPick,
}: {
  heroes: Hero[];
  search: string;
  label: string;
  stateOf: (id: number) => "" | "enemy" | "ally";
  onPick: (id: number) => void;
}) {
  return (
    <div className="hero-grid" role="listbox" aria-label={label}>
      {heroes.length === 0 && <span className="muted small">No hero matches “{search}”.</span>}
      {heroes.map((h) => {
        const state = stateOf(h.id);
        return (
          <button
            key={h.id}
            type="button"
            role="option"
            className={`hero-pick ${state}`}
            title={h.name}
            aria-label={h.name}
            aria-selected={state !== ""}
            onClick={() => onPick(h.id)}
          >
            <HeroIcon hero={h} size={38} />
          </button>
        );
      })}
    </div>
  );
}
