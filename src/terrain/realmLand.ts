import { landOfGrid, type SnapLand } from '../model/borderSnap';
import type { TraceGrid } from '../model/regionTrace';
import { drawnRows } from './drawnHeight';
import { isLake, type TerrainModel } from './TerrainModel';

/**
 * The land grid has at most this many cells: a map of up to 4096 × 4096 cells is read cell for
 * cell, so an island of a single cell is found and has its own shore; a larger one at every 2nd,
 * 3rd… cell.
 */
const MAX_CELLS = 17_000_000;

/** How many map cells a side the land grid's cells are on this map (see MAX_CELLS). */
export const fillStep = (model: TerrainModel) => Math.max(1, Math.ceil(Math.sqrt((model.W * model.H) / MAX_CELLS)));

/**
 * Whether the land grid's cell (gx, gy), of `step` map cells a side, is land: the ground the map
 * draws at its middle stands above the sea, or it is dry lowland; and no lake's water lies there.
 */
export function landCellAt(model: TerrainModel, step: number, gx: number, gy: number): boolean {
  const cx = Math.floor((gx + 0.5) * step);
  const cy = Math.floor((gy + 0.5) * step);
  return (model.drawnHeightAt((gx + 0.5) * step, (gy + 0.5) * step) >= model.seaLevel || model.dryAt(cx, cy)) && !isLake(model.lake.get(cx, cy));
}

/**
 * The land as the fill tells it (see landCellAt), at any point of the map rather than at a grid
 * cell's middle: where the coast seen runs, for a border's piece along the shore to lie on it.
 */
export function shoreAt(model: TerrainModel): (x: number, y: number) => boolean {
  const geo = model.geo;
  return (x, y) => {
    const wx = model.height.wrap ? geo.wrapX(x) : x;
    if (y < 0 || y >= model.H || wx < 0 || wx >= model.W) return false;
    const cx = Math.floor(wx);
    const cy = Math.floor(y);
    return (model.drawnHeightAt(wx, y) >= model.seaLevel || model.dryAt(cx, cy)) && !isLake(model.lake.get(cx, cy));
  };
}

let landOf: { model: TerrainModel; rev: number; lakes: number; sea: number; grid: TraceGrid } | null = null;

/**
 * The land realms are filled over, as a grid. A lake is water: a border may end in it as at the
 * shore, and two borders reaching it from either side part the land between them.
 */
export function landGrid(model: TerrainModel): TraceGrid {
  const rev = model.revision.height;
  const lakes = model.revision.lake;
  if (landOf && ready(model)) return landOf.grid;
  const step = fillStep(model);
  const w = Math.ceil(model.W / step);
  const h = Math.ceil(model.H / step);
  const land = new Uint8Array(w * h);
  const sea = model.seaLevel;
  // The land is the land the map draws: the ground as its shader smooths it (see drawnHeight.ts),
  // not the cells' own heights, whose shore lies up to half a cell off the one on the screen.
  if (step === 1) {
    const lake = new Float32Array(w);
    drawnRows(w, h, model.height.wrap, (y, into) => model.height.row(y, into), (y, row) => {
      model.lake.row(y, lake);
      // (dry lowland is land, though it lies under the sea's level; a lake's water is not)
      for (let x = 0; x < w; x++) if ((row[x] >= sea || model.dryAt(x, y)) && !isLake(lake[x])) land[y * w + x] = 1;
    });
  } else
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (landCellAt(model, step, x, y)) land[y * w + x] = 1;
  // (an outline's shore: where that ground comes down to the sea)
  const grid: TraceGrid = { w, h, step, land, level: (x, y) => model.drawnHeightAt(x, y) - sea, wrap: model.height.wrap };
  landOf = { model, rev, lakes, sea, grid };
  return grid;
}

/** Whether the land grid is read for the map as it is now. */
const ready = (model: TerrainModel) => !!landOf && landOf.model === model && landOf.rev === model.revision.height && landOf.lakes === model.revision.lake && landOf.sea === model.seaLevel;

/** The cells asked of the ground while the grid is not read: 0 not asked yet, 1 land, 2 water. */
let asked: { model: TerrainModel; rev: number; lakes: number; sea: number; cells: Uint8Array } | null = null;

/**
 * The land as the fill sees it, to put a border's end by (see model/borderSnap.ts): the land
 * grid, if it is read already; if not, each cell asked of the ground, so the first move of the
 * pointer does not wait for the whole map to be read. A cell asked is kept: the next move of the
 * pointer asks only the cells it has not.
 */
export function fillLand(model: TerrainModel): SnapLand {
  if (ready(model)) return landOfGrid(landOf!.grid);
  const step = fillStep(model);
  const w = Math.ceil(model.W / step);
  const h = Math.ceil(model.H / step);
  const rev = model.revision.height;
  const lakes = model.revision.lake;
  if (!asked || asked.model !== model || asked.rev !== rev || asked.lakes !== lakes || asked.sea !== model.seaLevel) asked = { model, rev, lakes, sea: model.seaLevel, cells: new Uint8Array(w * h) };
  const cells = asked.cells;
  return {
    w,
    h,
    step,
    wrap: model.height.wrap,
    land: (gx, gy) => {
      const i = gy * w + gx;
      if (!cells[i]) cells[i] = landCellAt(model, step, gx, gy) ? 1 : 2;
      return cells[i] === 1;
    },
  };
}
