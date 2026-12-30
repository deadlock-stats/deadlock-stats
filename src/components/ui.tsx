import type { ReactNode } from "react";
import type { Hero, Item, Rank } from "../lib/api";
import { call } from "../lib/api";
import { rankImage, rankLabel } from "../lib/assets";
import { compact, count, duration, errorText, percent } from "../lib/format";
import { healthText, needsHealthCheck, useApiHealth } from "../lib/health";

export function HeroIcon({ hero, size = 28, title }: { hero: Hero | undefined; size?: number; title?: string }) {
  const src = hero?.images.icon_image_small_webp ?? hero?.images.icon_image_small ?? undefined;
  return src ? (
    <img
      className="hero-icon"
      style={{ width: size, height: size }}
      src={src}
      alt={hero?.name ?? ""}
      title={title ?? hero?.name}
      loading="lazy"
      decoding="async"
    />
  ) : (
    <span className="hero-icon" style={{ width: size, height: size }} />
  );
}

/** Tall hero portrait as used in the in-game scoreboard. */
export function HeroPortrait({ hero, height = 52 }: { hero: Hero | undefined; height?: number }) {
  const src = hero?.images.icon_hero_card_webp ?? hero?.images.icon_hero_card ?? hero?.images.icon_image_small ?? undefined;
  return src ? (
    <img
      className="hero-portrait"
      style={{ height, width: Math.round(height * 0.78) }}
      src={src}
      alt={hero?.name ?? ""}
      title={hero?.name}
      loading="lazy"
      decoding="async"
    />
  ) : (
    <span className="hero-portrait" style={{ height, width: Math.round(height * 0.78) }} />
  );
}

export function ItemIcon({ item, size = 34, children }: { item: Item | undefined; size?: number; children?: ReactNode }) {
  const slot = item?.item_slot_type ?? "none";
  const title = item ? `${item.name ?? ""}${item.cost ? `, ${item.cost} souls` : ""}` : "";
  const art = item?.shop_image_webp ?? item?.shop_image;
  const src = art ?? item?.image;
  return (
    <span className={`item-tile slot-${slot}${art ? " art" : ""}`} style={{ width: size, height: size }} title={title}>
      {src && <img src={src} alt={item?.name ?? ""} loading="lazy" decoding="async" />}
      {children}
    </span>
  );
}

export function AbilityIcon({ ability, size = 28 }: { ability: Item; size?: number }) {
  return (
    <span className="ability-icon" style={{ width: size, height: size }} title={ability.name ?? ""}>
      {ability.image && <img src={ability.image} alt={ability.name ?? ""} loading="lazy" decoding="async" />}
    </span>
  );
}

/** The ability an item like Quicksilver Reload is usually bound to. */
export function ImbueLine({ target }: { target: { ability: Item; share: number } | undefined }) {
  if (!target) return null;
  return (
    <span className="item-stats imbue" title={`Imbue on ${target.ability.name ?? ""}: ${percent(target.share, 0)} of buyers pick it`}>
      on <AbilityIcon ability={target.ability} size={16} />
      <span className="imbue-name">{target.ability.name}</span>
      <span className="num sample">{percent(target.share, 0)}</span>
    </span>
  );
}

export function RankBadge({ ranks, badge, size = 26, label }: { ranks: Rank[] | undefined; badge: number | null | undefined; size?: number; label?: boolean }) {
  const src = rankImage(ranks, badge);
  const text = rankLabel(ranks, badge);
  return (
    <span className="inline" title={text}>
      {src && <img className="rank-icon" style={{ width: size, height: size }} src={src} alt="" decoding="async" />}
      {label && <span className={src ? "" : "muted"}>{text}</span>}
    </span>
  );
}

