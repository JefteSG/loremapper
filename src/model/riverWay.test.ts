import { describe, expect, it } from 'vitest';
import { nearestRiver, riverFrom, riverNetOf } from './riverWay';
import type { Vec2 } from './types';

/** A river winding east: a point every unit, swinging north and south. */
const winding = (x0: number, x1: number, y: number): Vec2[] => {
  const out: Vec2[] = [];
  for (let x = x0; x <= x1; x++) out.push([x, y + 6 * Math.sin(x / 5)]);
  return out;
};

/** Whether every point of the way lies on one of the lines (on a segment of it, to a hair). */
function onLines(way: Vec2[], lines: Vec2[][]) {
  return way.every((p) =>
    lines.some((l) =>
      l.some((q, i) => {
        if (i === 0) return false;
        const a = l[i - 1];
        const dx = q[0] - a[0];
        const dy = q[1] - a[1];
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
        return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy)) < 1e-6;
      }),
    ),
  );
}

describe('the way along a river', () => {
  const main = winding(0, 100, 50);

  it('between two points by one river, runs on the river itself, every bend', () => {
    const net = riverNetOf([main]);
    const a = nearestRiver(net, [10, 40], 15)!;
    const b = nearestRiver(net, [80, 60], 15)!;
    const way = riverFrom(net, a).wayTo(b)!;
    expect(onLines(way, [main])).toBe(true);
    expect(way[0]).toEqual(a.at);
    expect(way[way.length - 1]).toEqual(b.at);
    // (as long as the river between them, far longer than the straight line)
    const len = way.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - way[i][0], p[1] - way[i][1]), 0);
    expect(len).toBeGreaterThan(1.15 * Math.hypot(b.at[0] - a.at[0], b.at[1] - a.at[1]));
  });

  it('from a tributary to the river it flows into, goes by the confluence', () => {
    // (a tributary from the north, ending on the main river at x = 50)
    const trib: Vec2[] = [];
    for (let y = 0; y <= 50 + 6 * Math.sin(10); y++) trib.push([50, y]);
    trib.push([50, 50 + 6 * Math.sin(10)]);
    const net = riverNetOf([main, trib]);
    const a = nearestRiver(net, [52, 5], 5)!;
    const b = nearestRiver(net, [90, 50], 15)!;
    expect(a.line).toBe(1);
    expect(b.line).toBe(0);
    const way = riverFrom(net, a).wayTo(b)!;
    expect(way).not.toBeNull();
    expect(onLines(way, [main, trib])).toBe(true);
    expect(way.some((p) => Math.abs(p[0] - 50) < 1.01 && Math.abs(p[1] - (50 + 6 * Math.sin(10))) < 1.5)).toBe(true);
  });

  it('between rivers that do not join, finds no way', () => {
    const other = winding(0, 100, 150);
    const net = riverNetOf([main, other]);
    const a = nearestRiver(net, [10, 50], 15)!;
    const b = nearestRiver(net, [10, 150], 15)!;
    expect(riverFrom(net, a).wayTo(b)).toBeNull();
  });

  it('finds no river beyond reach', () => {
    const net = riverNetOf([main]);
    expect(nearestRiver(net, [50, 90], 10)).toBeNull();
  });

  it('worked out once from a point, gives the way to point after point', () => {
    const net = riverNetOf([main]);
    const a = nearestRiver(net, [20, 50], 15)!;
    const from = riverFrom(net, a);
    for (const x of [5, 30, 60, 99]) {
      const b = nearestRiver(net, [x, 50], 15)!;
      expect(from.wayTo(b)).toEqual(riverFrom(net, a).wayTo(b));
    }
  });

  it('on a map that goes round, finds a river across its edge, beside the point asked', () => {
    // (the map 200 wide: the river near x = 195, the point asked at x = -3)
    const edge = winding(180, 199, 50);
    const net = riverNetOf([edge]);
    const q = nearestRiver(net, [-3, 50 + 6 * Math.sin(197 / 5)], 5, 200)!;
    expect(q).not.toBeNull();
    expect(q.at[0] + q.shift).toBeCloseTo(-3, 0);
  });
});
