/**
 * A realm drawn round with the Border tool (the lasso): the outline closed, the land inside it is
 * filled as a realm between the borders drawn and the shore, as the Territory tool fills it. Here
 * what needs no map: a point of land inside the outline to fill from, and the realm's colour.
 */
import type { Vec2 } from './types';

/** The colours given to realms in turn, the next one not used yet first (as the generator gives them). */
export const REALM_COLORS = ['#b5654a', '#5f7fa8', '#7c9a52', '#a8894a', '#8a6aa0', '#4f9a8f', '#a85f7a', '#6d7f8f', '#9a7d5a', '#5a8a6a', '#b07a3a', '#7a6aa8'];

/** The first of REALM_COLORS no realm has yet (case ignored); all taken, the one fewest have. */
export function nextRealmColor(used: string[]): string {
  const count = new Map<string, number>();
  for (const c of used) count.set(c.toLowerCase(), (count.get(c.toLowerCase()) ?? 0) + 1);
  let best = REALM_COLORS[0];
  let fewest = Infinity;
  for (const c of REALM_COLORS) {
    const n = count.get(c.toLowerCase()) ?? 0;
    if (n < fewest) {
      fewest = n;
      best = c;
    }
  }
  return best;
}

/** Whether (x, y) lies inside the outline (closed from its last point to its first). */
export function inside(outline: Vec2[], x: number, y: number): boolean {
  let odd = false;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [xi, yi] = outline[i];
    const [xj, yj] = outline[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) odd = !odd;
  }
  return odd;
}

/** The distance from (x, y) to the outline's nearest side. */
function edgeDistance(outline: Vec2[], x: number, y: number): number {
  let best = Infinity;
  for (let i = 0, j = outline.length - 1; i < outline.length; j = i++) {
    const [ax, ay] = outline[j];
    const [bx, by] = outline[i];
    const dx = bx - ax;
    const dy = by - ay;
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len)) : 0;
    best = Math.min(best, Math.hypot(x - (ax + t * dx), y - (ay + t * dy)));
  }
  return best;
}

/** A point of land inside an outline, and how far it lies from the outline's nearest side. */
export interface InnerPoint {
  at: Vec2;
  depth: number;
}

/**
 * The points of land inside the outline, on a grid of `n` × `n` over it, each with how far it lies
 * from the outline's sides; and the area each stands for (the grid's cell), so their count tells
 * the land inside the outline.
 */
export function innerPoints(outline: Vec2[], isLand: (x: number, y: number) => boolean, n = 40): { points: InnerPoint[]; cell: number } {
  if (outline.length < 3) return { points: [], cell: 0 };
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of outline) {
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x);
    y1 = Math.max(y1, y);
  }
  const points: InnerPoint[] = [];
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const x = x0 + ((i + 0.5) / n) * (x1 - x0);
      const y = y0 + ((j + 0.5) / n) * (y1 - y0);
      if (inside(outline, x, y) && isLand(x, y)) points.push({ at: [x, y], depth: edgeDistance(outline, x, y) });
    }
  return { points, cell: ((x1 - x0) / n) * ((y1 - y0) / n) };
}

/**
 * A point of land inside the outline, as far from its sides as can be found on a grid of `n` × `n`
 * over it (so the fill does not start on the wrong side of a line drawn near it): null if no point
 * of the grid inside the outline is land.
 */
export function innerSeed(outline: Vec2[], isLand: (x: number, y: number) => boolean, n = 40): Vec2 | null {
  let best: InnerPoint | null = null;
  for (const p of innerPoints(outline, isLand, n).points) if (!best || p.depth > best.depth) best = p;
  return best ? best.at : null;
}

/** A piece of the realm drawn round: the land of one region inside the outline, filled from `seed`. */
export interface LassoPiece<R> {
  region: R;
  seed: Vec2;
}

/**
 * The pieces of land a lasso fills, out of the regions its inner points fall in (`regionOf`, the
 * region of the i-th point as the fill traces it: its key, area and whether a realm holds it
 * already). Each region one piece, filled from its point deepest inside the outline; pieces under a
 * hundredth of the whole left out (slivers of the outline's edge). `leaks`: the pieces come out
 * larger than the land inside the outline by more than a quarter, so the outline does not close
 * and the realm would run out of it. `taken`: the realms the outline falls in, filled already.
 */
export function lassoPieces<R extends { area: number }, T>(points: InnerPoint[], cell: number, regionOf: (i: number) => { key: number; region: R; taken: T | null } | null): { pieces: LassoPiece<R>[]; taken: T[]; leaks: boolean } {
  const best = new Map<number, { region: R; at: Vec2; depth: number }>();
  const taken = new Set<T>();
  points.forEach((p, i) => {
    const r = regionOf(i);
    if (!r) return;
    if (r.taken) {
      taken.add(r.taken);
      return;
    }
    const b = best.get(r.key);
    if (!b || p.depth > b.depth) best.set(r.key, { region: r.region, at: p.at, depth: p.depth });
  });
  const all = [...best.values()];
  const total = all.reduce((s, b) => s + b.region.area, 0);
  const pieces = all.filter((b) => b.region.area >= total / 100).sort((a, b) => b.region.area - a.region.area);
  const land = points.length * cell;
  return { pieces: pieces.map((b) => ({ region: b.region, seed: b.at })), taken: [...taken], leaks: total > land * 1.25 + 4 * cell };
}
