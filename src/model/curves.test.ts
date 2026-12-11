import { describe, expect, it } from 'vitest';
import { fixedOutline, keepTraced, outlineCurve, pathLine, TRACE_CLOSE, TRACE_TOLERANCE } from './curves';
import type { Vec2 } from './types';

/** A ring of `n` points about (50, 50). */
const ring = (n: number, r = 20): Vec2[] => Array.from({ length: n }, (_, i) => [50 + r * Math.cos((2 * Math.PI * i) / n), 50 + r * Math.sin((2 * Math.PI * i) / n)]);

describe('outlines kept as traced', () => {
  it('an outline drawn before is still a smooth curve through its points', () => {
    const pts = ring(6);
    const out = outlineCurve({ points: pts }, 1);
    expect(out.length).toBeGreaterThan(pts.length);
  });

  it('an outline drawn straight from point to point passes only through its own points', () => {
    const pts = ring(40);
    const out = outlineCurve({ points: pts, corners: true }, 4);
    const own = new Set(pts.map((p) => p.join()));
    expect(out.every((p) => own.has(p.join()))).toBe(true);
  });

  it('an outline of many points drawn straight can still be edited point by point', () => {
    const pts = ring(500);
    expect(fixedOutline({ points: pts })).toBe(true);
    expect(fixedOutline({ points: pts, corners: true })).toBe(false);
    expect(fixedOutline({ points: pts, corners: true, seed: [50, 50] })).toBe(true);
  });

  it('a border drawn straight runs straight between its points', () => {
    const pts: Vec2[] = [
      [0, 0],
      [10, 0],
      [10, 10],
    ];
    const line = pathLine({ points: pts, corners: true }, 1, 2);
    // (no point of it swings out of the two straight pieces)
    expect(line.every(([x, y]) => (y === 0 && x >= 0 && x <= 10) || (x === 10 && y >= 0 && y <= 10))).toBe(true);
  });
});

describe('a stroke kept as traced', () => {
  it('keeps its bends, however small on the screen, and drops points on a straight line', () => {
    // a straight run of points, then a bend a third of a cell deep
    const stroke: Vec2[] = [...Array.from({ length: 20 }, (_, i) => [i * 0.5, 0] as Vec2), [10.5, 0.33], [11, 0], [11.5, 0]];
    const kept = keepTraced(stroke, false);
    expect(kept.length).toBeLessThan(stroke.length);
    expect(kept.some(([, y]) => y === 0.33)).toBe(true);
  });

  it('drops a jog nearer the line than the tolerance, in cells', () => {
    const stroke: Vec2[] = [
      [0, 0],
      [5, TRACE_TOLERANCE / 2],
      [10, 0],
    ];
    expect(keepTraced(stroke, false)).toEqual([
      [0, 0],
      [10, 0],
    ]);
  });

  it('a lasso does not end on a point that comes back to its first', () => {
    const stroke: Vec2[] = [...ring(40), [50 + 20, 50 + TRACE_CLOSE / 2]];
    const kept = keepTraced(stroke, true);
    const [fx, fy] = kept[0];
    const [lx, ly] = kept[kept.length - 1];
    expect(Math.hypot(lx - fx, ly - fy)).toBeGreaterThanOrEqual(TRACE_CLOSE);
  });
});
