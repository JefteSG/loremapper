import { layCorridor, readCorridor, ridgeWay, routeRidge, tooShort, type Corridor, type RidgeLand } from '../model/ridgeRoute';
import type { Vec2 } from '../model/types';
import type { TerrainModel } from './TerrainModel';

/*
 * A border's way along the crest between two of its points, as the border is drawn: a coarse way
 * at once, for the preview as the pointer moves (previewCrest), and the final way, the one kept,
 * worked out without stopping the editor (askFinalCrest): the corridor's heights read a few rows
 * at a time with the screen drawn between, the way looked for in a worker. A final way worked out
 * is kept for the same two points until the land changes.
 */

/** How many cells the preview's corridor has at most: a few milliseconds, whatever the piece's length. */
export const PREVIEW_CELLS = 12_000;
/** How long the corridor is read at a time before the screen is drawn, ms. */
const SLICE_MS = 6;
/** How many final ways are kept. */
const KEEP = 64;

/** The land a border's way is found on (dry lowland is land, though it lies under the sea's level). */
export const ridgeLandOf = (model: TerrainModel): RidgeLand => ({ w: model.W, h: model.H, seaLevel: model.seaLevel, wrap: model.height.wrap, heightAt: (x, y) => model.landHeightAt(x, y) });

/** The coarse way between two points, for the preview. */
export const previewCrest = (model: TerrainModel, a: Vec2, b: Vec2): Vec2[] => routeRidge(ridgeLandOf(model), a, b, { maxCells: PREVIEW_CELLS });

/** The two points a way is between, as a key. */
export const crestKey = (a: Vec2, b: Vec2) => `${a[0]},${a[1]};${b[0]},${b[1]}`;

let land: { model: TerrainModel; rev: number } | null = null;
const done = new Map<string, Vec2[]>();
const working = new Map<string, Promise<Vec2[] | null>>();

/** The ways kept are let go of when the land changes. */
function sameLand(model: TerrainModel) {
  const rev = model.revision.height * 4096 + model.revision.lake;
  if (land?.model === model && land.rev === rev) return;
  land = { model, rev };
  done.clear();
  working.clear();
}

/** The final way between two points, if it is worked out; null if not (yet). */
export function finalCrest(model: TerrainModel, a: Vec2, b: Vec2): Vec2[] | null {
  sameLand(model);
  if (tooShort(a, b)) return [a, b];
  return done.get(crestKey(a, b)) ?? null;
}

let worker: Worker | null = null;
let nextId = 1;
/** The ways asked of the worker: what to answer with, and a copy of what it was asked, to look for it here should the worker fail. */
const asked = new Map<number, { reply: (way: Vec2[]) => void; c: Corridor; b: Vec2; seaLevel: number }>();

/** The way looked for in a worker; where there are none (tests), here, after the screen is drawn. */
function lookFor(c: Corridor, b: Vec2, seaLevel: number): Promise<Vec2[]> {
  if (typeof Worker === 'undefined') return new Promise((res) => setTimeout(() => res(ridgeWay(c, b, seaLevel)), 0));
  if (!worker) {
    const w = new Worker(new URL('./ridge.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<{ id: number; way: Vec2[] }>) => {
      asked.get(e.data.id)?.reply(e.data.way);
      asked.delete(e.data.id);
    };
    w.onerror = () => {
      // a failed worker is started afresh next time; what it was asked is looked for here
      worker = null;
      w.terminate();
      for (const job of asked.values()) job.reply(ridgeWay(job.c, job.b, job.seaLevel));
      asked.clear();
    };
    worker = w;
  }
  const id = nextId++;
  return new Promise((reply) => {
    asked.set(id, { reply, c: { ...c, inside: c.inside.slice(), hgt: c.hgt.slice() }, b, seaLevel });
    worker!.postMessage({ id, c, b, seaLevel }, [c.inside.buffer, c.hgt.buffer]);
  });
}

/**
 * The final way between two points, worked out without stopping the editor; the same promise to
 * whoever asks for the same two points while it is worked out. `wanted`: asked between the slices
 * of reading; once it says no, the work stops and the promise gives null.
 */
export function askFinalCrest(model: TerrainModel, a: Vec2, b: Vec2, wanted: () => boolean = () => true): Promise<Vec2[] | null> {
  const known = finalCrest(model, a, b);
  if (known) return Promise.resolve(known);
  const key = crestKey(a, b);
  const busy = working.get(key);
  if (busy) return busy;
  const at = land;
  const job = (async () => {
    const ground = ridgeLandOf(model);
    const c = layCorridor(ground, a, b);
    for (let j = 0; j < c.gh; ) {
      const t0 = performance.now();
      while (j < c.gh && performance.now() - t0 < SLICE_MS) readCorridor(ground, c, j, ++j);
      if (j < c.gh) await new Promise((res) => setTimeout(res, 0));
      if (!wanted() || land !== at) return null;
    }
    const way = await lookFor(c, b, ground.seaLevel);
    if (land !== at) return null;
    done.set(key, way);
    if (done.size > KEEP) done.delete(done.keys().next().value!);
    return way;
  })();
  working.set(key, job);
  void job.finally(() => {
    if (working.get(key) === job) working.delete(key);
  });
  return job;
}
