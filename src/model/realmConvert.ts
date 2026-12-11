/**
 * A realm drawn by hand (its outline its own points) made a realm filled between borders, as the
 * Border tool makes one drawn round (see lassoTrace.ts, lassoRealm.ts): the stretches of its outline
 * over the land become borders, each from past the shore or from a border it meets to past the
 * shore or a border again; the stretches over the water, and those along a border there already,
 * are left out (the realm ends at the sea by itself, and at the border there). Its land is then
 * the land inside, as far as those borders, the borders there and the shore, filled from its point
 * deepest inside. Worked out here without changing anything, so the app can say before and after
 * how the realm comes out (the Territory inspector's «Convert to borders») and the map's MCP server
 * can do the same (convert_territory).
 */
import { distToSegment, simplifyPath } from '../core/math';
import type { BorderEnd, SnapLand, SnapLine } from './borderSnap';
import type { KeptBorder } from './borderDraft';
import { innerPoints, lassoPieces, type LassoPiece } from './lassoRealm';
import { traceLasso } from './lassoTrace';
import type { TraceGrid, TracedRegion } from './regionTrace';
import type { Vec2 } from './types';

/** How finely the outline is looked at, in the land grid's cells. */
const SAMPLE_CELLS = 0.5;
/** How near a border, in the land grid's cells, the outline runs along it. */
const ALONG_CELLS = 1.5;
/**
 * How far off a border, in the land grid's cells, a stretch from that border back to it may stray
 * and still be along it (an outline drawn by hand along a border bows off it now and then).
 */
const STRAY_CELLS = 5;
/** How short a stretch over the land is left out, in the land grid's cells (the outline grazing a cape). */
const SHORT_CELLS = 3;
/** How far a border kept may stand off the outline, in map cells, its points thinned. */
const THIN = 0.25;

/** What the conversion is given: the land as the fill sees it, the borders there, the realms filled already. */
export interface ConvertLand<T> {
  /** The land, cell by cell (realmLand.ts fillLand). */
  land: SnapLand;
  /** The same land as a grid read already, to trace the realm over (realmLand.ts landGrid). */
  grid: TraceGrid;
  /** The borders there, as drawn. */
  borders: SnapLine[];
  /** The realms filled between borders already. */
  seeded: T[];
}

export interface Conversion<T> {
  /** The borders to be kept, each with what its ends stand on. */
  borders: KeptBorder<BorderEnd>[];
  /** The realm's pieces of land, the largest first, each filled from its point deepest inside. */
  pieces: LassoPiece<TracedRegion>[];
  /** The land filled runs out of the outline: a border does not close it. */
  leaks: boolean;
  /** The realms filled already the outline falls in (their land left to them), and those whose outline the new borders change. */
  taken: T[];
  cut: T[];
  /** The land inside the outline before, and the land of the pieces after, in square map cells. */
  landBefore: number;
  landAfter: number;
}

type Sample = { at: Vec2; water: boolean; along: { id: string; at: Vec2 } | null };

/**
 * The conversion of a realm whose outline, as drawn, is `outline` (a ring, its first point not
 * given again, its points continuous across the edge of a map that goes round).
 */
export function convertRealm<T extends { seed: Vec2; points: Vec2[] }>(outline: Vec2[], g: ConvertLand<T>): Conversion<T> {
  const { land } = g;
  const span = land.wrap ? land.w * land.step : 0;
  const wrapX = (x: number) => (span ? ((x % span) + span) % span : x);
  const isLand = (x: number, y: number) => {
    const gx = Math.floor(wrapX(x) / land.step);
    const gy = Math.floor(y / land.step);
    return gx >= 0 && gx < land.w && gy >= 0 && gy < land.h && land.land(gx, gy);
  };
  const ring = outline.length > 1 && outline[0][0] === outline.at(-1)![0] && outline[0][1] === outline.at(-1)![1] ? outline.slice(0, -1) : outline;
  const samples = sampleRing(ring, SAMPLE_CELLS * land.step).map((at) => ({ at, water: !isLand(at[0], at[1]), along: alongBorder(at, g.borders, ALONG_CELLS * land.step, span) }) as Sample);
  const lineOf = new Map(g.borders.map((b) => [b.id, b.pts]));
  const kept = landStretches(samples, SHORT_CELLS * land.step).filter((k) => !strays(k, lineOf, STRAY_CELLS * land.step, span));

  // the land inside, as far as the new borders, the borders there and the shore
  const inner = innerPoints([...ring, ring[0]], isLand);
  const at = inner.points.map((p) => ({ ...p, at: [wrapX(p.at[0]), p.at[1]] as Vec2 })).sort((p, q) => q.depth - p.depth);
  const lines = kept.map((k) => k.points);
  const { regionOf, cut } = traceLasso(g.grid, g.borders.map((b) => b.pts), lines, at.map((p) => p.at), g.seeded, at.map((p) => p.depth));
  const { pieces, taken, leaks } = lassoPieces(at, inner.cell, regionOf);
  return { borders: kept, pieces, leaks, taken, cut, landBefore: inner.points.length * inner.cell, landAfter: pieces.reduce((s, p) => s + p.region.area, 0) };
}

