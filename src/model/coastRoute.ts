/**
 * The way along the shore between two points by it, for a border's piece along the shore (see
 * borderDraft.ts): the edge between the fill's land and its water (see borderSnap.ts SnapLand),
 * walked from the edge nearest the first point both ways round, the land on one hand, till the
 * edge nearest the second point is reached. Round an island or a peninsula the two ways differ:
 * both are given, the shorter first. Nothing is kept of the way (no border is kept along the
 * shore): it is shown only. Given the land as the map draws it (`shoreAt`), each edge of the walk
 * is put where the shore crosses it between the two cells' middles, so the way lies on the coast
 * that is seen, not on the grid's steps; without it, on the edges themselves, smoothed.
 */
import { simplifyPath } from '../core/math';
import type { SnapLand } from './borderSnap';
import type { Vec2 } from './types';

/** A step of the walk: a corner of the grid's cells, and the way it is walked on from it (0 east, 1 south, 2 west, 3 north). */
interface Step {
  x: number;
  y: number;
  d: number;
}

const DX = [1, 0, -1, 0];
const DY = [0, 1, 0, -1];

export interface CoastOptions {
  /** How far from a point the shore is looked for, in the grid's cells. */
  reach?: number;
  /** The most steps a way may take: at least this, and as many as `ratio` times the straight distance between the points. */
  minSteps?: number;
  ratio?: number;
  /** The most steps a way may take in all. */
  maxSteps?: number;
  /** The land as the map draws it, at any point (map cells): the way is put on its shore. */
  shoreAt?: (x: number, y: number) => boolean;
}

/** How many times the stretch between two cells' middles is halved to find the shore on it. */
const HALVINGS = 6;

/**
 * The ways along the shore from `a` to `b` (map cells), the shorter first: none if no shore is near
 * either, or if the shore near one does not reach the other within the steps allowed (another
 * island, another shore); one if the other way round is too long. Each runs from `a` to `b`, by
 * the shore between; on a map that goes round, beside `a` (not across the map from it).
 */
export function coastWays(land: SnapLand, a: Vec2, b: Vec2, options: CoastOptions = {}): Vec2[][] {
  return coastFrom(land, a, options)?.ways(b) ?? [];
}

/** The shore walked from a point both ways round, as far as asked: the ways to any point by it, the walks kept from one to the next. */
export interface CoastFrom {
  ways(b: Vec2): Vec2[][];
}

/**
 * The shore near `a` walked both ways round, kept: asked the ways to another point and another (the
 * pointer moving), each walk goes on only past where it has been, so the ways to points near the
 * last cost little. Null if no shore is near `a`.
 */
export function coastFrom(land: SnapLand, a: Vec2, options: CoastOptions = {}): CoastFrom | null {
  const { reach = 6, minSteps = 600, ratio = 12, maxSteps = 400_000, shoreAt } = options;
  const { w, h, step } = land;
  const isLand = (gx: number, gy: number) => {
    if (gy < 0 || gy >= h) return false;
    if (land.wrap) gx = ((gx % w) + w) % w;
    else if (gx < 0 || gx >= w) return false;
    return land.land(gx, gy);
  };
  const from = edgeNear(isLand, a[0] / step, a[1] / step, reach);
  if (!from) return null;
  const span = w * step;
  // (an edge known by its middle, a half cell off the grid's corners: as a number)
  const key = (mx2: number, my2: number) => (mx2 + 4 * w + 1) * 8 * (h + 1) + my2;
  const mid = (s: Step) => key(2 * s.x + DX[s.d], 2 * s.y + DY[s.d]);
  const walks = [walker(isLand, from, 1), walker(isLand, reverse(from), -1)];
  const sides = [1, -1];
  /** The point of the shore on edge s of walk k (map cells), found once and kept. */
  const onShore = [new Map<number, Vec2>(), new Map<number, Vec2>()];
  const pointOf = (k: number, i: number, s: Step): Vec2 => {
    const mx = s.x + DX[s.d] / 2;
    const my = s.y + DY[s.d] / 2;
    if (!shoreAt) return [s.x * step, s.y * step];
    let p = onShore[k].get(i);
    if (p) return p;
    // the cell on the land's hand and the one on the water's, by their middles
    const rx = (-DY[s.d] * sides[k]) / 2;
    const ry = (DX[s.d] * sides[k]) / 2;
    let lx = (mx + rx) * step;
    let ly = (my + ry) * step;
    let wx = (mx - rx) * step;
    let wy = (my - ry) * step;
    if (shoreAt(lx, ly) && !shoreAt(wx, wy)) {
      for (let n = 0; n < HALVINGS; n++) {
        const cx = (lx + wx) / 2;
        const cy = (ly + wy) / 2;
        if (shoreAt(cx, cy)) [lx, ly] = [cx, cy];
        else [wx, wy] = [cx, cy];
      }
      p = [(lx + wx) / 2, (ly + wy) / 2];
    } else p = [mx * step, my * step];
    onShore[k].set(i, p);
    return p;
  };
  const seen = [new Map<number, number>([[mid(from), 0]]), new Map<number, number>([[mid(from), 0]])];
  const ended = [false, false];
  /** Walk k on till it has `n` edges, or is round the shore. */
  const extend = (k: number, n: number, goal: number): number => {
    let found = seen[k].get(goal) ?? -1;
    while (found < 0 && !ended[k] && walks[k].length() < n) {
      const path = walks[k].next();
      if (!path) {
        ended[k] = true;
        break;
      }
      const m = mid(path[path.length - 1]);
      if (!seen[k].has(m)) seen[k].set(m, path.length - 1);
      if (m === goal) found = path.length - 1;
    }
    return found;
  };
  return {
    ways(b: Vec2): Vec2[][] {
      // (b beside a, on a map that goes round)
      const bx = land.wrap ? b[0] + span * Math.round((a[0] - b[0]) / span) : b[0];
      const to = edgeNear(isLand, bx / step, b[1] / step, reach);
      if (!to) return [];
      const goal = mid(to);
      // (both by the same edge: the straight piece is the way)
      if (goal === mid(from)) return [[a, [bx, b[1]]]];
      const limit = Math.min(maxSteps, Math.max(minSteps, Math.ceil((ratio * Math.hypot(bx - a[0], b[1] - a[1])) / step)));
      // the walks on a step each in turn, so the shorter is found first; the other then as far as
      // four times as long as that one
      const at = [seen[0].get(goal) ?? -1, seen[1].get(goal) ?? -1];
      for (let n = Math.min(walks[0].length(), walks[1].length()); n < limit && at[0] < 0 && at[1] < 0 && !(ended[0] && ended[1]); n += 64)
        for (let k = 0; k < 2; k++) at[k] = extend(k, n + 64, goal);
      const first = at[0] >= 0 ? at[0] : at[1];
      if (first < 0) return [];
      const k2 = at[0] >= 0 ? 1 : 0;
      if (at[k2] < 0) at[k2] = extend(k2, Math.min(maxSteps, Math.max(limit, 4 * first)), goal);
      const ways = [0, 1].filter((k) => at[k] >= 0).sort((p, q) => at[p] - at[q]);
      return ways.map((k) => {
        const pts: Vec2[] = walks[k].steps(at[k]).map((s, i) => pointOf(k, i, s));
        // (on the shore seen: the points evened a little and the needless ones left out; on the grid, its steps smoothed away)
        const line = shoreAt ? simplifyPath(evened(pts), step * 0.15) : simplifyPath(pts, step * 0.75);
        return [a, ...line, [bx, b[1]]];
      });
    },
  };
}

