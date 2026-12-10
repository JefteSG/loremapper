import { describe, expect, it } from 'vitest';
import { flatMap } from '../core/planet';
import { landOfGrid, snapBorderEnd } from '../model/borderSnap';
import { traceRegions } from '../model/regionTrace';
import type { Vec2 } from '../model/types';
import { TerrainModel } from './TerrainModel';
import { fillLand, landGrid } from './realmLand';

/** A flat map of land, 128 cells a side, with sea 6 cells wide about it and a lake (its surface at 130 m) in the middle. */
function lakeLand(): TerrainModel {
  const model = new TerrainModel({ ...flatMap(128, 128), gridWidth: 128, gridHeight: 128, cellKm: 1 });
  const W = model.W;
  const sea = model.seaLevel;
  const inLake = (x: number, y: number) => x >= 52 && x < 76 && y >= 54 && y < 74;
  model.height.loadFull(Float32Array.from({ length: W * model.H }, (_, k) => {
    const x = k % W;
    const y = Math.floor(k / W);
    if (x < 6 || y < 6 || x >= W - 6 || y >= model.H - 6) return sea - 200;
    return inLake(x, y) ? sea + 80 : sea + 150;
  }));
  model.lake.loadFull(Float32Array.from({ length: W * model.H }, (_, k) => (inLake(k % W, Math.floor(k / W)) ? sea + 130 : -30000)));
  return model;
}

describe('the land realms are filled over', () => {
  it('a lake is water, though its bed stands above the sea', () => {
    const g = landGrid(lakeLand());
    expect(g.land[64 * g.w + 64]).toBe(0);
    expect(g.land[30 * g.w + 30]).toBe(1);
    expect(g.land[2 * g.w + 2]).toBe(0);
  });

  it('asked cell by cell before the grid is read, the land is the grid’s own', () => {
    const model = lakeLand();
    const asked = fillLand(model);
    const g = landGrid(model);
    let differ = 0;
    for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) if (asked.land(x, y) !== (g.land[y * g.w + x] === 1)) differ++;
    expect(differ).toBe(0);
    expect(asked.step).toBe(g.step);
    // (and once it is read, the grid itself)
    expect(fillLand(model).land(64, 64)).toBe(false);
  });

  it('two borders ending in a lake part the land between them', () => {
    const g = landGrid(lakeLand());
    const north: Vec2[] = [[64, 0], [64, 42]];
    const south: Vec2[] = [[64, 127], [64, 84]];
    const put = (line: Vec2[]) => {
      const out = line.slice();
      const s = snapBorderEnd(out[out.length - 1], 14, [], landOfGrid(g));
      if (s) out[out.length - 1] = s.at;
      return out;
    };
    const [a, b] = traceRegions(g, [put(north), put(south)], [[20, 64], [110, 64]], 0.3);
    expect(a && b).toBeTruthy();
    expect(b!.first).toBe(1);
  });
});
