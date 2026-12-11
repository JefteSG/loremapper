import { simplifyPath } from '../core/math';
import { CostHeap } from '../core/heap';
import type { Vec2 } from './types';

/*
 * A border along the crest between two points: the divide the water parts at, found in a corridor
 * about the straight line between them, cell for cell. The way's cost at a cell is told by how
 * high the cell stands among those of the corridor and by how much water would run through it: a
 * divide gathers none, so a crest is followed through its saddles and round its bends, and the
 * way is not drawn back to the straight line (the corridor alone bounds it).
 */

/** The land a crest is looked for on. */
export interface RidgeLand {
  w: number;
  h: number;
  seaLevel: number;
  heightAt(x: number, y: number): number;
  /** Whether the map goes on round from its east edge to its west one: the corridor may cross it, its points then past `w` or under nought. */
  wrap?: boolean;
}

export interface RidgeOptions {
  /** The corridor reaches this far either side of the straight line at the least, cells. */
  minHalfWidth?: number;
  /** …and this share of the distance between the points. */
  widthShare?: number;
  /** The most cells the corridor is read at: past this, it is read at every 2nd, 3rd… cell. */
  maxCells?: number;
}

const DEFAULTS: Required<RidgeOptions> = { minHalfWidth: 12, widthShare: 0.5, maxCells: 1_500_000 };

/** How much the water gathered at a cell counts against the way through it, beside its height. */
const WATER_WEIGHT = 1;
/** The cost of a step at the very crest: a little, so the shortest of crests is taken. */
const CREST_COST = 0.01;
/** A step over the sea costs this much more. */
const SEA_COST = 4;
/** The grid's steps left out of the way found: points nearer the straight line through those kept than this share of a grid cell. */
const KEEP = 0.3;

/**
 * The corridor laid on the land: its grid, which cells of it lie inside, their heights. Laid
 * (layCorridor), then read row by row (readCorridor: a long one may be read a few rows at a
 * time, the screen drawn between), then the way looked for in it (ridgeWay: of the land it needs
 * only the sea's level, so it may be looked for off the main thread).
 */
export interface Corridor {
  x0: number;
  y0: number;
  step: number;
  gw: number;
  gh: number;
  inside: Uint8Array;
  hgt: Float32Array;
  /** The straight piece between the points, and how far either side of it the corridor reaches. */
  a: Vec2;
  dist: number;
  ux: number;
  uy: number;
  half: number;
}

/** The corridor between `a` and `b`, its heights not read yet. */
export function layCorridor(land: RidgeLand, a: Vec2, b: Vec2, options: RidgeOptions = {}): Corridor {
  const o = { ...DEFAULTS, ...options };
  const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const half = Math.max(o.minHalfWidth, o.widthShare * dist);
  let x0 = Math.floor(Math.min(a[0], b[0]) - half);
  let x1 = Math.ceil(Math.max(a[0], b[0]) + half);
  const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1]) - half));
  const y1 = Math.min(land.h - 1, Math.ceil(Math.max(a[1], b[1]) + half));
  if (!land.wrap) {
    x0 = Math.max(0, x0);
    x1 = Math.min(land.w - 1, x1);
  }
  const step = Math.max(1, Math.ceil(Math.sqrt(((x1 - x0 + 1) * (y1 - y0 + 1)) / o.maxCells)));
  const gw = Math.floor((x1 - x0) / step) + 1;
  const gh = Math.floor((y1 - y0) / step) + 1;
  const n = gw * gh;
  const ux = dist ? (b[0] - a[0]) / dist : 1;
  const uy = dist ? (b[1] - a[1]) / dist : 0;
  return { x0, y0, step, gw, gh, inside: new Uint8Array(n), hgt: new Float32Array(n), a, dist, ux, uy, half };
}

/** The corridor's rows `j0` … `j1 − 1` read off the land: which cells lie inside, and their heights. */
export function readCorridor(land: RidgeLand, c: Corridor, j0 = 0, j1 = c.gh) {
  const { x0, y0, step, gw, inside, hgt, a, dist, ux, uy, half } = c;
  const wrapX = (x: number) => (land.wrap ? ((x % land.w) + land.w) % land.w : x);
  for (let j = j0; j < Math.min(j1, c.gh); j++)
    for (let i = 0; i < gw; i++) {
      const x = x0 + i * step + 0.5;
      const y = y0 + j * step + 0.5;
      // (the distance to the straight piece between the points, its ends rounded)
      const t = Math.min(dist, Math.max(0, (x - a[0]) * ux + (y - a[1]) * uy));
      const d = Math.hypot(x - (a[0] + ux * t), y - (a[1] + uy * t));
      if (d > half) continue;
      const k = j * gw + i;
      inside[k] = 1;
      hgt[k] = land.heightAt(wrapX(x), y);
    }
}

/**
 * How much water would gather at each cell of the corridor, itself counted: each cell hands what
 * it has to the lowest of its eight neighbours lower than it (none: it keeps it), the highest
 * cells first.
 */
