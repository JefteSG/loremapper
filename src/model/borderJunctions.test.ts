import { afterEach, describe, expect, it } from 'vitest';
import { useDoc } from '../store/docStore';
import { history } from './history';
import { junctionAt, junctionBorders, looseEnds, moveJunction, nearestOn, settleOn } from './borderJunctions';
import { traceRegions, type TraceGrid } from './regionTrace';
import { emptyDocument, type BorderEndRef, type PathFeature, type Vec2 } from './types';

const border = (id: string, points: Vec2[], ends?: [BorderEndRef | null, BorderEndRef | null]): PathFeature => ({
  id,
  kind: 'border',
  points,
  width: 1,
  color: '#000',
  style: 'dashed',
  taper: false,
  name: '',
  hidden: false,
  locked: false,
  corners: true,
  ...(ends ? { ends } : {}),
});
const lineOf = (p: PathFeature) => p.points;
const byId = (...ps: PathFeature[]) => Object.fromEntries(ps.map((p) => [p.id, p]));
const apply = (paths: Record<string, PathFeature>, next: Record<string, PathFeature>) => ({ ...paths, ...next });

/** An island: land everywhere but a rim of sea 4 cells wide. */
function island(w: number, h: number): TraceGrid {
  const land = new Uint8Array(w * h);
  for (let y = 4; y < h - 4; y++) for (let x = 4; x < w - 4; x++) land[y * w + x] = 1;
  return { w, h, step: 1, land };
}

/** The regions about the points, filled between the borders: each its own region (none run together). */
function apart(paths: Record<string, PathFeature>, seeds: Vec2[]): boolean {
  const rs = traceRegions(island(60, 40), Object.values(paths).map((p) => p.points), seeds, 0.3);
  return rs.every((r, i) => !!r && r.first === i);
}

