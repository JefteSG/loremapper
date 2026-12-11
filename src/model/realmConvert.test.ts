import { describe, expect, it } from 'vitest';
import { landOfGrid } from './borderSnap';
import { convertRealm } from './realmConvert';
import type { TraceGrid } from './regionTrace';
import type { Vec2 } from './types';

/** A grid of 200 × 200 cells of 2 map cells (400 × 400), land where `land(x, y)` says, in map cells. */
function gridOf(land: (x: number, y: number) => boolean, wrap = false): TraceGrid {
  const g = new Uint8Array(200 * 200);
  for (let y = 0; y < 200; y++) for (let x = 0; x < 200; x++) g[y * 200 + x] = land(x * 2 + 1, y * 2 + 1) ? 1 : 0;
  return { w: 200, h: 200, step: 2, land: g, wrap };
}
const box = (x0: number, y0: number, x1: number, y1: number): Vec2[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
];
const seeded: { seed: Vec2; points: Vec2[] }[] = [];
const conv = (outline: Vec2[], grid: TraceGrid, borders: { id: string; pts: Vec2[] }[] = []) => convertRealm(outline, { land: landOfGrid(grid), grid, borders, seeded });

describe('a realm drawn by hand made one filled between borders', () => {
  const coast = gridOf((x) => x < 300);

  it('keeps the stretch over the land, from past the shore to past the shore', () => {
    const c = conv(box(200, 100, 350, 250), coast);
    expect(c.borders).toHaveLength(1);
    const b = c.borders[0];
    expect(b.ends.map((e) => e?.kind)).toEqual(['shore', 'shore']);
    // (its ends in the water, by the shore)
    for (const p of [b.points[0], b.points[b.points.length - 1]]) expect(p[0]).toBeGreaterThanOrEqual(300);
    for (const p of [b.points[0], b.points[b.points.length - 1]]) expect(p[0]).toBeLessThan(304);
    expect(c.leaks).toBe(false);
    expect(c.pieces).toHaveLength(1);
    // (the land inside: 100 × 150)
    expect(c.landAfter).toBeGreaterThan(15000 * 0.9);
    expect(c.landAfter).toBeLessThan(15000 * 1.1);
  });

  it('a ring all over the land is one border closed on itself', () => {
    const c = conv(box(50, 50, 150, 150), coast);
    expect(c.borders).toHaveLength(1);
    const pts = c.borders[0].points;
    expect(pts[0]).toEqual(pts[pts.length - 1]);
    expect(c.borders[0].ends).toEqual([null, null]);
    expect(c.landAfter).toBeGreaterThan(10000 * 0.9);
    expect(c.landAfter).toBeLessThan(10000 * 1.1);
  });

  it('leaves out the stretch along a border there, its ends put on it', () => {
    const wall = { id: 'wall', pts: [[100, 0], [100, 400]] as Vec2[] };
    const c = conv(box(100, 50, 200, 150), coast, [wall]);
    expect(c.borders).toHaveLength(1);
    const b = c.borders[0];
    expect(b.ends.map((e) => (e?.kind === 'border' ? e.id : e?.kind))).toEqual(['wall', 'wall']);
    expect(b.points[0][0]).toBeCloseTo(100, 5);
    expect(b.points[b.points.length - 1][0]).toBeCloseTo(100, 5);
    // (no point of it along the wall)
    expect(b.points.slice(1, -1).every((p) => p[0] > 102)).toBe(true);
    expect(c.leaks).toBe(false);
    expect(c.landAfter).toBeGreaterThan(10000 * 0.9);
  });

  it('leaves out a stretch that bows off a border and comes back to it', () => {
    const wall = { id: 'wall', pts: [[100, 0], [100, 400]] as Vec2[] };
    // (its west side 2 cells off the wall at its ends, 7 in the middle)
    const outline: Vec2[] = [[102, 50], [200, 50], [200, 150], [102, 150], [107, 100]];
    const c = conv(outline, coast, [wall]);
    expect(c.borders).toHaveLength(1);
    expect(c.borders[0].points.slice(1, -1).every((p) => p[0] > 150 || p[1] < 60 || p[1] > 140)).toBe(true);
  });

  it('an outline over the sea keeps nothing', () => {
    const c = conv(box(320, 100, 380, 200), coast);
    expect(c.borders).toHaveLength(0);
    expect(c.pieces).toHaveLength(0);
  });

  it('leaves out a stretch that only grazes a cape', () => {
    // (an islet the outline's east side runs over for 4 cells, out in the sea)
    const cape = gridOf((x, y) => x < 300 || (x > 344 && x < 356 && y > 170 && y < 174));
    const c = conv(box(200, 100, 350, 250), cape);
    expect(c.borders).toHaveLength(1);
  });

  it('on a map that goes round, across its edge', () => {
    const round = gridOf(() => true, true);
    const c = conv(box(350, 100, 450, 200), round);
    expect(c.borders).toHaveLength(1);
    expect(c.leaks).toBe(false);
    expect(c.landAfter).toBeGreaterThan(10000 * 0.9);
    expect(c.landAfter).toBeLessThan(10000 * 1.1);
  });
});
