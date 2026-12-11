import { describe, expect, it } from 'vitest';
import type { SnapLand } from './borderSnap';
import { coastFrom, coastWays } from './coastRoute';
import type { Vec2 } from './types';

/** A grid of land drawn with '#' (water '.'), each cell `step` map cells. */
function landOf(rows: string[], step = 1, wrap = false): SnapLand {
  return { w: rows[0].length, h: rows.length, step, wrap, land: (gx, gy) => rows[gy][gx] === '#' };
}

const length = (pts: Vec2[]) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);

/** Whether every point of the way lies on the shore: a corner of the cells with land and water among the four round it. */
function onShore(land: SnapLand, pts: Vec2[]) {
  return pts.slice(1, -1).every(([x, y]) => {
    const gx = Math.round(x / land.step);
    const gy = Math.round(y / land.step);
    const four = [land.land(gx - 1, gy - 1), land.land(gx, gy - 1), land.land(gx - 1, gy), land.land(gx, gy)];
    return four.some(Boolean) && four.some((v) => !v);
  });
}

describe('the way along the shore', () => {
  const island = [
    '..................',
    '..................',
    '...############...',
    '...############...',
    '...############...',
    '...############...',
    '..................',
    '..................',
  ];

  it('round an island gives both ways, the shorter first, each by the shore from one point to the other', () => {
    const land = landOf(island);
    // (a on the north shore near its west end, b on the east shore: the shorter way is east along the north shore)
    const a: Vec2 = [5, 1.5];
    const b: Vec2 = [15.5, 4];
    const ways = coastWays(land, a, b);
    expect(ways).toHaveLength(2);
    expect(ways[0][0]).toEqual(a);
    expect(ways[0][ways[0].length - 1]).toEqual(b);
    expect(ways[1][0]).toEqual(a);
    expect(length(ways[0])).toBeLessThan(length(ways[1]));
    // the shorter one goes by the north-east corner, the other by the south-west
    expect(ways[0].some(([x, y]) => x === 15 && y === 2)).toBe(true);
    expect(ways[1].some(([x, y]) => x === 3 && y === 6)).toBe(true);
    for (const w of ways) expect(onShore(land, w.slice(1, -1).length ? w : [])).toBe(true);
  });

  it('round a peninsula the way stays by its shore', () => {
    const rows = [
      '##########',
      '##########',
      '####..####',
      '####..####',
      '##......##',
      '##......##',
      '##########',
    ];
    // (a bay: points on its two sides; the land all round it is one shore, so both ways are found)
    const land = landOf(rows);
    const ways = coastWays(land, [4.5, 3.5], [5.5, 3.5]);
    expect(ways.length).toBeGreaterThanOrEqual(1);
    expect(onShore(land, ways[0])).toBe(true);
  });

  it('between two islands finds no way', () => {
    const rows = ['..........', '.###..###.', '.###..###.', '..........'];
    expect(coastWays(landOf(rows), [1, 0.5], [8, 0.5])).toEqual([]);
  });

  it('far from any shore finds no way', () => {
    expect(coastWays(landOf(island), [1, 1], [16, 7], { reach: 1 })).toEqual([]);
  });

  it('on a map that goes round, the way crosses the edge and lies beside the first point', () => {
    const rows = ['..........', '####...###', '####...###', '..........'];
    // (one island across the east-west edge: from its north shore by the west edge to its north shore by the east edge)
    const land = landOf(rows, 2, true);
    const ways = coastWays(land, [2, 1], [18, 1]);
    expect(ways.length).toBeGreaterThanOrEqual(1);
    const short = ways[0];
    // (b given beside a: across the edge, so at x = 18 - 20 = -2)
    expect(short[short.length - 1]).toEqual([-2, 1]);
    expect(length(short)).toBeLessThan(10);
  });

  it("works at any size of the grid's cells, in map cells", () => {
    const land = landOf(island, 4);
    const ways = coastWays(land, [20, 6], [62, 16]);
    expect(ways).toHaveLength(2);
    expect(ways[0].some(([x, y]) => x === 60 && y === 8)).toBe(true);
  });

  it('walked once from a point, gives the ways to point after point as asked afresh', () => {
    const land = landOf(island);
    const from = coastFrom(land, [5, 1.5])!;
    for (const b of [[15.5, 4], [9, 6.5], [2.5, 3], [15.5, 2.5], [6, 1.5]] as Vec2[]) expect(from.ways(b)).toEqual(coastWays(land, [5, 1.5], b));
  });

  it("given the land as the map draws it, lies on the coast seen, not on the grid's steps", () => {
    // (a round island of radius 30 about (50, 50), on a grid of cells 4 wide)
    const R = 30;
    const shoreAt = (x: number, y: number) => Math.hypot(x - 50, y - 50) < R;
    const step = 4;
    const land: SnapLand = { w: 25, h: 25, step, land: (gx, gy) => shoreAt((gx + 0.5) * step, (gy + 0.5) * step) };
    const a: Vec2 = [50, 50 - R - 1];
    const b: Vec2 = [50 + R + 1, 50];
    const off = (pts: Vec2[]) => Math.max(...pts.slice(1, -1).map(([x, y]) => Math.abs(Math.hypot(x - 50, y - 50) - R)));
    const seen = coastWays(land, a, b, { shoreAt })[0];
    const grid = coastWays(land, a, b)[0];
    expect(off(seen)).toBeLessThan(0.5);
    expect(off(grid)).toBeGreaterThan(off(seen));
  });
});

