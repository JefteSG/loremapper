/**
 * The way along the rivers between two points by them, for a border's piece along a river (see
 * borderDraft.ts): the rivers' lines as the map draws them (see rivers.ts riverCurve), joined where
 * one ends on another (a tributary at its confluence), and the shortest way along them from the
 * point of a river nearest the first point to the point nearest the second. The border then lies on
 * the river itself, from bend to bend, not near it.
 */
import type { Vec2 } from './types';

/** The rivers as one net: their points one after another, with the lines between them. */
export interface RiverNetLines {
  /** Each river's line. */
  lines: Vec2[][];
  /** Where each line's points begin among all of them. */
  start: number[];
  /** All the points, line after line. */
  pts: Vec2[];
  /** For each point, the points it is joined to and how far: along its line, and at a confluence. */
  links: { to: number; d: number }[][];
  /** The line each point is on. */
  lineOf: Int32Array;
  /** The pieces of river (by their first point) in each square of the map BUCKET cells wide, to find the nearest without going through them all. */
  buckets: Map<number, number[]>;
}

/** The side of a square of the net's index, in map cells. */
const BUCKET = 16;
const bucketKey = (bx: number, by: number) => (bx + 50000) * 100000 + (by + 50000);

/** The pieces of river (by their first point) in the squares within `reach` of `p`. */
function piecesNear(net: RiverNetLines, p: Vec2, reach: number, each: (i: number) => void) {
  const x0 = Math.floor((p[0] - reach) / BUCKET);
  const x1 = Math.floor((p[0] + reach) / BUCKET);
  const y0 = Math.floor((p[1] - reach) / BUCKET);
  const y1 = Math.floor((p[1] + reach) / BUCKET);
  const seen = new Set<number>();
  for (let bx = x0; bx <= x1; bx++)
    for (let by = y0; by <= y1; by++)
      for (const i of net.buckets.get(bucketKey(bx, by)) ?? [])
        if (!seen.has(i)) {
          seen.add(i);
          each(i);
        }
}

/**
 * A point of the net: on line `line`, between its points `seg` and `seg + 1`, `t` of the way; `at`,
 * where, as the river's line has it; `d`, how far from the point asked; `shift`, the rounds of the
 * map to add to `at` for it to lie beside the point asked (on a map that goes round).
 */
export interface OnRiver {
  line: number;
  seg: number;
  t: number;
  at: Vec2;
  d: number;
  shift: number;
}

/**
 * The net of these rivers' lines: each joined along itself, and its ends joined to the nearest
 * point of another line within `join` map cells (where a tributary meets the river it flows into).
 */
export function riverNetOf(lines: Vec2[][], join = 2): RiverNetLines {
  const start: number[] = [];
  const pts: Vec2[] = [];
  for (const l of lines) {
    start.push(pts.length);
    pts.push(...l);
  }
  const links: { to: number; d: number }[][] = pts.map(() => []);
  const lineOf = new Int32Array(pts.length);
  lines.forEach((l, k) => lineOf.fill(k, start[k], start[k] + l.length));
  // (each piece of river in every square its box touches)
  const buckets = new Map<number, number[]>();
  lines.forEach((l, k) => {
    for (let i = 1; i < l.length; i++) {
      const a = l[i - 1];
      const b = l[i];
      for (let bx = Math.floor(Math.min(a[0], b[0]) / BUCKET); bx <= Math.floor(Math.max(a[0], b[0]) / BUCKET); bx++)
        for (let by = Math.floor(Math.min(a[1], b[1]) / BUCKET); by <= Math.floor(Math.max(a[1], b[1]) / BUCKET); by++) {
          const key = bucketKey(bx, by);
          const list = buckets.get(key);
          if (list) list.push(start[k] + i - 1);
          else buckets.set(key, [start[k] + i - 1]);
        }
    }
  });
  const net: RiverNetLines = { lines, start, pts, links, lineOf, buckets };
  const link = (i: number, j: number) => {
    const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
    links[i].push({ to: j, d });
    links[j].push({ to: i, d });
  };
  lines.forEach((l, k) => {
    for (let i = 1; i < l.length; i++) link(start[k] + i - 1, start[k] + i);
  });
  // (a line's end on another line: joined to the nearer point of the segment it meets)
  lines.forEach((l, k) => {
    if (l.length < 2) return;
    for (const e of [0, l.length - 1]) {
      const p = l[e];
      let best: { j: number; d: number } | null = null;
      piecesNear(net, p, join, (i) => {
        if (lineOf[i] === k) return;
        const q = nearestOnSegment(p, pts[i], pts[i + 1]);
        if (q.d <= join && (!best || q.d < best.d)) best = { j: q.t < 0.5 ? i : i + 1, d: q.d };
      });
      if (best) link(start[k] + e, (best as { j: number }).j);
    }
  });
  return net;
}

