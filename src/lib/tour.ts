// The quick tour: when the app asks for it, what it shows and where its card goes. Pure functions,
// tested in tests/tour.test.mjs.
import type { GamePhase } from "./api";

/** Null: closed. "ask": the question after the first setup. A number: the index of the step. */
export type Tour = null | "ask" | number;

type TourStep = {
  page: "live" | "profile" | "heroes" | "settings";
  settings?: "general" | "game";
  /** CSS selector of the element in the ring. Without a match the card stands alone. */
  target: string;
  title: string;
  text: string;
};

/** The open page's entry in the sidebar: there in every state, and it says where to find the page. */
const ENTRY = '.nav[aria-current="page"]';

export const TOUR_STEPS: readonly TourStep[] = [
  {
    page: "live",
    target: ENTRY,
    title: "Your match, live",
    text: "In a match you see the enemies' ranks and win rates here. Below them is a build against that team.",
  },
  {
    page: "settings",
    settings: "game",
    target: '[data-tour="auto-load"]',
    title: "The build in your shop",
    text: "With the in-game mod and this on, your build loads when you open the shop. Or copy it on Live and paste it in the shop.",
  },
  {
    page: "settings",
    settings: "general",
    target: '[data-tour="overlay"]',
    title: "On top of the game",
    text: "The overlay shows both teams and your build during a match. Deadlock has to run in borderless window mode.",
  },
  {
    page: "profile",
    target: ENTRY,
    title: "Your profile",
    text: "Your rank, form and matches. Performance shows what you are good at and what to work on.",
  },
  {
    page: "heroes",
    target: ENTRY,
    title: "Every hero",
    text: "A tier list by win rate. Open a hero for their build, skills and matchups.",
  },
  {
    page: "heroes",
    target: ".finder",
    title: "Find anything",
    text: "Search for a hero, an item or a player. Ctrl+K works on every page.",
  },
];

/** Whether to offer the tour after a setup. `setupDone` is the stored value from before that setup. */
export const asksForTour = (setupDone: boolean | undefined, phase: GamePhase | undefined): boolean =>
  setupDone === false && phase !== "MatchIntro" && phase !== "InMatch";

/** The step `by` steps on, from the question to the first one. Stops at both ends. */
export const tourStep = (tour: "ask" | number, by: number): number =>
  Math.min(TOUR_STEPS.length - 1, Math.max(0, (tour === "ask" ? -1 : tour) + by));

type Size = { width: number; height: number };
type Box = Size & { left: number; top: number };

/** Between the card and its target, and between the card and the window's edge. */
const GAP = 14;
const EDGE = 12;

/** Where the card goes: beside the target on the first side with room, in the middle without one. */
export function placeCard(target: Box | null, card: Size, view: Size): { left: number; top: number } {
  const maxLeft = view.width - card.width - EDGE;
  const maxTop = view.height - card.height - EDGE;
  const middle = { left: Math.round((view.width - card.width) / 2), top: Math.round((view.height - card.height) / 2) };
  if (!target) return middle;
  const left = Math.max(EDGE, Math.min(target.left, maxLeft));
  const top = Math.max(EDGE, Math.min(target.top, maxTop));
  const right = target.left + target.width + GAP;
  const below = target.top + target.height + GAP;
  const above = target.top - GAP - card.height;
  const before = target.left - GAP - card.width;
  if (right <= maxLeft) return { left: right, top };
  if (below <= maxTop) return { left, top: below };
  if (above >= EDGE) return { left, top: above };
  if (before >= EDGE) return { left: before, top };
  return middle;
}
