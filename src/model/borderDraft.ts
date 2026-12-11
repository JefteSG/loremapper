/**
 * A border being drawn piece by piece: its points, and between each two the piece led as its mode
 * said when the second was put (as drawn, along the crest, along a river). A piece is known at once
 * as far as it can be (a crest's coarse way) and made final when its final way is worked out; the
 * border is kept only as it is shown, so only with every piece final. Nothing here draws or works
 * out a way: the tool gives each piece (see drawTool) and says when a final way is known.
 */
import type { Vec2 } from './types';

export type LegMode = 'free' | 'ridge' | 'river';

/** A piece of the border, from a point to `to`: its way as known now, and whether it is the final one. */
export interface Leg {
  mode: LegMode;
  to: Vec2;
  points: Vec2[];
  final: boolean;
}

/** The border being drawn: `legs[i]` runs from `points[i]` to `points[i + 1]`; `ends[i]`, what point i was put on. */
export interface BorderDraft<E> {
  points: Vec2[];
  ends: (E | null)[];
  legs: Leg[];
}

export const newDraft = <E>(): BorderDraft<E> => ({ points: [], ends: [], legs: [] });

const same = (a: Vec2, b: Vec2) => a[0] === b[0] && a[1] === b[1];

/**
 * A point put at `at`, on `end`: the piece to it is `live` (the piece shown to the pointer) if that
 * ends there in the same mode and may be kept as it is (a river's is worked out only when the point
 * is put), else the one `legOf` gives. The piece is returned (none for the first point).
 */
export function putPoint<E>(d: BorderDraft<E>, at: Vec2, end: E | null, mode: LegMode, live: Leg | null, legOf: (a: Vec2, b: Vec2, mode: LegMode) => Leg): Leg | null {
  let leg: Leg | null = null;
  if (d.points.length) {
    const a = d.points[d.points.length - 1];
    leg = live && same(live.to, at) && live.mode === mode && (mode !== 'river' || live.final) ? live : legOf(a, at, mode);
    d.legs.push(leg);
  }
  d.points.push(at);
  d.ends.push(end);
  return leg;
}

/** The last point taken back, with the piece to it, whatever mode is chosen now. */
export function takeBack<E>(d: BorderDraft<E>) {
  d.points.pop();
  d.ends.pop();
  if (d.legs.length >= d.points.length && d.legs.length) d.legs.pop();
}

/** Whether a piece is still being worked out. */
export const pending = <E>(d: BorderDraft<E>) => d.legs.some((l) => !l.final);

/** The border's line as it is shown, to be kept: none while a piece of it is being worked out, or with fewer than two points. */
export function keptLine<E>(d: BorderDraft<E>): Vec2[] | null {
  if (d.points.length < 2 || pending(d)) return null;
  return [d.points[0], ...d.legs.flatMap((l) => l.points.slice(1))];
}

/**
 * The final way between `a` and `b` known: every piece not final from `a` to `b` (and `live`, from
 * the last point, if it is that piece) takes it. True: a piece took it.
 */
export function settle<E>(d: BorderDraft<E>, live: Leg | null, a: Vec2, b: Vec2, way: Vec2[]): boolean {
  let took = false;
  const last = d.points[d.points.length - 1];
  if (live && last && !live.final && live.mode === 'ridge' && same(last, a) && same(live.to, b)) {
    Object.assign(live, { points: way, final: true });
    took = true;
  }
  d.legs.forEach((l, i) => {
    if (!l.final && l.mode === 'ridge' && same(d.points[i], a) && same(l.to, b)) {
      Object.assign(l, { points: way, final: true });
      took = true;
    }
  });
  return took;
}

/** Whether the border is closed on itself: its last point put on its first, three points between at least. */
export function closedRing<E>(d: BorderDraft<E>): boolean {
  if (d.points.length < 4) return false;
  return same(d.points[0], d.points[d.points.length - 1]);
}