const ICONS = {
  live: "M4.9 19.1a10 10 0 0 1 0-14.2M19.1 4.9a10 10 0 0 1 0 14.2M7.8 16.2a6 6 0 0 1 0-8.4M16.2 7.8a6 6 0 0 1 0 8.4M12 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z",
  profile: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4.5 20a7.5 7.5 0 0 1 15 0",
  heroes: "M8 11a3.2 3.2 0 1 0 0-6.4A3.2 3.2 0 0 0 8 11ZM2.5 19a5.5 5.5 0 0 1 11 0M16 11a2.7 2.7 0 1 0 0-5.4M16.5 13.6a5 5 0 0 1 5 5.4",
  items: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  leaderboard: "M3 20h18M4.5 20v-6h5v6M9.5 20V6h5v14M14.5 20v-9h5v9",
  chevron: "M9 6l6 6-6 6",
  down: "M6 9l6 6 6-6",
  back: "M15 6l-6 6 6 6",
  settings:
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z",
  copy: "M9 9h10v11H9zM5 15V4h10",
  load: "M12 4v11M7.5 10.5L12 15l4.5-4.5M4 16v4h16v-4",
  check: "M5 12.5l4.5 4.5L19 7.5",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18",
  external: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  overlay: "M3 5h18v14H3zM13 11h6v6h-6z",
  play: "M8 5v14l11-7z",
  pause: "M9 5v14M15 5v14",
  recordings: "M3 6h12v12H3zM15 10.5l6-3.5v10l-6-3.5z",
  sound: "M4 9.5h4L13 5v14l-5-4.5H4zM16.5 9a4 4 0 0 1 0 6M19 6.5a7.8 7.8 0 0 1 0 11",
  muted: "M4 9.5h4L13 5v14l-5-4.5H4zM17 9.5l5 5M22 9.5l-5 5",
  next: "M6 6l7 6-7 6zM17 6v12",
  previous: "M18 6l-7 6 7 6zM7 6v12",
  map: "M3 6.5l6-2.5 6 2.5 6-2.5v13.5l-6 2.5-6-2.5-6 2.5zM9 4v13.5M15 6.5V20",
  swap: "M4 8h15M15 4l4 4-4 4M20 16H5M9 12l-4 4 4 4",
  folder: "M3 6h6l2 2.5h10V19H3z",
  trash: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5",
  fullscreen: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM20 20l-4-4",
  refresh: "M20 11a8 8 0 0 0-14.7-4.3L4 8M4 4v4h4M4 13a8 8 0 0 0 14.7 4.3L20 16M20 20v-4h-4",
  close: "M6 6l12 12M18 6L6 18",
  minimize: "M6 12h12",
  maximize: "M6.5 6.5h11v11h-11z",
  restore: "M9 9V6h9v9h-3M6 9h9v9H6z",
  pin: "M9 3h6l-1 6 3 3v2H7v-2l3-3zM12 14v7",
  alert: "M12 8v5M12 16.5v.5M10.3 3.9 2.4 17.5A2 2 0 0 0 4.1 20.5h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z",
  info: "M12 11v6M12 7.5v.5M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z",
} as const;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <path d={ICONS[name]} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** The app mark: a round badge with a watching eye, its iris a bar chart. Below 26 px without the split ring, which would blur. Same drawings as src-tauri/icons/source. */
export function LogoMark({ size = 28 }: { size?: number }) {
  return (
    <svg className="logo-mark" viewBox="0 0 100 100" width={size} height={size} fill="none" aria-hidden="true">
      <circle cx="50" cy="50" r="50" fill="var(--logo-ink)" />
      {size < 26 ? (
        <>
          <circle cx="50" cy="50" r="45" fill="var(--logo)" />
          <path d="M13 50C24.1 30.76 36.31 24 50 24S75.9 30.76 87 50C75.9 69.24 63.69 76 50 76S24.1 69.24 13 50z" fill="var(--logo-ink)" />
          <circle cx="50" cy="50" r="18.5" fill="var(--logo)" />
          <path d="M42 57v-5M50 57v-14M58 57v-9.5" stroke="var(--logo-ink)" strokeWidth="5.4" strokeLinecap="round" />
        </>
      ) : (
        <>
          <path d="M87.7 75.4A45.5 45.5 0 0 1 12.3 75.4M9.1 70A45.5 45.5 0 0 1 46.8 4.6M53.2 4.6A45.5 45.5 0 0 1 90.9 70" stroke="var(--logo)" strokeWidth="6" />
          <circle cx="50" cy="50" r="37" fill="var(--logo)" />
          <path d="M20 50C29 35.57 38.9 30.5 50 30.5S71 35.57 80 50C71 64.43 61.1 69.5 50 69.5S29 64.43 20 50z" fill="var(--logo-ink)" />
          <circle cx="50" cy="50" r="14" fill="var(--logo)" />
          <path d="M44 55v-4M50 55v-10M56 55v-7" stroke="var(--logo-ink)" strokeWidth="4.2" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="page-header">
      <div className="page-title">
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  );
}

/** A titled card. `flush` drops the body padding for full-bleed tables. */
export function Panel({
  title,
  aside,
  children,
  className = "",
  flush,
}: {
  title?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
  flush?: boolean;
}) {
  return (
    <section className={`card ${className}`}>
      {(title || aside) && (
        <div className="card-head">
          {title && <h2>{title}</h2>}
          {aside && <div className="card-aside">{aside}</div>}
        </div>
      )}
      <div className={flush ? "card-body flush" : "card-body"}>{children}</div>
    </section>
  );
}

export function Skeleton({ rows = 3, height = 34 }: { rows?: number; height?: number }) {
  return (
    <div className="skeleton" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <span key={i} style={{ height, width: `${100 - ((i * 17) % 35)}%` }} />
      ))}
    </div>
  );
}

