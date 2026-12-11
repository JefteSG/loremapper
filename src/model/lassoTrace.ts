/**
 * The regions a lasso's points fall in, for a realm drawn round (see lassoRealm.ts lassoPieces):
 * the land about each as far as the borders, the lines drawn (`lines`, not borders yet) and the
 * shore. Traced from the first point (the deepest inside the outline, as given), then from the
 * first point no region traced yet holds, and so on, a few times at most: one trace for each piece,
 * not for each point. For the Border tool (editor/regions.ts) and the map's MCP server alike.
 *
 * A point nearer the lines than a couple of the grid's cells is not traced from: the lines are laid
 * on the grid's cells, and such a point may fall on their far side, filling the land outside the
 * outline (a small realm drawn round came out as all the land about it). It is of the region that
 * holds it, if one does.
 */
import { inside } from './lassoRealm';
import { traceRegions, type TraceGrid, type TracedRegion } from './regionTrace';
import type { Vec2 } from './types';

/** The most regions traced for a lasso: the pieces past these are left out. */
const LASSO_TRACES = 8;

/**
 * `regionOf(i)`: point i's region (its key, the order it was traced in) and the realm filled
 * already that holds it, if one does; null if in none traced. `cut`: the realms filled already
 * whose outline the lines change.
 */
export interface LassoRegions<T> {
  regionOf: (i: number) => { key: number; region: TracedRegion; taken: T | null } | null;
  cut: T[];
}

/** How near the lines, in the grid's cells, a point is not traced from. */
const SHALLOW_CELLS = 2;

/**
 * The regions of the lasso's `points` on `grid`, cut by `borders` and `lines`; `seeded`, the realms
 * filled already between borders. `depths`: how far each point lies from the lines (map cells), if
 * known: the points too near them are not traced from (unless none is farther).
 */
export function traceLasso<T extends { seed: Vec2; points: Vec2[] }>(grid: TraceGrid, borders: Vec2[][], lines: Vec2[][], points: Vec2[], seeded: T[], depths?: number[]): LassoRegions<T> {
  const all = [...borders, ...lines];
  const shallow = SHALLOW_CELLS * grid.step;
  const deep = depths && depths.some((d) => d >= shallow) ? (i: number) => depths[i] >= shallow : () => true;
  const found: { region: TracedRegion; taken: T | null }[] = [];
  const of = new Int32Array(points.length).fill(-1);
  let cut: T[] = [];
  const skip = (i: number) => of[i] >= 0 || !deep(i);
  let next = 0;
  while (next < points.length && skip(next)) next++;
  for (let traces = 0; next < points.length && traces < LASSO_TRACES; traces++) {
    const regions = traceRegions(grid, all, [...seeded.map((x) => x.seed), points[next]]);
    if (!found.length)
      cut = seeded.filter((x, i) => {
        const r = regions[i];
        return !!r && r.first === i && !samePoints(r.points, x.points) && changed(r.points, x.points, grid.step);
      });
    const r = regions[seeded.length];
    const region = r && r.first < seeded.length ? regions[r.first]! : r;
    // (a region traced already, from a point its outline was not seen to hold: the same piece)
    const same = region ? found.findIndex((f) => f.region.area === region.area && f.region.points[0]?.[0] === region.points[0]?.[0] && f.region.points[0]?.[1] === region.points[0]?.[1]) : -1;
    const key = same >= 0 ? same : found.length;
    of[next] = key;
    if (region) {
      if (same < 0) found.push({ region, taken: r!.first < seeded.length ? seeded[r!.first] : null });
      // (the points the region holds are of it, those too near the lines too: not traced again)
      for (let i = 0; i < points.length; i++) if (of[i] < 0 && inside(region.points, points[i][0], points[i][1])) of[i] = key;
    } else found.push({ region: { points: [], area: 0, first: 0 }, taken: null });
    while (next < points.length && skip(next)) next++;
  }
  return {
    regionOf: (i) => {
      const k = of[i];
      if (k < 0 || !found[k].region.points.length) return null;
      return { key: k, ...found[k] };
    },
    cut,
  };
}

/**
 * Whether a realm's outline traced again is another than it was: its area changed by more than a
 * few of the grid's cells (a line put on the border by it moves its outline by a cell here and
 * there, which is not a cut), or by a five-hundredth of it.
 */
function changed(now: Vec2[], was: Vec2[], step: number): boolean {
  const a = area(now);
  const b = area(was);
  return Math.abs(a - b) > Math.max(16 * step * step, Math.max(a, b) / 500);
}

const area = (pts: Vec2[]) => {
  let s = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) s += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  return Math.abs(s) / 2;
};

const samePoints = (a: Vec2[], b: Vec2[]) => a.length === b.length && a.every((p, i) => p[0] === b[i][0] && p[1] === b[i][1]);
