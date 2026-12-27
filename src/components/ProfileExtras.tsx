import type { Rank } from "../lib/api";
import { badgeParts, rankLabel } from "../lib/assets";
import { count } from "../lib/format";
import { ETERNUS_TIER, type RankProgress } from "../lib/profileStats";

function nextBadge(badge: number): number {
  const parts = badgeParts(badge);
  if (!parts) return badge;
  return parts.subrank >= 6 ? (parts.tier + 1) * 10 + 1 : badge + 1;
}

/** "640 / 1,000 · 2 wins" below a bar; the tooltip has the next rank, placement and demotion protection. */
export function RankPoints({ progress, badge, ranks }: { progress: RankProgress; badge: number; ranks: Rank[] | undefined }) {
  const { into, size, winsToNext, calibrationLeft, protectionLeft } = progress;
  const next = rankLabel(ranks, nextBadge(badge));
  const title = [
    `${count(into)} of ${count(size)} points to ${next}`,
    winsToNext != null && `About ${winsToNext} ${winsToNext === 1 ? "win" : "wins"} to go`,
    calibrationLeft > 0 && `${calibrationLeft} placement ${calibrationLeft === 1 ? "match" : "matches"} left`,
    protectionLeft > 0 && `Protected for ${protectionLeft} ${protectionLeft === 1 ? "loss" : "losses"}`,
  ].filter(Boolean);
  return (
    <div className="rank-points" title={title.join("\n")}>
      <div className="rank-points-bar" role="img" aria-label={title[0] || undefined}>
        <span style={{ width: `${Math.max(2, (into / size) * 100)}%` }} />
      </div>
      <span className="small muted num">
        {count(into)} / {count(size)}
        {winsToNext != null && ` · ${winsToNext} ${winsToNext === 1 ? "win" : "wins"}`}
      </span>
    </div>
  );
}

export function isEternus(badge: number | null | undefined): boolean {
  return (badgeParts(badge)?.tier ?? 0) >= ETERNUS_TIER;
}
