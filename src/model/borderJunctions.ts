import type { BorderEnd } from './borderSnap';
import type { BorderEndRef, PathFeature, Vec2 } from './types';

/**
 * Borders that meet stay met when one of them is edited. Where borders meet is where an end of
 * one stands: on another's end (a junction of ends, as where three realms meet) or on another's
 * line. A point of a border dragged carries the ends that stand on it with it; an end standing on
 * the line of a border that changes is put back on its new line, the nearest point of it to where
 * the end stood. What meets what is read when the edit begins, from where the ends stand and from
 * what they say they close on (PathFeature.ends), and kept to the end of the edit: a border dragged
 * across another's end does not take it along.
 */

/** How near two ends stand (map cells) to be one junction. */
const SAME = 1e-3;
/** How near a border's line an end stands (map cells) to stand on it. */
const ON_LINE = 0.05;
/** How far a change is carried from border to border along ends standing on lines. */
const DEPTH = 3;

/** A border's line as drawn (see curves.ts pathLine). */
export type LineOf = (p: PathFeature) => Vec2[];

/** An end of a border: its first point (0) or its last (1). */
export interface EndAt {
  id: string;
  end: 0 | 1;
}

/** What goes with a point of a border being edited. */
export interface Junction {
  /** The border edited, and which of its points (none: its line as a whole changes). */
  id: string;
  index: number;
  /** Other borders' ends standing on that point: they go where it goes. */
  partners: EndAt[];
  /** Ends standing on the line of a border that changes (`on`), in the order to put them back on it. */
  attached: (EndAt & { on: string })[];
}

const isBorder = (p: PathFeature | undefined): p is PathFeature => !!p && p.kind === 'border' && p.points.length >= 2;
const endPoint = (p: PathFeature, end: 0 | 1): Vec2 => (end ? p.points[p.points.length - 1] : p.points[0]);

/** What a border's end is said to close on, as kept in PathFeature.ends. */
export const endRef = (e: BorderEnd | null): BorderEndRef | null => (!e ? null : e.kind === 'border' ? { kind: 'border', id: e.id } : { kind: 'shore' });

/** A border's ends as kept, one of them said anew; none kept when neither closes on anything. */
export function withEnd(p: PathFeature, end: 0 | 1, ref: BorderEndRef | null): PathFeature['ends'] {
  const ends: [BorderEndRef | null, BorderEndRef | null] = p.ends ? [p.ends[0], p.ends[1]] : [null, null];
  ends[end] = ref;
  return ends[0] || ends[1] ? ends : undefined;
}

/** `x` a whole round of the map east or west so it lies beside `ref` (a map that goes round, `span` wide; none: as it is). */
const beside = (span: number | null, ref: number, x: number) => (span ? x + span * Math.round((ref - x) / span) : x);

/** The point of a line nearest `p`, given beside `p`, and how far it is. */
export function nearestOn(line: Vec2[], p: Vec2, span: number | null): { at: Vec2; d: number } {
  let best: Vec2 = line[0];
  let bd = Infinity;
  for (let i = 1; i < line.length; i++) {
    const ax = beside(span, p[0], line[i - 1][0]);
    const ay = line[i - 1][1];
    const bx = ax + (line[i][0] - line[i - 1][0]);
    const by = line[i][1];
    const dx = bx - ax;
    const dy = by - ay;
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / len)) : 0;
    const x = ax + t * dx;
    const y = ay + t * dy;
    const d = (x - p[0]) ** 2 + (y - p[1]) ** 2;
    if (d < bd) {
      bd = d;
      best = [x, y];
    }
  }
  return { at: best, d: Math.sqrt(bd) };
}

/**
 * The ends standing on the lines of the borders `roots`, and on the lines of the borders those
 * ends belong to, a few borders on; none of the borders in `moving`.
 */
function attachedTo(paths: Record<string, PathFeature>, roots: string[], moving: Set<string>, lineOf: LineOf, span: number | null): Junction['attached'] {
  const out: Junction['attached'] = [];
  const taken = new Set<string>();
  const borders = Object.values(paths).filter(isBorder);
  let wave = roots;
  for (let depth = 0; depth < DEPTH && wave.length; depth++) {
    const next: string[] = [];
    for (const on of wave) {
      const host = paths[on];
      if (!isBorder(host)) continue;
      const line = lineOf(host);
      for (const q of borders) {
        if (q.id === on || moving.has(q.id)) continue;
        for (const end of [0, 1] as const) {
          const key = `${q.id}:${end}`;
          if (taken.has(key)) continue;
          const said = q.ends?.[end];
          const stands = said?.kind === 'border' && said.id === on;
          if (!stands && nearestOn(line, endPoint(q, end), span).d > ON_LINE) continue;
          taken.add(key);
          out.push({ id: q.id, end, on });
          next.push(q.id);
        }
      }
    }
    wave = next;
  }
  return out;
}

/**
 * What goes with point `index` of border `id` when it is dragged: the other borders' ends standing
 * on it, and the ends standing on the lines that change then. Read once, when the drag begins.
 */
