import { describe, expect, it } from 'vitest';
import { closedRing, keptBorders, keptLine, newDraft, pending, putPoint, settle, takeBack, type Leg, type LegMode } from './borderDraft';
import type { Vec2 } from './types';

/** A piece as the tool would give it: as drawn, final and straight; along the crest, a coarse way (a bend), not final. */
const legOf = (a: Vec2, b: Vec2, mode: LegMode): Leg =>
  mode === 'ridge' ? { mode, to: b, points: [a, [(a[0] + b[0]) / 2, a[1] - 5], b], final: false } : { mode, to: b, points: [a, b], final: true };

describe('a border drawn piece by piece', () => {
  it('is kept as it is shown, piece after piece in the mode each was put in', () => {
    const d = newDraft<string>();
    putPoint(d, [0, 0], 'shore', 'free', null, legOf);
    putPoint(d, [10, 0], null, 'free', null, legOf);
    const crest = putPoint(d, [20, 0], null, 'ridge', null, legOf)!;
    putPoint(d, [30, 0], 'b1', 'free', null, legOf);
    expect(d.legs.map((l) => l.mode)).toEqual(['free', 'ridge', 'free']);
    // (the crest's way not worked out yet: nothing to keep)
    expect(pending(d)).toBe(true);
    expect(keptLine(d)).toBeNull();
    const way: Vec2[] = [[10, 0], [13, -4], [17, -6], [20, 0]];
    expect(settle(d, null, [10, 0], [20, 0], way)).toBe(true);
    expect(crest.final).toBe(true);
    expect(keptLine(d)).toEqual([[0, 0], [10, 0], [13, -4], [17, -6], [20, 0], [30, 0]]);
    expect(d.ends).toEqual(['shore', null, null, 'b1']);
  });

  it('keeps the piece shown to the pointer when the point is put there', () => {
    const d = newDraft<string>();
    putPoint(d, [0, 0], null, 'ridge', null, legOf);
    const live = legOf([0, 0], [8, 3], 'ridge');
    // (its final way known while the pointer was still)
    settle(d, live, [0, 0], [8, 3], [[0, 0], [4, -2], [8, 3]]);
    expect(live.final).toBe(true);
    const leg = putPoint(d, [8, 3], null, 'ridge', live, legOf);
    expect(leg).toBe(live);
    expect(keptLine(d)).toEqual([[0, 0], [4, -2], [8, 3]]);
  });

  it('does not keep the piece to the pointer for a point put elsewhere or in another mode', () => {
    const d = newDraft<string>();
    putPoint(d, [0, 0], null, 'ridge', null, legOf);
    const live = legOf([0, 0], [8, 3], 'ridge');
    expect(putPoint(d, [8, 4], null, 'ridge', live, legOf)).not.toBe(live);
    takeBack(d);
    expect(putPoint(d, [8, 3], null, 'free', live, legOf)).not.toBe(live);
    expect(d.legs).toHaveLength(1);
    expect(d.legs[0].mode).toBe('free');
  });

  it('takes back the last point with its piece, whatever mode is chosen now', () => {
    const d = newDraft<string>();
    putPoint(d, [0, 0], 'shore', 'free', null, legOf);
    putPoint(d, [10, 0], null, 'ridge', null, legOf);
    putPoint(d, [20, 0], null, 'free', null, legOf);
    // (the mode changed to the crest since: Backspace still takes the piece as drawn)
    takeBack(d);
    expect(d.points).toEqual([[0, 0], [10, 0]]);
    expect(d.legs.map((l) => l.mode)).toEqual(['ridge']);
    takeBack(d);
    expect(d.points).toEqual([[0, 0]]);
    expect(d.legs).toEqual([]);
    expect(d.ends).toEqual(['shore']);
    takeBack(d);
    expect(d.points).toEqual([]);
    expect(d.legs).toEqual([]);
  });

  it('a piece taken back is no longer made final by its way worked out', () => {
    const d = newDraft<string>();
    putPoint(d, [0, 0], null, 'free', null, legOf);
    putPoint(d, [10, 0], null, 'ridge', null, legOf);
    takeBack(d);
    expect(settle(d, null, [0, 0], [10, 0], [[0, 0], [10, 0]])).toBe(false);
    expect(keptLine(d)).toBeNull();
  });

  it('a way worked out for two points makes final every piece between them', () => {
    const d = newDraft<string>();
    putPoint(d, [0, 0], null, 'ridge', null, legOf);
    putPoint(d, [10, 0], null, 'ridge', null, legOf);
    putPoint(d, [0, 0], null, 'ridge', null, legOf);
    putPoint(d, [10, 0], null, 'ridge', null, legOf);
    settle(d, null, [0, 0], [10, 0], [[0, 0], [5, -1], [10, 0]]);
    expect(d.legs.map((l) => l.final)).toEqual([true, false, true]);
  });

  it('closed on its first point, is kept as a ring, the first point once at each end and no other twice', () => {
    const d = newDraft<string>();
    putPoint(d, [0, 0], 'shore', 'free', null, legOf);
    putPoint(d, [10, 0], null, 'free', null, legOf);
    expect(closedRing(d)).toBe(false);
    putPoint(d, [10, 10], null, 'free', null, legOf);
    putPoint(d, [0, 0], null, 'free', null, legOf);
    expect(closedRing(d)).toBe(true);
    expect(keptLine(d)).toEqual([[0, 0], [10, 0], [10, 10], [0, 0]]);
    // (Backspace opens it again)
    takeBack(d);
    expect(closedRing(d)).toBe(false);
  });

  it('closed with a piece along the crest still worked out, is not kept till that piece is', () => {
    const d = newDraft<string>();
    putPoint(d, [0, 0], null, 'free', null, legOf);
    putPoint(d, [10, 0], null, 'free', null, legOf);
    putPoint(d, [10, 10], null, 'free', null, legOf);
    putPoint(d, [0, 0], null, 'ridge', null, legOf);
    expect(closedRing(d)).toBe(true);
    expect(keptLine(d)).toBeNull();
    settle(d, null, [10, 10], [0, 0], [[10, 10], [4, 7], [0, 0]]);
    expect(keptLine(d)).toEqual([[0, 0], [10, 0], [10, 10], [4, 7], [0, 0]]);
  });
});