function gathered(c: Corridor): Float32Array {
  const { gw, gh, inside, hgt } = c;
  const n = gw * gh;
  const order: number[] = [];
  for (let k = 0; k < n; k++) if (inside[k]) order.push(k);
  order.sort((p, q) => hgt[q] - hgt[p]);
  const acc = new Float32Array(n);
  for (const k of order) acc[k] = 1;
  for (const k of order) {
    const i = k % gw;
    const j = (k - i) / gw;
    let to = -1;
    let drop = 0;
    for (let oy = -1; oy <= 1; oy++)
      for (let ox = -1; ox <= 1; ox++) {
        if (!ox && !oy) continue;
        const ni = i + ox;
        const nj = j + oy;
        if (ni < 0 || nj < 0 || ni >= gw || nj >= gh) continue;
        const m = nj * gw + ni;
        if (!inside[m]) continue;
        const dz = (hgt[k] - hgt[m]) / (ox && oy ? Math.SQRT2 : 1);
        if (dz > drop) {
          drop = dz;
          to = m;
        }
      }
    if (to >= 0) acc[to] += acc[k];
  }
  return acc;
}

/**
 * The way from `a` to `b` along the crest of the land between them (map cells; on a map that goes
 * round, `b` as near `a` as the way round makes it). Both ends kept as given; points in between
 * where the way bends. With no way inside the corridor, the straight piece.
 */
export function routeRidge(land: RidgeLand, a: Vec2, b: Vec2, options: RidgeOptions = {}): Vec2[] {
  if (tooShort(a, b)) return [a, b];
  const c = layCorridor(land, a, b, options);
  readCorridor(land, c);
  return ridgeWay(c, b, land.seaLevel);
}

/** Two points too near for a way to be looked for between them: the straight piece. */
export const tooShort = (a: Vec2, b: Vec2) => Math.hypot(b[0] - a[0], b[1] - a[1]) < 4;

/** The way along the crest in a corridor read (see routeRidge), from its first point to `b`; under `seaLevel` is the sea. */
export function ridgeWay(c: Corridor, b: Vec2, seaLevel: number): Vec2[] {
  const a = c.a;
  const { x0, y0, step, gw, gh, inside, hgt } = c;
  const n = gw * gh;
  let top = -Infinity;
  let low = Infinity;
  for (let k = 0; k < n; k++) {
    if (!inside[k]) continue;
    const v = hgt[k];
    if (v > top) top = v;
    if (v >= seaLevel && v < low) low = v;
  }
  if (low > top) low = top;
  const span = Math.max(1, top - low);
  const acc = gathered(c);
  let most = 1;
  for (let k = 0; k < n; k++) if (acc[k] > most) most = acc[k];
  const wet = Math.log(1 + most);
  const cost = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    if (!inside[k]) continue;
    const hn = Math.min(1, Math.max(0, (hgt[k] - low) / span));
    let v = CREST_COST + (1 - hn) ** 2 + (WATER_WEIGHT * Math.log(acc[k])) / wet;
    if (hgt[k] < seaLevel) v += SEA_COST;
    cost[k] = v;
  }
  const node = (p: Vec2) => Math.min(gh - 1, Math.max(0, Math.round((p[1] - y0 - 0.5) / step))) * gw + Math.min(gw - 1, Math.max(0, Math.round((p[0] - x0 - 0.5) / step)));
  const from = node(a);
  const to = node(b);
  // (both ends inside, whatever the rounding put them on)
  inside[from] = inside[to] = 1;
  const best = new Float32Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  const heap = new CostHeap();
  best[from] = 0;
  heap.push(0, from);
  while (heap.size) {
    const k = heap.pop();
    if (done[k]) continue;
    done[k] = 1;
    if (k === to) break;
    const i = k % gw;
    const j = (k - i) / gw;
    for (let oy = -1; oy <= 1; oy++)
      for (let ox = -1; ox <= 1; ox++) {
        if (!ox && !oy) continue;
        const ni = i + ox;
        const nj = j + oy;
        if (ni < 0 || nj < 0 || ni >= gw || nj >= gh) continue;
        const m = nj * gw + ni;
        if (done[m] || !inside[m]) continue;
        const d = best[k] + ((cost[k] + cost[m]) / 2) * (ox && oy ? Math.SQRT2 : 1);
        if (d < best[m]) {
          best[m] = d;
          prev[m] = k;
          heap.push(d, m);
        }
      }
  }
  if (prev[to] < 0 && to !== from) return [a, b];
  const way: Vec2[] = [];
  for (let k = to; k >= 0; k = prev[k]) way.push([x0 + (k % gw) * step + 0.5, y0 + Math.floor(k / gw) * step + 0.5]);
  way.reverse();
  const mid = simplifyPath(way, KEEP * step).slice(1, -1);
  return [a, ...mid, b];
}
