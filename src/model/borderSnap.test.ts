import { describe, expect, it } from 'vitest';
import { landOfGrid, snapBorderEnd, type SnapLine } from './borderSnap';
import { traceRegions, type TraceGrid } from './regionTrace';
import type { Vec2 } from './types';

/** An island: land everywhere but a rim of sea `rim` cells wide (on a map that goes round, a rim north and south only). */
function island(w: number, h: number, rim = 4, wrap = false): TraceGrid {
  const land = new Uint8Array(w * h);
  for (let y = rim; y < h - rim; y++) for (let x = wrap ? 0 : rim; x < (wrap ? w : w - rim); x++) land[y * w + x] = 1;
  return { w, h, step: 1, land, wrap };
}

/** The grid with a lake: water over the cells x0 ≤ x < x1, y0 ≤ y < y1. */
function withLake(g: TraceGrid, x0: number, y0: number, x1: number, y1: number): TraceGrid {
  const land = g.land.slice();
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) land[y * g.w + x] = 0;
  return { ...g, land };
}

/** A border's end put as drawing does: on what is near it, if anything. */
function snapped(line: Vec2[], reach: number, others: SnapLine[], grid: TraceGrid): Vec2[] {
  const out = line.slice();
  for (const i of [0, out.length - 1]) {
    const s = snapBorderEnd(out[i], reach, others, landOfGrid(grid));
    if (s) out[i] = s.at;
  }
  return out;
}

/** Whether the land about two points lies in two realms, filled between these borders. */
function apart(grid: TraceGrid, borders: Vec2[][], a: Vec2, b: Vec2): boolean {
  const [ra, rb] = traceRegions(grid, borders, [a, b], 0.3);
  return !!ra && !!rb && rb.first === 1;
}

describe('a border’s end put on what closes it', () => {
  const g = island(60, 40);
  const across: SnapLine = { id: 'a', pts: [[30, 0], [30, 40]] };

  it('drawn near another border, on its line', () => {
    expect(snapBorderEnd([26, 20], 6, [across], landOfGrid(g))).toEqual({ kind: 'border', id: 'a', at: [30, 20] });
  });

  it('drawn near another border’s end, on that very point', () => {
    const half: SnapLine = { id: 'h', pts: [[30, 0], [30, 20]] };
    expect(snapBorderEnd([27, 23], 6, [half], landOfGrid(g))).toEqual({ kind: 'border', id: 'h', at: [30, 20] });
  });

  it('another border near before the shore near', () => {
    const coastal: SnapLine = { id: 'c', pts: [[8, 0], [8, 40]] };
    expect(snapBorderEnd([6, 20], 6, [coastal], landOfGrid(g))?.kind).toBe('border');
  });

  it('drawn near the shore, in the water just past it', () => {
    const s = snapBorderEnd([7, 20], 6, [], landOfGrid(g));
    expect(s?.kind).toBe('shore');
    const [x, y] = s!.at;
    expect(g.land[Math.floor(y) * g.w + Math.floor(x)]).toBe(0);
    expect(x).toBeCloseTo(3.5);
    expect(y).toBeCloseTo(20.5);
  });

  it('drawn in the water by the shore, where it was put', () => {
    expect(snapBorderEnd([2, 20], 6, [], landOfGrid(g))).toEqual({ kind: 'shore', at: [2, 20] });
  });

  it('far from any border and any water, where it was drawn', () => {
    expect(snapBorderEnd([20, 20], 6, [across], landOfGrid(g))).toBeNull();
    expect(snapBorderEnd([20, 20], 6, [], landOfGrid(g))).toBeNull();
  });

  it('on a map that goes round, a border across its edge is met beside the end', () => {
    const round = island(60, 40, 4, true);
    const edge: SnapLine = { id: 'e', pts: [[1, 0], [1, 40]] };
    expect(snapBorderEnd([58, 20], 6, [edge], landOfGrid(round))).toEqual({ kind: 'border', id: 'e', at: [61, 20] });
    // (and a line drawn on across the edge, its points past it, beside an end on the other side)
    const past: SnapLine = { id: 'p', pts: [[57, 0], [63, 40]] };
    const s = snapBorderEnd([1, 20], 6, [past], landOfGrid(round));
    expect(s?.kind).toBe('border');
    expect(s!.at[0]).toBeCloseTo(0, 1);
  });
});

describe('a realm filled between borders whose ends were put on what closes them does not run out', () => {
  it('an end put on another border', () => {
    const g = island(60, 40);
    const across: Vec2[] = [[30, 0], [30, 40]];
    // (it stops 12 cells short: too far to be carried on to the other border by itself)
    const short: Vec2[] = [[0, 20], [18, 20]];
    expect(apart(g, [across, short], [10, 10], [10, 30])).toBe(false);
    const put = snapped(short, 14, [{ id: 'a', pts: across }], g);
    expect(put[1]).toEqual([30, 20]);
    expect(apart(g, [across, put], [10, 10], [10, 30])).toBe(true);
  });

  it('an end put at the shore', () => {
    const g = island(60, 40);
    const short: Vec2[] = [[20, 0], [20, 24]];
    expect(apart(g, [short], [10, 20], [30, 20])).toBe(false);
    const put = snapped(short, 14, [], g);
    expect(apart(g, [put], [10, 20], [30, 20])).toBe(true);
  });

  it('a border across the edge of a map that goes round', () => {
    const g = island(60, 40, 4, true);
    // from the north shore to the south, on across the edge: its points past it, as drawing keeps them
    const slant: Vec2[] = [[55, 0], [65, 40]];
    expect(apart({ ...g, wrap: false }, [slant], [0.5, 30], [5, 30])).toBe(false);
    expect(apart(g, [slant], [0.5, 30], [5, 30])).toBe(true);
    // and on this side of the edge, as before
    expect(apart(g, [slant], [55, 10], [59, 10])).toBe(true);
    // its end put at the shore, past the edge
    const short: Vec2[] = [[55, 0], [62.5, 30]];
    const put = snapped(short, 8, [], g);
    expect(put[1][1]).toBeGreaterThanOrEqual(36);
    expect(apart(g, [put], [0.5, 30], [5, 30])).toBe(true);
  });

  it('two borders ending in a lake part the land between them', () => {
    const g = withLake(island(60, 80), 24, 36, 36, 45);
    // from the north shore to 10 cells short of the lake, and from the south shore to 9 short of it
    const north: Vec2[] = [[30, 0], [30, 26]];
    const south: Vec2[] = [[30, 80], [30, 54]];
    expect(apart(g, [north, south], [10, 40], [50, 40])).toBe(false);
    const n = snapped(north, 12, [], g);
    const s = snapped(south, 12, [], g);
    // (each into the lake, not back to the sea it came from)
    expect(n[1][1]).toBeGreaterThanOrEqual(36);
    expect(s[1][1]).toBeLessThan(45);
    expect(apart(g, [n, s], [10, 40], [50, 40])).toBe(true);
  });
});