/** Whether a stretch runs from a border back to the same border, never farther from it than `far`: it is along it, no border of its own. */
function strays(k: KeptBorder<BorderEnd>, lineOf: Map<string, Vec2[]>, far: number, span: number): boolean {
  const [a, b] = k.ends;
  if (a?.kind !== 'border' || b?.kind !== 'border' || a.id !== b.id) return false;
  const line = lineOf.get(a.id);
  if (!line) return false;
  const one = [{ id: a.id, pts: line }];
  return k.points.every((p) => !!alongBorder(p, one, far, span));
}

/** Points along the ring, `step` apart at most, its corners among them; the last back by the first. */
function sampleRing(ring: Vec2[], step: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 0; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

/** The border `p` runs along, within `reach`, and the nearest point of its line (beside `p` on a map that goes round). */
function alongBorder(p: Vec2, borders: SnapLine[], reach: number, span: number): { id: string; at: Vec2 } | null {
  let best: { id: string; at: Vec2; d: number } | null = null;
  for (const b of borders) {
    for (let i = 1; i < b.pts.length; i++) {
      const s = span ? span * Math.round((p[0] - b.pts[i][0]) / span) : 0;
      const ax = b.pts[i - 1][0] + s;
      const ay = b.pts[i - 1][1];
      const bx = b.pts[i][0] + s;
      const by = b.pts[i][1];
      if (Math.min(ax, bx) - reach > p[0] || Math.max(ax, bx) + reach < p[0] || Math.min(ay, by) - reach > p[1] || Math.max(ay, by) + reach < p[1]) continue;
      const d = distToSegment(p[0], p[1], ax, ay, bx, by);
      if (d > reach || (best && d >= best.d)) continue;
      const dx = bx - ax;
      const dy = by - ay;
      const t = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / (dx * dx + dy * dy || 1)));
      best = { id: b.id, at: [ax + t * dx, ay + t * dy], d };
    }
  }
  return best && { id: best.id, at: best.at };
}

/**
 * The stretches of the ring over the land, along no border: each a border from the sample before
 * it (in the water past the shore, or on the border it leaves) to the sample after it. A ring all
 * over the land, along no border, is one border closed on itself. Stretches shorter than `short`
 * are left out.
 */
function landStretches(samples: Sample[], short: number): KeptBorder<BorderEnd>[] {
  const n = samples.length;
  const free = (s: Sample) => !s.water && !s.along;
  const first = samples.findIndex((s) => !free(s));
  if (first < 0) {
    const pts = simplifyPath([...samples.map((s) => s.at), samples[0].at], THIN);
    return pts.length >= 4 ? [{ points: pts, ends: [null, null] }] : [];
  }
  const out: KeptBorder<BorderEnd>[] = [];
  const endOf = (s: Sample): { at: Vec2; end: BorderEnd } => (s.along ? { at: s.along.at, end: { kind: 'border', id: s.along.id, at: s.along.at } } : { at: s.at, end: { kind: 'shore', at: s.at } });
  // (walked round from a sample that is not free, so no stretch runs across the ring's start)
  for (let k = 0; k < n; ) {
    const i = (first + k) % n;
    if (!free(samples[i])) {
      k++;
      continue;
    }
    const run: Vec2[] = [];
    let j = k;
    while (j < n && free(samples[(first + j) % n])) run.push(samples[(first + j++) % n].at);
    const before = samples[(first + k - 1 + n) % n];
    const after = samples[(first + j) % n];
    const a = endOf(before);
    const b = endOf(after);
    const line = [a.at, ...run, b.at];
    if (length(line) >= short) out.push({ points: simplifyPath(line, THIN), ends: [{ ...a.end, at: line[0] }, { ...b.end, at: line[line.length - 1] }] });
    k = j;
  }
  return out;
}

const length = (pts: Vec2[]) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - pts[i - 1][0], p[1] - pts[i - 1][1]) : 0), 0);
