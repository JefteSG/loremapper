import type { TraceGrid } from './regionTrace';
import type { Vec2 } from './types';

/**
 * Where a border's end is put when drawn near something that closes it: on another border's line
 * (its very end, if that is near), or past the shore in the water (the sea's, or a lake's). In
 * map cells, as the border's points are: `at` is the point the end is put at.
 */
export type BorderEnd = { kind: 'border'; id: string; at: Vec2 } | { kind: 'shore'; at: Vec2 };

/**
 * The land realms are filled over, cell by cell, as the fill sees it (see terrain/realmLand.ts):
 * `w` × `h` cells of `step` map cells, `land` telling a cell of land (a cell's x within 0…w−1 and
 * y within 0…h−1). `wrap`: the map goes round east to west.
 */
export interface SnapLand {
  w: number;
  h: number;
  step: number;
  wrap?: boolean;
  land: (gx: number, gy: number) => boolean;
}

/** The fill's land as a grid already read (see regionTrace.ts TraceGrid), to put ends by. */
export const landOfGrid = (g: TraceGrid): SnapLand => ({ w: g.w, h: g.h, step: g.step, wrap: g.wrap, land: (gx, gy) => g.land[gy * g.w + gx] === 1 });

/** A border an end may be put on: its line as drawn (see curves.ts pathLine). */
export interface SnapLine {
  id: string;
  pts: Vec2[];
}

/**
 * Where a border's end drawn at `p` is put: on a border whose line passes within `reach` map
 * cells (at that border's end, if that is within reach; another border before the shore), else
 * in the water just past the shore, if the water is within reach. A point put in the water by the
 * shore stays where it is. Null where nothing is near: the end is put where it was drawn.
 *
 * The water is the fill's own (see editor/regions.ts landGrid), so an end put there is sure to
 * close a realm filled between borders. On a map that goes round, a line or a shore across its
 * edge is found as well, and `at` is given beside `p`, not across the map from it.
 */
export function snapBorderEnd(p: Vec2, reach: number, lines: SnapLine[], grid: SnapLand): BorderEnd | null {
  const [px, py] = p;
  const span = grid.w * grid.step;
  // (a point of a line, a round of the map east or west so it lies beside p)
  const near = (x: number) => (grid.wrap ? x + span * Math.round((px - x) / span) : x);
  const r2 = reach * reach;

  // on another border: its end, or the nearest point of its line
  let tip: { id: string; at: Vec2; d: number } | null = null;
  let on: { id: string; at: Vec2; d: number } | null = null;
  for (const { id, pts } of lines) {
    if (pts.length < 2) continue;
    for (const end of [pts[0], pts[pts.length - 1]]) {
      const ex = near(end[0]);
      const d = (ex - px) ** 2 + (end[1] - py) ** 2;
      if (d <= r2 && (!tip || d < tip.d)) tip = { id, at: [ex, end[1]], d };
    }
    for (let i = 1; i < pts.length; i++) {
      const ax = near(pts[i - 1][0]);
      const ay = pts[i - 1][1];
      // (the segment's second point beside its first: a line drawn on across the edge stays whole)
      const bx = ax + (pts[i][0] - pts[i - 1][0]);
      const by = pts[i][1];
      const dx = bx - ax;
      const dy = by - ay;
      const len = dx * dx + dy * dy;
      const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
      const x = ax + t * dx;
      const y = ay + t * dy;
      const d = (x - px) ** 2 + (y - py) ** 2;
      if (d <= r2 && (!on || d < on.d)) on = { id, at: [x, y], d };
    }
  }
  if (tip) return { kind: 'border', id: tip.id, at: tip.at };
  if (on) return { kind: 'border', id: on.id, at: on.at };

  // at the shore: the nearest water cell's middle, or the point itself already in the water
  const { w, h, step, land } = grid;
  const water = (gx: number, gy: number): boolean | null => {
    if (gy < 0 || gy >= h) return null;
    if (grid.wrap) gx = ((gx % w) + w) % w;
    else if (gx < 0 || gx >= w) return null;
    return !land(gx, gy);
  };
  const cx = Math.floor(px / step);
  const cy = Math.floor(py / step);
  const wet = water(cx, cy);
  if (wet === null) return null;
  const r = Math.ceil(reach / step) + 1;
  let best: Vec2 | null = null;
  let bd = r2;
  for (let oy = -r; oy <= r; oy++)
    for (let ox = -r; ox <= r; ox++) {
      const gx = cx + ox;
      const gy = cy + oy;
      const there = water(gx, gy);
      // (in the water, the land near it: then the end is at the shore where it was put)
      if (there === null || there === wet) continue;
      const mx = (gx + 0.5) * step;
      const my = (gy + 0.5) * step;
      const d = (mx - px) ** 2 + (my - py) ** 2;
      if (d > bd) continue;
      bd = d;
      best = [mx, my];
    }
  if (!best) return null;
  return { kind: 'shore', at: wet ? [px, py] : best };
}