/** A failed request. When the API or the connection may be at fault, says which of the two. */
export function ErrorNote({ error, prefix }: { error: unknown; prefix?: string }) {
  const health = useApiHealth(needsHealthCheck(error));
  const cause = healthText(health.data);
  return (
    <div className="note error" role="alert">
      <Icon name="alert" size={15} />
      <span>
        {prefix}
        {cause ?? errorText(error)}
        {cause && <span className="muted small"> ({errorText(error)})</span>}
      </span>
    </div>
  );
}

/** A notice. `plain` drops the box, for notices that sit inside a card. */
export function Note({ children, tone = "info", plain }: { children: ReactNode; tone?: "info" | "warn"; plain?: boolean }) {
  return (
    <div className={`note ${tone}${plain ? " plain" : ""}`}>
      <Icon name={tone === "warn" ? "alert" : "info"} size={15} />
      <div>{children}</div>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function SteamButton({ accountId }: { accountId: number }) {
  return (
    <button
      type="button"
      className="btn ghost tiny"
      title="Open the Steam profile in your browser"
      onClick={(e) => {
        e.stopPropagation();
        call("open_steam_profile", { accountId }).catch(() => {});
      }}
    >
      <Icon name="external" size={13} />
      Steam
    </button>
  );
}

/** Puts text on the clipboard through the Rust side (the overlay never has focus). Resolves to what went wrong, or null. */
export async function copyText(text: string): Promise<string | null> {
  try {
    await call("copy_text", { text });
    return null;
  } catch (e) {
    return errorText(e);
  }
}

/** One player's win rate over fewer games is mostly luck. */
export const FEW_GAMES = 10;

/** Within a point of 50% a win rate says nothing either way, so it stays uncoloured. */
const NEUTRAL_RATE = 0.01;
/** Deltas below half a point are noise. */
const NEUTRAL_DELTA = 0.005;

export function toneOf(value: number, neutral: number): "" | "good" | "bad" {
  return Math.abs(value) < neutral ? "" : value > 0 ? "good" : "bad";
}

/**
 * A win rate. With `games` it is greyed out while they are too few to mean much. `tone={false}` keeps it uncoloured where another number carries the decision,
 * such as the points above an item's usual win rate.
 */
export function WinRate({ rate, digits = 0, tone = true, games }: { rate: number | null | undefined; digits?: number; tone?: boolean; games?: number }) {
  if (rate == null || Number.isNaN(rate)) return <span className="muted">–</span>;
  const color = games != null && games < FEW_GAMES ? "muted" : tone ? toneOf(rate - 0.5, NEUTRAL_RATE) : "";
  return <span className={`num ${color}`}>{(rate * 100).toFixed(digits)}%</span>;
}

/** Sample size next to a rate, so a number never shows without its weight. */
export function Sample({ n, unit = "" }: { n: number; unit?: string }) {
  return (
    <span className="sample num" title={`${count(n)}${unit ? ` ${unit}` : ""}`}>
      {compact(n)}
      {unit && ` ${unit}`}
    </span>
  );
}

export function Delta({ value }: { value: number }) {
  const pp = value * 100;
  return (
    <span className={`num ${toneOf(value, NEUTRAL_DELTA)}`}>
      {pp >= 0 ? "+" : "−"}
      {Math.abs(pp).toFixed(1)}
    </span>
  );
}

export function buyTime(seconds: number | null | undefined): string {
  return seconds == null ? "" : `~${duration(seconds)}`;
}
