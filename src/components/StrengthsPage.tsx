import type { Hero, Rank } from "../lib/api";
import { rankNameOf } from "../lib/assets";
import type { ModeFilter } from "../lib/profileStats";
import type { RankPoint } from "../lib/rankHistory";
import { MIN_SCORED } from "../lib/strengths";
import type { ReadingsState } from "../lib/strengthsData";
import { HeroStrengths } from "./HeroStrengths";
import { PhaseTable } from "./PhaseTable";
import { RankGaps } from "./RankGaps";
import { SoulsCurve } from "./SoulsCurve";
import { RankSelect, StrengthsPanel, SUMMARY_MATCHES, WindowTabs, type WindowSize } from "./StrengthsPanel";
import { StrengthsSummary } from "./StrengthsSummary";
import { TrendStrip } from "./TrendStrip";
import { Empty, ErrorNote, Panel, Skeleton } from "./ui";

export type StrengthsTab = "summary" | "compare" | "phases";

/** One question per tab: what now, how it changed, and when in a match. */
const TABS: [StrengthsTab, string][] = [
  ["summary", "Summary"],
  ["compare", "Compare"],
  ["phases", "Phases"],
];

/** What stands in place of the scores: an error, the loading state or too few matches; null when they can be shown. */
function notReady(state: ReadingsState, mode: ModeFilter): React.ReactNode {
  if (mode.id === "brawl") return <Panel title="Performance"><Empty>6v6 matches only.</Empty></Panel>;
  if (state.error) return <ErrorNote error={state.error} prefix="Performance could not be loaded. " />;
  if (state.pending)
    return (
      <Panel title="Performance">
        <Skeleton rows={7} height={36} />
      </Panel>
    );
  if (state.readings.length < MIN_SCORED)
    return (
      <Panel title="Performance">
        <Empty>
          Needs {MIN_SCORED} finished 6v6 matches, {state.readings.length} so far.
        </Empty>
      </Panel>
    );
  return null;
}

type Props = {
  tab: StrengthsTab;
  onTab: (tab: StrengthsTab) => void;
  accountId: number;
  isOwn: boolean;
  mode: ModeFilter;
  /** The matches against the chosen rank, and against the own one. */
  state: ReadingsState;
  own: ReadingsState;
  ownTier: number | null;
  /** The matches against the next rank up; in the top rank against that one. */
  next: ReadingsState;
  nextTier: number | null;
  size: WindowSize;
  onSize: (n: WindowSize) => void;
  tier: number | null;
  onTier: (tier: number | null) => void;
  rankReady: boolean;
  ranks: Rank[] | undefined;
  /** The rank after each of the last ranked matches, oldest first; empty where the mode has no rank. */
  rankPoints: RankPoint[];
};

export function StrengthsPage({ tab, onTab, accountId, isOwn, mode, state, own, ownTier, next, nextTier, size, onSize, tier, onTier, rankReady, ranks, rankPoints }: Props) {
  const rankName = rankNameOf(ranks, tier);
  const summary = tab === "summary";
  const who = isOwn ? "You" : "Player";
  return (
    <>
      <div className="row between">
        <div className="tabs" role="tablist" aria-label="Performance">
          {TABS.map(([id, text]) => (
            <button key={id} type="button" role="tab" className="tab" aria-selected={tab === id} onClick={() => onTab(id)}>
              {text}
            </button>
          ))}
        </div>
        {!summary && (
          <div className="strengths-controls">
            <RankSelect tier={tier} onTier={onTier} ranks={ranks} />
            <WindowTabs size={size} onSize={onSize} />
          </div>
        )}
      </div>
      {notReady(summary ? own : state, mode) ??
        (summary ? (
          <div className="summary">
            <TrendStrip state={own} rankName={rankNameOf(ranks, ownTier)} rankPoints={rankPoints} ranks={ranks} />
            <StrengthsSummary readings={own.readings.slice(0, SUMMARY_MATCHES)} rankName={rankNameOf(ranks, ownTier)} />
            {nextTier != null && <RankGaps state={next} title={nextTier === ownTier ? "To the rank's average" : "Next rank"} rankName={rankNameOf(ranks, nextTier)} who={who} />}
          </div>
        ) : tab === "compare" ? (
          <StrengthsPanel state={state} size={size} onSize={onSize} rankName={rankName} who={who} />
        ) : (
          <div className="grid-even">
            <PhaseTable matches={state.matches.slice(0, size)} tier={tier} rankName={rankName} ready={rankReady} who={who} />
            <SoulsCurve accountId={accountId} mode={mode} size={size} tier={tier} rankName={rankName} ready={rankReady} who={who} />
          </div>
        ))}
    </>
  );
}

/** The scores per hero, a tab of the Heroes page. */
export function HeroStrengthsTab({ state, mode, heroById }: { state: ReadingsState; mode: ModeFilter; heroById: Map<number, Hero> }) {
  return notReady(state, mode) ?? <HeroStrengths state={state} heroById={heroById} />;
}