export function junctionAt(paths: Record<string, PathFeature>, id: string, index: number, lineOf: LineOf, span: number | null): Junction {
  const p = paths[id];
  const partners: EndAt[] = [];
  if (isBorder(p)) {
    const v = p.points[index];
    for (const q of Object.values(paths)) {
      if (!isBorder(q) || q.id === id) continue;
      for (const end of [0, 1] as const) {
        const e = endPoint(q, end);
        if (Math.hypot(beside(span, v[0], e[0]) - v[0], e[1] - v[1]) < SAME) partners.push({ id: q.id, end });
      }
    }
    // (a border closed on itself, its first point on its last: the point that closes it is both its ends)
    const last = p.points.length - 1;
    const other = index === 0 ? last : index === last ? 0 : -1;
    if (other >= 0 && last > 1) {
      const e = p.points[other];
      if (Math.hypot(beside(span, v[0], e[0]) - v[0], e[1] - v[1]) < SAME) partners.push({ id, end: other ? 1 : 0 });
    }
  }
  const moving = new Set([id, ...partners.map((e) => e.id)]);
  return { id, index, partners, attached: attachedTo(paths, [...moving], moving, lineOf, span) };
}

/** The borders a junction's edit leaves alone: what a point being dragged must not be put on. */
export const junctionBorders = (j: Junction): Set<string> => new Set([j.id, ...j.partners.map((e) => e.id), ...j.attached.map((e) => e.id)]);

/** An end of `p` put at `at` (given beside it), and what it closes on said anew. */
function putEnd(p: PathFeature, end: 0 | 1, at: Vec2, ref: BorderEndRef | null, span: number | null): PathFeature {
  const pts = p.points.slice();
  const i = end ? pts.length - 1 : 0;
  pts[i] = [beside(span, pts[i][0], at[0]), at[1]];
  const ends = withEnd(p, end, ref);
  const out: PathFeature = { ...p, points: pts, ends };
  if (!ends) delete out.ends;
  return out;
}

/** The ends standing on lines that changed, put back on the new lines (`next` holds what changed). */
function putBack(base: Record<string, PathFeature>, next: Record<string, PathFeature>, attached: Junction['attached'], lineOf: LineOf, span: number | null) {
  const lines = new Map<string, Vec2[]>();
  for (const a of attached) {
    const host = next[a.on] ?? base[a.on];
    const q = next[a.id] ?? base[a.id];
    if (!isBorder(host) || !isBorder(q)) continue;
    let line = lines.get(a.on);
    if (!line) lines.set(a.on, (line = lineOf(host)));
    const at = nearestOn(line, endPoint(base[a.id], a.end), span).at;
    next[a.id] = putEnd(q, a.end, at, { kind: 'border', id: a.on }, span);
    // (its line changed in turn: what stands on it is put back after it)
    lines.delete(a.id);
  }
}

/**
 * The borders that change when point `index` of border `id` is put at `at` (given beside where it
 * stood), from the borders as they were when the drag began (`base`) and what goes with that point
 * (`j`). `end`: what the point was put on (a border, or past the shore), when it was put by what is
 * near; said in the border's `ends` when the point is one of its ends. The ends standing on the
 * point go with it and close on what it closes on, or on the border itself; the ends standing on
 * the lines that changed are put back on them.
 */
export function moveJunction(base: Record<string, PathFeature>, j: Junction, at: Vec2, end: BorderEnd | null, lineOf: LineOf, span: number | null): Record<string, PathFeature> {
  const p = base[j.id];
  const next: Record<string, PathFeature> = {};
  if (!isBorder(p)) return next;
  const last = p.points.length - 1;
  const own: 0 | 1 | null = j.index === 0 ? 0 : j.index === last ? 1 : null;
  if (own !== null) next[j.id] = putEnd(p, own, at, endRef(end), span);
  else {
    const pts = p.points.slice();
    pts[j.index] = at;
    next[j.id] = { ...p, points: pts };
  }
  const ref: BorderEndRef = endRef(end) ?? { kind: 'border', id: j.id };
  // (the other end of a border closed on itself closes on what this one does)
  for (const e of j.partners) next[e.id] = putEnd(next[e.id] ?? base[e.id], e.end, at, e.id === j.id ? endRef(end) : ref, span);
  putBack(base, next, j.attached, lineOf, span);
  return next;
}

/**
 * After border `id` was changed as a whole (a point put into it or taken out of it): the borders
 * whose ends stood on its line, put back on its new line. `before` and `after`: the borders before
 * and after the change. Returns what changed with it.
 */
export function settleOn(before: Record<string, PathFeature>, after: Record<string, PathFeature>, id: string, lineOf: LineOf, span: number | null): Record<string, PathFeature> {
  const next: Record<string, PathFeature> = { [id]: after[id] };
  const attached = attachedTo(before, [id], new Set([id]), lineOf, span);
  putBack(before, next, attached, lineOf, span);
  delete next[id];
  return next;
}

/**
 * The borders' ends left loose: put on a border that is no more (it was deleted), so they close
 * on nothing until they are put on a border or the shore again. A border taken back by undo
 * closes them again.
 */
export function looseEnds(paths: Record<string, PathFeature>): (EndAt & { at: Vec2 })[] {
  const out: (EndAt & { at: Vec2 })[] = [];
  for (const p of Object.values(paths)) {
    if (!isBorder(p) || !p.ends) continue;
    for (const end of [0, 1] as const) {
      const said = p.ends[end];
      if (said?.kind === 'border' && !isBorder(paths[said.id])) out.push({ id: p.id, end, at: endPoint(p, end) });
    }
  }
  return out;
}