/** Each point moved half the way towards the middle of its two neighbours (the ends kept): the shore's little teeth evened. */
function evened(pts: Vec2[]): Vec2[] {
  if (pts.length < 3) return pts;
  return pts.map((p, i) => {
    if (i === 0 || i === pts.length - 1) return p;
    const q = pts[i - 1];
    const r = pts[i + 1];
    return [p[0] * 0.5 + (q[0] + r[0]) * 0.25, p[1] * 0.5 + (q[1] + r[1]) * 0.25];
  });
}

/** The edge between land and water nearest (x, y) (in the grid's cells), as the first step of a walk with the land on its right. */
function edgeNear(isLand: (gx: number, gy: number) => boolean, x: number, y: number, reach: number): Step | null {
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  let best: Step | null = null;
  let bd = Infinity;
  for (let gy = cy - reach; gy <= cy + reach; gy++)
    for (let gx = cx - reach; gx <= cx + reach; gx++) {
      if (!isLand(gx, gy)) continue;
      // each side of the land cell with water beyond it: its edge walked with the land on the right
      const sides: [boolean, Step, number, number][] = [
        [!isLand(gx, gy - 1), { x: gx, y: gy, d: 0 }, gx + 0.5, gy],
        [!isLand(gx + 1, gy), { x: gx + 1, y: gy, d: 1 }, gx + 1, gy + 0.5],
        [!isLand(gx, gy + 1), { x: gx + 1, y: gy + 1, d: 2 }, gx + 0.5, gy + 1],
        [!isLand(gx - 1, gy), { x: gx, y: gy + 1, d: 3 }, gx, gy + 0.5],
      ];
      for (const [water, s, mx, my] of sides) {
        if (!water) continue;
        const d = (mx - x) ** 2 + (my - y) ** 2;
        if (d < bd) {
          bd = d;
          best = s;
        }
      }
    }
  return best;
}

/** The same edge walked the other way (so with the land on its left). */
const reverse = (s: Step): Step => ({ x: s.x + DX[s.d], y: s.y + DY[s.d], d: (s.d + 2) % 4 });

/**
 * A walk along the edge between land and water from `start` (its first edge), the land kept on the
 * right (`side` 1) or on the left (−1): at each corner the edge turning towards the land first,
 * then straight on, then away. `next` gives the walk so far, one edge further; null once it is back
 * where it began (round the whole shore).
 */
function walker(isLand: (gx: number, gy: number) => boolean, start: Step, side: 1 | -1) {
  const path: Step[] = [start];
  // the cell on the hand of the land, and on the other, of the edge from (x, y) walked in d
  const cells = (x: number, y: number, d: number): [boolean, boolean] => {
    const rx = -DY[d] * side;
    const ry = DX[d] * side;
    const mx = x + DX[d] / 2;
    const my = y + DY[d] / 2;
    return [isLand(Math.floor(mx + rx / 2), Math.floor(my + ry / 2)), isLand(Math.floor(mx - rx / 2), Math.floor(my - ry / 2))];
  };
  return {
    length: () => path.length,
    /** The walk's first n + 1 edges. */
    steps: (n: number) => path.slice(0, n + 1),
    next(): Step[] | null {
      const cur = path[path.length - 1];
      const x = cur.x + DX[cur.d];
      const y = cur.y + DY[cur.d];
      // towards the land's hand first (right turn for the land on the right), straight, away, back
      for (const turn of [side, 0, -side, 2]) {
        const d = (cur.d + turn + 4) % 4;
        const [landSide, other] = cells(x, y, d);
        if (landSide && !other) {
          if (x === start.x && y === start.y && d === start.d) return null;
          path.push({ x, y, d });
          return path;
        }
      }
      return null;
    },
  };
}
