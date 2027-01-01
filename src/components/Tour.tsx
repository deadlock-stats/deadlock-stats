import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { placeCard, TOUR_STEPS, tourStep } from "../lib/tour";

/** How far the ring stands off its target. */
const RING = 4;

type Layout = { ring: { left: number; top: number; width: number; height: number } | null; card: { left: number; top: number } };

/**
 * The question after the first setup, and the steps over the real pages. One modal dialog over the
 * whole window: the page behind shows, but takes no clicks and no keys.
 */
export function Tour({ tour, onTour, onEnd }: { tour: "ask" | number; onTour: (tour: number) => void; onEnd: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const [layout, setLayout] = useState<Layout | null>(null);
  const step = tour === "ask" ? null : TOUR_STEPS[tour];
  const target = step?.target;
  const last = tour === TOUR_STEPS.length - 1;

  useLayoutEffect(() => {
    const opening = !ref.current?.open;
    if (opening) ref.current?.showModal();
    // Opening puts the focus on the first button; later, the one that had it may be gone.
    if (opening || !card.current?.contains(document.activeElement)) primary.current?.focus();
  }, [tour]);

  // Pages load late and shift, so the ring looks for its target in every frame.
  useLayoutEffect(() => {
    let frame = 0;
    let shown = "";
    let scrolledFor = "";
    const follow = () => {
      frame = window.requestAnimationFrame(follow);
      if (!card.current) return;
      const element = target ? document.querySelector(target) : null;
      let box = element?.getBoundingClientRect();
      const at = box && `${box.left} ${box.top} ${box.width} ${box.height}`;
      if (element && at && at !== scrolledFor) {
        element.scrollIntoView({ block: "center" });
        box = element.getBoundingClientRect();
        scrolledFor = `${box.left} ${box.top} ${box.width} ${box.height}`;
      }
      const ring = box ? { left: box.left - RING, top: box.top - RING, width: box.width + 2 * RING, height: box.height + 2 * RING } : null;
      const size = { width: card.current.offsetWidth, height: card.current.offsetHeight };
      const next = { ring, card: placeCard(ring, size, { width: window.innerWidth, height: window.innerHeight }) };
      const key = JSON.stringify(next);
      if (key === shown) return;
      shown = key;
      setLayout(next);
    };
    follow();
    return () => window.cancelAnimationFrame(frame);
  }, [tour, target]);

  // Runs once the dialog has left the page. In development, React also runs it while it is open.
  useEffect(
    () => () => {
      if (!document.querySelector("dialog[open]")) document.querySelector<HTMLElement>('.nav[aria-current="page"]')?.focus({ preventScroll: true });
    },
    [],
  );

  const onKeyDown = (e: KeyboardEvent) => {
    // The page's own shortcuts, such as Ctrl+K, listen on the window.
    e.stopPropagation();
    // A held Enter would press Next until the tour is over.
    if (e.key === "Enter" && e.repeat) e.preventDefault();
    // Past its last button a dialog hands the focus to the browser, where the tour's keys do nothing.
    if (e.key === "Tab") {
      const buttons = [...(card.current?.querySelectorAll("button") ?? [])];
      const [from, to] = e.shiftKey ? [buttons[0], buttons.at(-1)] : [buttons.at(-1), buttons[0]];
      if (document.activeElement !== from) return;
      e.preventDefault();
      to?.focus();
    }
    if (tour === "ask" || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    onTour(tourStep(tour, e.key === "ArrowRight" ? 1 : -1));
  };

  return (
    <dialog
      ref={ref}
      className={`tour${layout?.ring ? "" : " dim"}`}
      aria-labelledby="tour-title"
      aria-describedby="tour-text"
      onClose={onEnd}
      onKeyDown={onKeyDown}
      // A press beside the buttons would take the focus off them.
      onMouseDown={(e) => e.preventDefault()}
      // In a browser, the mouse's back button would leave the website's demo.
      onMouseUp={(e) => e.button > 2 && e.preventDefault()}
    >
      {layout?.ring && <div className="tour-ring" style={layout.ring} aria-hidden="true" />}
      <div ref={card} className="tour-card" style={layout?.card}>
        <div aria-live="polite">
          <h2 id="tour-title">{step ? step.title : "Take a quick tour?"}</h2>
          <p id="tour-text">{step ? step.text : "Six stops, under a minute. You can also start it later in Settings."}</p>
        </div>
        <div className="tour-foot">
          {tour !== "ask" && (
            <span className="small muted num" aria-label={`Step ${tour + 1} of ${TOUR_STEPS.length}`}>
              {tour + 1} / {TOUR_STEPS.length}
            </span>
          )}
          {!last && (
            <button type="button" className={`btn${tour === "ask" ? "" : " ghost"}`} onClick={onEnd}>
              {tour === "ask" ? "Skip the tour" : "Skip"}
            </button>
          )}
          {tour !== "ask" && tour > 0 && (
            <button type="button" className="btn" onClick={() => onTour(tourStep(tour, -1))}>
              Back
            </button>
          )}
          <button ref={primary} type="button" className="btn primary" onClick={() => (last ? onEnd() : onTour(tourStep(tour, 1)))}>
            {tour === "ask" ? "Take the tour" : last ? "Done" : "Next"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
