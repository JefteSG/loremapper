import { describe, expect, it } from 'vitest';
import { traceLasso } from './lassoTrace';
import { traceRegions, type TraceGrid } from './regionTrace';
import type { Vec2 } from './types';

describe('the regions a lasso falls in', () => {
  // all land, 400 × 400 map cells in cells of 2
  const grid: TraceGrid = { w: 200, h: 200, step: 2, land: new Uint8Array(200 * 200).fill(1) };
  const ring: Vec2[] = [
    [100, 100],
    [200, 95],
    [205, 190],
    [95, 195],
    [100, 100],
  ];
  // the deepest point inside, and one by the ring's corner that the grid puts on its far side
  const points: Vec2[] = [
    [150, 145],
    [94, 196.5],
  ];

  it('traced from every point, one by the line may fill the land outside', () => {
    const r = traceLasso(grid, [], [ring], points, []);
    expect(r.regionOf(1)?.key).toBe(1);
    expect(r.regionOf(1)!.region.area).toBeGreaterThan(10 * r.regionOf(0)!.region.area);
  });

  it('given how deep the points lie, those too near the lines are not traced from', () => {
    const r = traceLasso(grid, [], [ring], points, [], [48, 1.1]);
    expect(r.regionOf(0)?.key).toBe(0);
    expect(r.regionOf(1)).toBeNull();
  });

  it('a point near the lines is of the region that holds it', () => {
    const r = traceLasso(grid, [], [ring], [points[0], [102, 104]], [], [48, 1.5]);
    expect(r.regionOf(1)?.key).toBe(0);
  });

  it('with no point deep enough, every point is traced from', () => {
    const r = traceLasso(grid, [], [ring], points, [], [1, 1]);
    expect(r.regionOf(0)?.key).toBe(0);
    expect(r.regionOf(1)?.key).toBe(1);
  });

  it('a realm filled already is cut only if its land changes by more than a few cells', () => {
    // (a realm west of a wall, filled already; a ring east of it, its side on the wall)
    const wall: Vec2[] = [
      [100, 0],
      [100, 400],
    ];
    const west = traceRegions(grid, [wall], [[50, 200]])[0]!;
    const realm = { seed: [50, 200] as Vec2, points: west.points };
    const touching: Vec2[] = [
      [100, 150],
      [200, 150],
      [200, 250],
      [100, 250],
    ];
    expect(traceLasso(grid, [wall], [touching], [[150, 200]], [realm]).cut).toEqual([]);
    const across: Vec2[] = [
      [60, 150],
      [200, 150],
      [200, 250],
      [60, 250],
      [60, 150],
    ];
    expect(traceLasso(grid, [wall], [across], [[150, 200]], [realm]).cut).toEqual([realm]);
  });
});