describe('a border cut where it goes along the shore', () => {
  const coastOf = (a: Vec2, b: Vec2, mode: LegMode): Leg => ({ ...legOf(a, b, mode), final: mode !== 'ridge' });

  it('is kept as two borders, each ending past the shore where the piece along it began and ended', () => {
    const d = newDraft<string>();
    putPoint(d, [0, 0], 'b1', 'free', null, coastOf);
    putPoint(d, [10, 0], 'shore', 'free', null, coastOf);
    putPoint(d, [20, 5], 'shore', 'coast', null, coastOf);
    putPoint(d, [30, 5], 'b2', 'free', null, coastOf);
    expect(keptBorders(d)).toEqual([
      { points: [[0, 0], [10, 0]], ends: ['b1', 'shore'] },
      { points: [[20, 5], [30, 5]], ends: ['shore', 'b2'] },
    ]);
  });

  it('drawn along the shore only, keeps no border; begun or ended along it, keeps the rest', () => {
    const d = newDraft<string>();
    putPoint(d, [0, 0], 'shore', 'free', null, coastOf);
    putPoint(d, [10, 0], 'shore', 'coast', null, coastOf);
    expect(keptBorders(d)).toEqual([]);
    putPoint(d, [10, 10], 'b1', 'free', null, coastOf);
    expect(keptBorders(d)).toEqual([{ points: [[10, 0], [10, 10]], ends: ['shore', 'b1'] }]);
  });

  it('with no piece along the shore, is one border as before', () => {
    const d = newDraft<string>();
    putPoint(d, [0, 0], 'shore', 'free', null, coastOf);
    putPoint(d, [10, 0], null, 'free', null, coastOf);
    putPoint(d, [10, 10], 'shore', 'free', null, coastOf);
    expect(keptBorders(d)).toEqual([{ points: [[0, 0], [10, 0], [10, 10]], ends: ['shore', 'shore'] }]);
  });

  it('a ring cut by the shore is kept through its first point, where nothing cuts it', () => {
    const d = newDraft<string>();
    putPoint(d, [0, 0], null, 'free', null, coastOf);
    putPoint(d, [10, 0], 'shore', 'free', null, coastOf);
    putPoint(d, [10, 10], 'shore', 'coast', null, coastOf);
    putPoint(d, [0, 0], null, 'free', null, coastOf);
    expect(closedRing(d)).toBe(true);
    expect(keptBorders(d)).toEqual([{ points: [[10, 10], [0, 0], [10, 0]], ends: ['shore', 'shore'] }]);
  });

  it('is not kept while a piece of it is worked out', () => {
    const d = newDraft<string>();
    putPoint(d, [0, 0], 'shore', 'free', null, coastOf);
    putPoint(d, [10, 0], 'shore', 'ridge', null, coastOf);
    putPoint(d, [20, 0], 'shore', 'coast', null, coastOf);
    expect(keptBorders(d)).toBeNull();
  });

  it('in the automatic mode, keeps the piece shown to the pointer, led along the feature found, and cuts the border where it was the shore', () => {
    const d = newDraft<string>();
    const auto = (a: Vec2, b: Vec2, mode: LegMode | 'auto'): Leg => (mode === 'auto' ? { mode: 'coast', to: b, points: [a, [a[0], a[1] + 4], b], final: true, auto: true } : legOf(a, b, mode));
    putPoint(d, [0, 0], 'shore', 'free', null, auto);
    putPoint(d, [10, 0], 'shore', 'free', null, auto);
    const live = auto([10, 0], [20, 0], 'auto');
    expect(putPoint(d, [20, 0], 'shore', 'auto', live, auto)).toBe(live);
    // (asked as drawn now, the piece shown in the automatic mode is not kept: worked out anew)
    const shown = auto([20, 0], [30, 0], 'auto');
    expect(putPoint(d, [30, 0], null, 'free', shown, auto)).not.toBe(shown);
    expect(d.legs.map((l) => l.mode)).toEqual(['free', 'coast', 'free']);
    expect(keptBorders(d)?.map((b) => b.points)).toEqual([[[0, 0], [10, 0]], [[20, 0], [30, 0]]]);
  });
});
