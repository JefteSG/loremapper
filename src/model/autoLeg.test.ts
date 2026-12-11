import { describe, expect, it } from 'vitest';
import { autoWay, crestShare, type AutoWays } from './autoLeg';
import type { Vec2 } from './types';

/** A ridge along y = 50, 2,000 m high, falling 100 m a cell on each side; plain at 0. */
const ridgeLand = (_x: number, y: number) => Math.max(0, 2000 - 100 * Math.abs(y - 50));
const none = () => null;
const ways = (w: Partial<AutoWays>): AutoWays => ({ coast: none, river: none, ridge: none, heightAt: ridgeLand, ...w });

describe('the automatic piece', () => {
  it('reads a way along a crest as on a crest, one across the slope and one on the plain as not', () => {
    expect(crestShare([[0, 50], [100, 50]], ridgeLand)).toBeGreaterThan(0.95);
    expect(crestShare([[0, 30], [0, 70]], ridgeLand)).toBeLessThan(0.3);
    expect(crestShare([[0, 200], [100, 200]], ridgeLand)).toBe(0);
  });

  it('takes the shore first, then a river, then a crest, then the straight line', () => {
    const a: Vec2 = [0, 50];
    const b: Vec2 = [100, 50];
    const shore: Vec2[] = [a, [50, 60], b];
    const river: Vec2[] = [a, [50, 70], b];
    const crest: Vec2[] = [a, [50, 50], b];
    expect(autoWay(a, b, ways({ coast: () => shore, river: () => river, ridge: () => crest })).feature).toBe('coast');
    expect(autoWay(a, b, ways({ river: () => river, ridge: () => crest })).feature).toBe('river');
    expect(autoWay(a, b, ways({ ridge: () => crest })).feature).toBe('ridge');
    expect(autoWay(a, b, ways({})).points).toEqual([a, b]);
  });

  it('leaves a way that wanders too far: the shore past twice the straight line, a river past three times, a crest past 1.6', () => {
    const a: Vec2 = [0, 50];
    const b: Vec2 = [100, 50];
    const far = (k: number): Vec2[] => [a, [50, 50 + (100 * Math.sqrt(k * k - 1)) / 2], b];
    expect(autoWay(a, b, ways({ coast: () => far(2.1) })).feature).toBe('free');
    expect(autoWay(a, b, ways({ coast: () => far(1.9) })).feature).toBe('coast');
    expect(autoWay(a, b, ways({ river: () => far(2.8) })).feature).toBe('river');
    expect(autoWay(a, b, ways({ river: () => far(3.2) })).feature).toBe('free');
    expect(autoWay(a, b, ways({ ridge: () => far(1.7) })).feature).toBe('free');
  });

  it('takes no crest for a way that is not on one, however short', () => {
    expect(autoWay([0, 200], [100, 200], ways({ ridge: () => [[0, 200], [100, 200]] })).feature).toBe('free');
  });

  it('looks for a river or a crest only when the shore does not hold', () => {
    let asked = 0;
    autoWay([0, 50], [100, 50], ways({ coast: () => [[0, 50], [100, 50]], river: () => (asked++, null), ridge: () => (asked++, null) }));
    expect(asked).toBe(0);
  });
});
