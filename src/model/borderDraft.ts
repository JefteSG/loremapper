/**
 * A border being drawn piece by piece: its points, and between each two the piece led as its mode
 * said when the second was put (as drawn, along the crest, along a river, along the shore). A piece is known at once
 * as far as it can be (a crest's coarse way) and made final when its final way is worked out; the
 * border is kept only as it is shown, so only with every piece final. Nothing here draws or works
 * out a way: the tool gives each piece (see drawTool) and says when a final way is known.
 */
import type { Vec2 } from './types';

export type LegMode = 'free' | 'ridge' | 'river' | 'coast';

/** A piece of the border, from a point to `to`: its way as known now, and whether it is the final one. */
export interface Leg {
  mode: LegMode;
  to: Vec2;
  points: Vec2[];
  final: boolean;
  /** Along the shore: the ways round it (the shorter first), and which of them is shown. Along a river: its way, or none if no river joins the points. */
  ways?: Vec2[][];
  way?: number;
  /** Led in the automatic mode: its mode the feature found between its points. */
  auto?: boolean;
}

/** The mode a piece was asked in: the automatic one, or its own. */
export const askedMode = (leg: Leg): LegMode | 'auto' => (leg.auto ? 'auto' : leg.mode);

/** A piece along the shore shown the other way round, if there is one. True: it was. */
export function otherWay(leg: Leg): boolean {
  if (leg.mode !== 'coast' || !leg.ways || leg.ways.length < 2) return false;
  leg.way = 1 - (leg.way ?? 0);
  leg.points = leg.ways[leg.way];
  return true;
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
export function putPoint<E, M extends LegMode | 'auto'>(d: BorderDraft<E>, at: Vec2, end: E | null, mode: M, live: Leg | null, legOf: (a: Vec2, b: Vec2, mode: M) => Leg): Leg | null {
  let leg: Leg | null = null;
  if (d.points.length) {
    const a = d.points[d.points.length - 1];
    leg = live && same(live.to, at) && askedMode(live) === mode && (mode !== 'river' || live.final) ? live : legOf(a, at, mode);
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

/** A border to be kept out of the one drawn: its line, and what its first and last points were put on. */
export interface KeptBorder<E> {
  points: Vec2[];
  ends: [E | null, E | null];
}

/**
 * The borders to be kept out of the one drawn, as it is shown: none while a piece of it is being
 * worked out. A piece along the shore is not kept, the realm ending at the sea there: the line is
 * cut at it, each part a border of its own, ending past the shore where the piece began and
 * beginning again where it ended. A ring closed through a point where no piece along the shore
 * cuts it is kept through that point (its last part and its first, one border).
 */
export function keptBorders<E>(d: BorderDraft<E>): KeptBorder<E>[] | null {
  if (d.points.length < 2 || pending(d)) return null;
  const runs: KeptBorder<E>[] = [];
  let line: Vec2[] = [d.points[0]];
  let from = 0;
  const close = (to: number) => {
    if (line.length >= 2) runs.push({ points: line, ends: [d.ends[from] ?? null, d.ends[to] ?? null] });
  };
  d.legs.forEach((leg, i) => {
    if (leg.mode !== 'coast') {
      line.push(...leg.points.slice(1));
      return;
    }
    close(i);
    line = [d.points[i + 1]];
    from = i + 1;
  });
  close(d.legs.length);
  if (closedRing(d) && runs.length >= 2 && d.legs[0].mode !== 'coast' && d.legs[d.legs.length - 1].mode !== 'coast') {
    const first = runs[0];
    const last = runs[runs.length - 1];
    return [{ points: [...last.points, ...first.points.slice(1)], ends: [last.ends[0], first.ends[1]] }, ...runs.slice(1, -1)];
  }
  return runs;
}
