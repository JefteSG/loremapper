import { describe, expect, it } from 'vitest';
import { replaceStretch } from './borderStretch';
import type { Vec2 } from './types';

const border: Vec2[] = [[0, 0], [10, 0], [20, 0], [30, 0], [40, 0]];

describe('a stretch of a border drawn again', () => {
  it('puts the new line between the two points, the rest of the border kept', () => {
    expect(replaceStretch(border, 1, 3, [[10, 0], [15, 5], [25, 5], [30, 0]])).toEqual([[0, 0], [10, 0], [15, 5], [25, 5], [30, 0], [40, 0]]);
  });

  it('takes a line drawn the other way along the border, from a later point to an earlier one', () => {
    expect(replaceStretch(border, 3, 1, [[30, 0], [25, -5], [15, -5], [10, 0]])).toEqual([[0, 0], [10, 0], [15, -5], [25, -5], [30, 0], [40, 0]]);
  });

  it("keeps the border's own points at the ends of the stretch, whatever the line's ends are within a hair", () => {
    const out = replaceStretch(border, 0, 4, [[0.0001, 0], [20, 9], [40.0001, 0]]);
    expect(out[0]).toBe(border[0]);
    expect(out[out.length - 1]).toBe(border[4]);
    expect(out).toHaveLength(3);
  });

  it('takes out the points between when the new line is straight', () => {
    expect(replaceStretch(border, 1, 4, [[10, 0], [40, 0]])).toEqual([[0, 0], [10, 0], [40, 0]]);
  });

  it('changes nothing for a stretch of one point or a line of one point', () => {
    expect(replaceStretch(border, 2, 2, [[20, 0], [20, 0]])).toBe(border);
    expect(replaceStretch(border, 1, 3, [[10, 0]])).toBe(border);
  });
});
