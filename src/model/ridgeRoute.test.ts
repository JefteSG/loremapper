import { describe, expect, it } from 'vitest';
import { layCorridor, readCorridor, ridgeWay, routeRidge, type RidgeLand } from './ridgeRoute';
import type { Vec2 } from './types';

/** A ridge whose crest runs along `crest(x)`, `top` m over a plain of 100 m, `half` cells wide at half its height. */
function ridgeLand(crest: (x: number) => number, w = 300, h = 300, top = 2000, half = 8, wrap = false): RidgeLand {
  return { w, h, seaLevel: 0, wrap, heightAt: (x, y) => 100 + top * Math.exp(-(((y - crest(x)) / half) ** 2)) };
}

/** How far the way strays from the crest, at worst and on average, cells (each piece of it walked in steps of a cell). */
function stray(way: Vec2[], crest: (x: number) => number) {
  let worst = 0;
  let sum = 0;
  let count = 0;
  for (let i = 1; i < way.length; i++) {
    const [ax, ay] = way[i - 1];
    const [bx, by] = way[i];
    const m = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay)));
    for (let s = 0; s < m; s++) {
      const x = ax + ((bx - ax) * s) / m;
      const y = ay + ((by - ay) * s) / m;
      const d = Math.abs(y - crest(x));
      worst = Math.max(worst, d);
      sum += d;
      count++;
    }
  }
  return { worst, mean: sum / count };
}

describe('a border along the crest, in a corridor', () => {
  it('follows a winding crest round its bends, not the straight line', () => {
    // (a crest swinging 45 cells either way every 160: the straight line between the ends is far off it)
    const crest = (x: number) => 150 + 45 * Math.sin((x / 80) * Math.PI);
    const way = routeRidge(ridgeLand(crest), [10, crest(10)], [290, crest(290)]);
    expect(way[0]).toEqual([10, crest(10)]);
    expect(way[way.length - 1]).toEqual([290, crest(290)]);
    const s = stray(way, crest);
    expect(s.mean).toBeLessThan(1.5);
    expect(s.worst).toBeLessThan(4);
  });

  it('keeps to the divide through a saddle, not round it by the valley', () => {
    // (the crest falls to a saddle a fifth of its height in the middle)
    const crest = (x: number) => 150 + 20 * Math.sin(x / 40);
    const base = ridgeLand(crest);
    const saddle: RidgeLand = { ...base, heightAt: (x, y) => 100 + (base.heightAt(x, y) - 100) * (1 - 0.8 * Math.exp(-(((x - 150) / 15) ** 2))) };
    const way = routeRidge(saddle, [20, crest(20)], [280, crest(280)]);
    expect(stray(way, crest).worst).toBeLessThan(4);
  });

  it('crosses the edge of a map that goes round', () => {
    // (a crest that meets itself across the edge: two whole swings round the map)
    const crest = (x: number) => 100 + 10 * Math.sin((x / 100) * Math.PI);
    const land = ridgeLand(crest, 200, 200, 2000, 8, true);
    const way = routeRidge(land, [170, crest(170)], [240, crest(240)]);
    expect(way.every(([x]) => x >= 160 && x <= 250)).toBe(true);
    expect(stray(way, crest).worst).toBeLessThan(4);
  });

  it('keeps off the sea where land goes round it', () => {
    // (an island ridge cut by a strait: the way between two points on it stays on the ridge's land, the strait crossed where it must be)
    const crest = () => 100;
    const base = ridgeLand(crest, 200, 200);
    const land: RidgeLand = { ...base, seaLevel: 50, heightAt: (x, y) => (Math.abs(y - 100) > 30 ? 0 : base.heightAt(x, y)) };
    const way = routeRidge(land, [20, 100], [180, 100]);
    expect(way.every(([, y]) => Math.abs(y - 100) < 30)).toBe(true);
  });

  it('two points close together are joined straight', () => {
    expect(routeRidge(ridgeLand(() => 100), [50, 100], [52, 101])).toEqual([
      [50, 100],
      [52, 101],
    ]);
  });

  it('read a few rows at a time, the corridor gives the same way', () => {
    const crest = (x: number) => 150 + 45 * Math.sin(x / 40);
    const land = ridgeLand(crest);
    const a: Vec2 = [20, crest(20)];
    const b: Vec2 = [280, crest(280)];
    const c = layCorridor(land, a, b);
    for (let j = 0; j < c.gh; j += 7) readCorridor(land, c, j, j + 7);
    expect(ridgeWay(c, b, land.seaLevel)).toEqual(routeRidge(land, a, b));
  });
});
