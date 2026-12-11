import { describe, expect, it } from 'vitest';
import { inside, innerPoints, innerSeed, lassoPieces, nextRealmColor, REALM_COLORS } from './lassoRealm';
import type { Vec2 } from './types';

describe('a realm drawn round', () => {
  const square: Vec2[] = [
    [0, 0],
    [100, 0],
    [100, 100],
    [0, 100],
  ];

  it('tells a point inside the outline', () => {
    expect(inside(square, 50, 50)).toBe(true);
    expect(inside(square, 150, 50)).toBe(false);
    // (an outline closed by its first point given again counts the same)
    expect(inside([...square, [0, 0]], 50, 50)).toBe(true);
  });

  it('fills from land inside the outline, as far from its sides as can be', () => {
    const seed = innerSeed(square, () => true)!;
    expect(Math.abs(seed[0] - 50)).toBeLessThan(3);
    expect(Math.abs(seed[1] - 50)).toBeLessThan(3);
  });

  it('fills from land only: the sea inside the outline (a bay drawn round) is passed over', () => {
    // (the east half is sea)
    const seed = innerSeed(square, (x) => x < 50)!;
    expect(seed[0]).toBeLessThan(50);
  });

  it('a thin outline, drawn as an L: the seed lies inside it, not in the corner it leaves out', () => {
    const ell: Vec2[] = [
      [0, 0],
      [20, 0],
      [20, 80],
      [100, 80],
      [100, 100],
      [0, 100],
    ];
    const seed = innerSeed(ell, () => true)!;
    expect(inside(ell, seed[0], seed[1])).toBe(true);
  });

  it('no land inside, no seed', () => {
    expect(innerSeed(square, () => false)).toBeNull();
    expect(innerSeed(square.slice(0, 2), () => true)).toBeNull();
  });

  it('takes the next colour no realm has, then the one fewest have', () => {
    expect(nextRealmColor([])).toBe(REALM_COLORS[0]);
    expect(nextRealmColor([REALM_COLORS[0].toUpperCase(), REALM_COLORS[1]])).toBe(REALM_COLORS[2]);
    expect(nextRealmColor([...REALM_COLORS, REALM_COLORS[0]])).toBe(REALM_COLORS[1]);
  });

  it('fills each piece of land inside the outline, from its point deepest inside', () => {
    // (the outline's land: two islands, x < 40 and x > 60, the sea between)
    const square: Vec2[] = [[0, 0], [100, 0], [100, 100], [0, 100]];
    const { points, cell } = innerPoints(square, (x) => x < 40 || x > 60, 20);
    const west = { area: 4000 };
    const east = { area: 3900 };
    const res = lassoPieces(points, cell, (i) => ({ key: points[i].at[0] < 50 ? 0 : 1, region: points[i].at[0] < 50 ? west : east, taken: null }));
    expect(res.pieces.map((p) => p.region)).toEqual([west, east]);
    expect(res.leaks).toBe(false);
    expect(res.pieces[0].seed[0]).toBeLessThan(40);
    expect(res.pieces[1].seed[0]).toBeGreaterThan(60);
  });

  it('a region much larger than the land inside the outline leaks: the outline does not close', () => {
    const square: Vec2[] = [[0, 0], [100, 0], [100, 100], [0, 100]];
    const { points, cell } = innerPoints(square, () => true, 20);
    const res = lassoPieces(points, cell, () => ({ key: 0, region: { area: 50_000 }, taken: null }));
    expect(res.leaks).toBe(true);
  });

  it('leaves out the land of realms filled already, and slivers under a hundredth', () => {
    const square: Vec2[] = [[0, 0], [100, 0], [100, 100], [0, 100]];
    const { points, cell } = innerPoints(square, () => true, 20);
    const realm = { name: 'Old' };
    const main = { area: 9000 };
    const sliver = { area: 50 };
    const res = lassoPieces(points, cell, (i) => {
      const [x, y] = points[i].at;
      if (x > 90) return { key: 9, region: { area: 900 }, taken: realm };
      return x < 3 && y < 10 ? { key: 2, region: sliver, taken: null } : { key: 1, region: main, taken: null };
    });
    expect(res.pieces.map((p) => p.region)).toEqual([main]);
    expect(res.taken).toEqual([realm]);
  });
});