function nearestOnSegment(p: Vec2, a: Vec2, b: Vec2): { t: number; at: Vec2; d: number } {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len)) : 0;
  const at: Vec2 = [a[0] + t * dx, a[1] + t * dy];
  return { t, at, d: Math.hypot(p[0] - at[0], p[1] - at[1]) };
}

/**
 * The point of a river nearest `p` within `reach` map cells, none farther. On a map that goes round
 * (`span`, its width), a river across its edge is found too.
 */
export function nearestRiver(net: RiverNetLines, p: Vec2, reach: number, span?: number): OnRiver | null {
  let best: OnRiver | null = null;
  // (p a round of the map east or west too, to find a river across its edge)
  for (const shift of span ? [0, -span, span] : [0]) {
    const q0: Vec2 = [p[0] + shift, p[1]];
    piecesNear(net, q0, reach, (i) => {
      const q = nearestOnSegment(q0, net.pts[i], net.pts[i + 1]);
      const line = net.lineOf[i];
      if (q.d <= reach && (!best || q.d < best.d)) best = { line, seg: i - net.start[line], t: q.t, at: q.at, d: q.d, shift: -shift };
    });
  }
  return best;
}

/** The ways along the net from one point of it, worked out once: the way to any other point of it then costs only its length. */
export interface RiverFrom {
  /** The way from the first point to `to` (a point of the net), along the rivers, as their lines have it: null if they do not join. */
  wayTo(to: OnRiver): Vec2[] | null;
}

/** The shortest ways along the net from `from` (a point of it) to every point of it, worked out once (Dijkstra's way). */
export function riverFrom(net: RiverNetLines, from: OnRiver): RiverFrom {
  const n = net.pts.length;
  const dist = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const i0 = net.start[from.line] + from.seg;
  const heap = new MinHeap();
  const seed = (i: number, d: number) => {
    if (d < dist[i]) {
      dist[i] = d;
      prev[i] = -2;
      heap.push(i, d);
    }
  };
  seed(i0, from.t * segLength(net, i0));
  seed(i0 + 1, (1 - from.t) * segLength(net, i0));
  while (heap.size) {
    const [i, d] = heap.pop();
    if (d > dist[i]) continue;
    for (const { to, d: w } of net.links[i]) {
      const nd = d + w;
      if (nd < dist[to]) {
        dist[to] = nd;
        prev[to] = i;
        heap.push(to, nd);
      }
    }
  }
  /** The points from where the way left `from`, to point i of the net. */
  const back = (i: number): Vec2[] => {
    const out: Vec2[] = [];
    for (let k = i; k >= 0; k = prev[k]) {
      out.push(net.pts[k]);
      if (prev[k] === -2) break;
    }
    return out.reverse();
  };
  return {
    wayTo(to: OnRiver): Vec2[] | null {
      const j0 = net.start[to.line] + to.seg;
      // (both on the same piece of river: straight along it)
      if (to.line === from.line && to.seg === from.seg) return [from.at, to.at];
      const viaStart = dist[j0] + to.t * segLength(net, j0);
      const viaEnd = dist[j0 + 1] + (1 - to.t) * segLength(net, j0);
      if (!Number.isFinite(Math.min(viaStart, viaEnd))) return null;
      return [from.at, ...back(viaStart <= viaEnd ? j0 : j0 + 1), to.at];
    },
  };
}

const segLength = (net: RiverNetLines, i: number) => Math.hypot(net.pts[i + 1][0] - net.pts[i][0], net.pts[i + 1][1] - net.pts[i][1]);

/** A heap of points by distance, the nearest first. */
class MinHeap {
  private ids: number[] = [];
  private keys: number[] = [];
  get size() {
    return this.ids.length;
  }
  push(id: number, key: number) {
    const { ids, keys } = this;
    let i = ids.length;
    ids.push(id);
    keys.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p] <= key) break;
      ids[i] = ids[p];
      keys[i] = keys[p];
      i = p;
    }
    ids[i] = id;
    keys[i] = key;
  }
  pop(): [number, number] {
    const { ids, keys } = this;
    const top: [number, number] = [ids[0], keys[0]];
    const id = ids.pop()!;
    const key = keys.pop()!;
    if (ids.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        if (l >= ids.length) break;
        const r = l + 1;
        const c = r < ids.length && keys[r] < keys[l] ? r : l;
        if (keys[c] >= key) break;
        ids[i] = ids[c];
        keys[i] = keys[c];
        i = c;
      }
      ids[i] = id;
      keys[i] = key;
    }
    return top;
  }
}
