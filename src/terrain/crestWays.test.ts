import { describe, expect, it } from 'vitest';
import { flatMap } from '../core/planet';
import { routeRidge } from '../model/ridgeRoute';
import type { Vec2 } from '../model/types';
import { askFinalCrest, finalCrest, previewCrest, ridgeLandOf } from './crestWays';
import { TerrainModel } from './TerrainModel';

/** A flat map, 256 cells a side, with a winding ridge across it. */
function ridged(): TerrainModel {
  const model = new TerrainModel({ ...flatMap(256, 256), gridWidth: 256, gridHeight: 256, cellKm: 1 });
  const crest = (x: number) => 128 + 40 * Math.sin(x / 30);
  model.height.loadFull(Float32Array.from({ length: 256 * 256 }, (_, k) => 100 + 2000 * Math.exp(-(((Math.floor(k / 256) - crest(k % 256)) / 8) ** 2))));
  return model;
}

describe('a border’s way along the crest as it is drawn', () => {
  const a: Vec2 = [10, 128 + 40 * Math.sin(10 / 30)];
  const b: Vec2 = [246, 128 + 40 * Math.sin(246 / 30)];

  it('the final way is the router’s own, read a few rows at a time, and is kept', async () => {
    const model = ridged();
    expect(finalCrest(model, a, b)).toBeNull();
    const way = await askFinalCrest(model, a, b);
    expect(way).toEqual(routeRidge(ridgeLandOf(model), a, b));
    expect(finalCrest(model, a, b)).toEqual(way);
  });

  it('the same two points asked again while worked out: the same work', () => {
    const model = ridged();
    expect(askFinalCrest(model, a, b)).toBe(askFinalCrest(model, a, b));
  });

  it('no longer wanted, the work stops', async () => {
    const model = ridged();
    // (a corridor read in more than one slice: stopped after the first)
    let asks = 0;
    const way = await askFinalCrest(model, [2, 20], [254, 236], () => ++asks < 1);
    expect(way).toBeNull();
    expect(finalCrest(model, [2, 20], [254, 236])).toBeNull();
  });

  it('the land changed, the ways kept are let go of', async () => {
    const model = ridged();
    await askFinalCrest(model, a, b);
    model.revision.height++;
    expect(finalCrest(model, a, b)).toBeNull();
  });

  it('the preview’s way is coarse but a way', () => {
    const p = previewCrest(ridged(), a, b);
    expect(p[0]).toEqual(a);
    expect(p.at(-1)).toEqual(b);
    expect(p.length).toBeGreaterThan(2);
  });
});