describe('borders that meet stay met', () => {
  // three borders from the shore to a point inland: three realms meet there
  const fork = () => byId(border('n', [[30, 0], [30, 20]]), border('w', [[0, 39], [30, 20]], [null, { kind: 'border', id: 'n' }]), border('e', [[59, 39], [30, 20]], [null, { kind: 'border', id: 'n' }]));
  const realms: Vec2[] = [[10, 10], [50, 10], [30, 34]];

  it('the ends standing on a point dragged go with it, and the realms stay closed', () => {
    const paths = fork();
    expect(apart(paths, realms)).toBe(true);
    const j = junctionAt(paths, 'n', 1, lineOf, null);
    expect(j.partners.map((e) => e.id).sort()).toEqual(['e', 'w']);
    const moved = apply(paths, moveJunction(paths, j, [36, 24], null, lineOf, null));
    expect(moved.n.points[1]).toEqual([36, 24]);
    expect(moved.w.points[1]).toEqual([36, 24]);
    expect(moved.e.points[1]).toEqual([36, 24]);
    // (they close on the border dragged, as they did)
    expect(moved.w.ends).toEqual([null, { kind: 'border', id: 'n' }]);
    expect(apart(moved, realms)).toBe(true);
  });

  it('an end standing on a line is put back on it when a point of that line is dragged', () => {
    // a border across the island, and one from the west shore ending on it half way
    const paths = byId(border('a', [[30, 0], [30, 20], [30, 39]]), border('b', [[0, 20], [30, 12]]));
    const j = junctionAt(paths, 'a', 1, lineOf, null);
    expect(j.partners).toEqual([]);
    expect(j.attached).toEqual([{ id: 'b', end: 1, on: 'a' }]);
    const moved = apply(paths, moveJunction(paths, j, [40, 20], null, lineOf, null));
    expect(nearestOn(moved.a.points, moved.b.points[1], null).d).toBeLessThan(1e-9);
    expect(moved.b.ends).toEqual([null, { kind: 'border', id: 'a' }]);
    expect(apart(moved, [[10, 5], [10, 30], [50, 20]])).toBe(true);
  });

  it('an end said to close on a border is put back on it though it stood a little off it', () => {
    const paths = byId(border('a', [[30, 0], [30, 39]]), border('b', [[0, 20], [29, 20]], [null, { kind: 'border', id: 'a' }]));
    const j = junctionAt(paths, 'a', 0, lineOf, null);
    expect(j.attached.map((e) => e.id)).toEqual(['b']);
    const moved = apply(paths, moveJunction(paths, j, [34, 0], null, lineOf, null));
    expect(nearestOn(moved.a.points, moved.b.points[1], null).d).toBeLessThan(1e-9);
  });

  it('what goes with a point is read when the drag begins: a border dragged across another’s end does not take it', () => {
    const paths = byId(border('a', [[30, 0], [30, 20], [30, 39]]), border('c', [[59, 20], [45, 20]]));
    const j = junctionAt(paths, 'a', 1, lineOf, null);
    expect(j.attached).toEqual([]);
    const moved = apply(paths, moveJunction(paths, j, [45, 20], null, lineOf, null));
    expect(moved.c).toBe(paths.c);
  });

  it('an end dragged and put on another border closes on it; put freely, on nothing', () => {
    const paths = byId(border('a', [[30, 0], [30, 39]]), border('b', [[0, 20], [20, 20]]));
    const j = junctionAt(paths, 'b', 1, lineOf, null);
    expect(junctionBorders(j)).toEqual(new Set(['b']));
    const on = moveJunction(paths, j, [30, 22], { kind: 'border', id: 'a', at: [30, 22] }, lineOf, null);
    expect(on.b.ends).toEqual([null, { kind: 'border', id: 'a' }]);
    const free = moveJunction(apply(paths, on), junctionAt(apply(paths, on), 'b', 1, lineOf, null), [22, 25], null, lineOf, null);
    expect(free.b.ends).toBeUndefined();
  });

  it('carried on from border to border: an end on a line whose end was put back', () => {
    // b ends on a; c ends on b near b's end
    const paths = byId(border('a', [[30, 0], [30, 20], [30, 39]]), border('b', [[0, 20], [30, 20]]), border('c', [[20, 39], [28, 20]]));
    const j = junctionAt(paths, 'a', 1, lineOf, null);
    // (b's end stands on a's point: it goes with it; c stands on b's line, put back on it)
    expect(j.partners).toEqual([{ id: 'b', end: 1 }]);
    expect(j.attached.map((e) => e.id)).toEqual(['c']);
    const moved = apply(paths, moveJunction(paths, j, [36, 26], null, lineOf, null));
    expect(nearestOn(moved.b.points, moved.c.points[1], null).d).toBeLessThan(1e-9);
  });

  it('a point taken out of a border: the ends that stood on its line are put back on it', () => {
    // (b ends on a's second stretch, at y 30)
    const before = byId(border('a', [[30, 0], [38, 20], [30, 39]]), border('b', [[0, 30], [38 - (8 * 10) / 19, 30]]));
    expect(nearestOn(before.a.points, before.b.points[1], null).d).toBeLessThan(1e-9);
    const after = { ...before, a: { ...before.a, points: [[30, 0], [30, 39]] as Vec2[] } };
    const put = settleOn(before, after, 'a', lineOf, null);
    expect(Object.keys(put)).toEqual(['b']);
    expect(put.b.points[1][0]).toBeCloseTo(30, 9);
    expect(apart(apply(after, put), [[10, 10], [10, 36], [50, 20]])).toBe(true);
  });

  it('a border closed on itself: the point that closes it, dragged, moves both its ends', () => {
    const paths = byId(border('r', [[20, 10], [40, 10], [40, 30], [20, 30], [20, 10]]));
    for (const index of [0, 4]) {
      const j = junctionAt(paths, 'r', index, lineOf, null);
      expect(j.partners).toEqual([{ id: 'r', end: index ? 0 : 1 }]);
      const moved = moveJunction(paths, j, [16, 6], null, lineOf, null);
      expect(moved.r.points[0]).toEqual([16, 6]);
      expect(moved.r.points[4]).toEqual([16, 6]);
      expect(moved.r.points.slice(1, 4)).toEqual(paths.r.points.slice(1, 4));
    }
    // (put on what is near, both ends close on it)
    const j = junctionAt(paths, 'r', 0, lineOf, null);
    const moved = moveJunction(paths, j, [3, 6], { kind: 'shore', at: [3, 6] }, lineOf, null);
    expect(moved.r.ends).toEqual([{ kind: 'shore' }, { kind: 'shore' }]);
  });

  it('the ends put on a border deleted are loose, and closed again when it is taken back', () => {
    const paths = fork();
    expect(looseEnds(paths)).toEqual([]);
    const { n, ...without } = paths;
    expect(looseEnds(without)).toEqual([
      { id: 'w', end: 1, at: [30, 20] },
      { id: 'e', end: 1, at: [30, 20] },
    ]);
    expect(looseEnds({ ...without, n })).toEqual([]);
  });

  it('on a map that goes round, an end beyond the edge goes with the point it stands on', () => {
    const span = 60;
    // a's end at x 2; b drawn on across the edge, its end at x 62 (the same place)
    const paths = byId(border('a', [[2, 0], [2, 20]]), border('b', [[50, 39], [62, 20]]));
    const j = junctionAt(paths, 'a', 1, lineOf, span);
    expect(j.partners).toEqual([{ id: 'b', end: 1 }]);
    const moved = apply(paths, moveJunction(paths, j, [4, 24], null, lineOf, span));
    expect(moved.b.points[1]).toEqual([64, 24]);
  });
});

describe('a junction dragged, as the Select tool drags it', () => {
  afterEach(() => {
    history.clear();
    useDoc.setState({ doc: emptyDocument(), meta: null });
  });

  it('is one step, every border it moved taken back by one undo', () => {
    const paths = byId(border('n', [[30, 0], [30, 20]]), border('w', [[0, 39], [30, 20]]), border('e', [[59, 39], [30, 20]]), border('t', [[0, 10], [30, 10]]));
    useDoc.setState({ doc: { ...emptyDocument(), paths }, meta: null });
    history.clear();
    const j = junctionAt(paths, 'n', 1, lineOf, null);
    // (three moves of the pointer, each a step merged into the first)
    for (const at of [[32, 22], [34, 24], [36, 26]] as Vec2[]) {
      const next = moveJunction(paths, j, at, null, lineOf, null);
      useDoc.getState().commit('Edit path', (d) => ({ paths: { ...d.paths, ...next } }), 'drag-1');
    }
    const moved = useDoc.getState().doc.paths;
    expect([moved.n, moved.w, moved.e].map((p) => p.points.at(-1))).toEqual([[36, 26], [36, 26], [36, 26]]);
    history.undo();
    expect(useDoc.getState().doc.paths).toEqual(paths);
    expect(history.canUndo).toBe(false);
    history.redo();
    expect(useDoc.getState().doc.paths).toEqual(moved);
  });
});
