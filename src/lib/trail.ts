// The way through the app's views, for the mouse's back and forward buttons. Pure functions,
// tested in tests/trail.test.mjs.

/** A view, and how far it was scrolled when it was left. */
type Stop<T> = { place: T; scroll: number };
export type Trail<T> = { back: Stop<T>[]; now: Stop<T>; ahead: Stop<T>[] };

const KEEP = 50;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const startTrail = <T>(place: T): Trail<T> => ({ back: [], now: { place, scroll: 0 }, ahead: [] });

/** Goes on to `place`. `scroll` is how far the view being left is scrolled, here and below. */
export function goTo<T>(trail: Trail<T>, place: T, scroll: number): Trail<T> {
  if (same(place, trail.now.place)) return trail;
  return { back: [...trail.back, { place: trail.now.place, scroll }].slice(-KEEP), now: { place, scroll: 0 }, ahead: [] };
}

export function goBack<T>(trail: Trail<T>, scroll: number): Trail<T> {
  const now = trail.back[trail.back.length - 1];
  return now ? { back: trail.back.slice(0, -1), now, ahead: [{ place: trail.now.place, scroll }, ...trail.ahead] } : trail;
}

export function goAhead<T>(trail: Trail<T>, scroll: number): Trail<T> {
  const [now, ...ahead] = trail.ahead;
  return now ? { back: [...trail.back, { place: trail.now.place, scroll }], now, ahead } : trail;
}

/** Back past every view for which `inside` holds, such as the tabs of one player. Null when nothing else came before. */
export function goOut<T>(trail: Trail<T>, inside: (place: T) => boolean, scroll: number): Trail<T> | null {
  let out = goBack(trail, scroll);
  while (out.back.length && inside(out.now.place)) out = goBack(out, out.now.scroll);
  return inside(out.now.place) ? null : out;
}

/** Closes what is open on top of `parent`: a step back where it was opened from there. */
export function closeTo<T>(trail: Trail<T>, parent: T, scroll: number): Trail<T> {
  return same(trail.back[trail.back.length - 1]?.place, parent) ? goBack(trail, scroll) : goTo(trail, parent, scroll);
}
