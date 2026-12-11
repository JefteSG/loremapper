import { t } from '../i18n';
import { history } from '../model/history';
import { traceLasso, type LassoRegions } from '../model/lassoTrace';
import { traceRegions, type TracedRegion } from '../model/regionTrace';
import type { MapDocument, PathFeature, Territory, Vec2 } from '../model/types';
import { pathLine } from '../model/curves';
import { useDoc } from '../store/docStore';
import { useEditor } from '../store/editorStore';
import type { TerrainModel } from '../terrain/TerrainModel';
import { landGrid } from '../terrain/realmLand';
import { editor } from './Editor';

/** Realms filled between borders: the land as a grid, the borders as lines, and the tracing kept in step with them. */

const borders = (paths: MapDocument['paths']): PathFeature[] => Object.values(paths).filter((p) => p.kind === 'border' && !p.hidden && p.points.length >= 2);
// (as each is drawn: a smooth curve through its points, or one drawn straight from point to point straight between them)
const borderLines = (paths: MapDocument['paths']): Vec2[][] => borders(paths).map((p) => pathLine(p, 1, 2));

/** The region around a point: the land as far as the borders and the shore. Null in the sea. */
export function regionAt(x: number, y: number): TracedRegion | null {
  const model = editor.model;
  if (!model) return null;
  return traceRegions(landGrid(model), borderLines(useDoc.getState().doc.paths), [[x, y]])[0];
}

/** The region to fill around a point, and the territory already filled there, if any. */
export function fillAt(x: number, y: number): { region: TracedRegion | null; taken: Territory | null } {
  const model = editor.model;
  if (!model) return { region: null, taken: null };
  const doc = useDoc.getState().doc;
  const seeded = Object.values(doc.territories).filter((t) => t.seed && !t.hidden);
  const regions = traceRegions(landGrid(model), borderLines(doc.paths), [...seeded.map((t) => t.seed!), [x, y]]);
  const region = regions[seeded.length];
  return { region, taken: region && region.first < seeded.length ? seeded[region.first] : null };
}

/**
 * The regions a lasso's points fall in (see model/lassoTrace.ts), with the map's borders and the
 * realms filled between them.
 */
export function lassoRegions(lines: Vec2[][], points: Vec2[], depths?: number[]): LassoRegions<Territory> {
  const model = editor.model;
  if (!model) return { regionOf: () => null, cut: [] };
  const doc = useDoc.getState().doc;
  const seeded = Object.values(doc.territories).filter((x): x is Territory & { seed: Vec2 } => !!x.seed && !x.hidden);
  return traceLasso(landGrid(model), borderLines(doc.paths), lines, points, seeded, depths);
}

const samePoints = (a: Vec2[], b: Vec2[]) => a.length === b.length && a.every((p, i) => p[0] === b[i][0] && p[1] === b[i][1]);

/**
 * The outlines of every territory filled between borders, traced again. Returns the territories
 * to store, or null when nothing changed. Where a border is open and two realms have run
 * together, both are left as they were and named in `open`.
 */
export function retraced(doc: MapDocument, model: TerrainModel): { territories: MapDocument['territories'] | null; open: string[] } {
  const seeded = Object.values(doc.territories).filter((x): x is Territory & { seed: Vec2 } => !!x.seed);
  if (!seeded.length) return { territories: null, open: [] };
  const regions = traceRegions(landGrid(model), borderLines(doc.paths), seeded.map((x) => x.seed));
  const realm = (x: Territory) => x.realm ?? x.id;
  // territories that came out as one region: an open border between them
  const merged = new Set<number>();
  regions.forEach((r, i) => {
    if (r && r.first !== i) merged.add(i).add(r.first);
  });
  const open = new Set<string>();
  let out: MapDocument['territories'] | null = null;
  seeded.forEach((terr, i) => {
    const r = regions[i];
    if (!r || r.points.length < 3) return;
    if (merged.has(i)) {
      // (pieces of one realm lying in one region are a mistake of another kind: left alone as well)
      if (seeded.some((o, j) => j !== i && merged.has(j) && (regions[j]!.first === r.first || j === r.first) && realm(o) !== realm(terr))) open.add(terr.name);
      return;
    }
    if (samePoints(r.points, terr.points)) return;
    out ??= { ...doc.territories };
    out[terr.id] = { ...terr, points: r.points };
  });
  return { territories: out, open: [...open] };
}

let timer: ReturnType<typeof setTimeout> | null = null;
let warned = '';

/** Trace again now; the change joins the last step of the history, so one undo takes back the border and its realms together. */
export function retraceNow() {
  const model = editor.model;
  if (!model || useEditor.getState().readOnly) return;
  const { territories, open } = retraced(useDoc.getState().doc, model);
  if (territories) {
    useDoc.getState().amend(() => ({ territories }));
    history.refreshTop();
  }
  const msg = open.join(', ');
  if (msg && msg !== warned) useEditor.getState().notify(t('A border is open: {names} would run together. They are left as they were until it is closed.', { names: msg }));
  warned = msg;
}

/** Keep traced realms in step with their borders: a little after a border changes they are traced again. */
export function watchBorders(): () => void {
  let prev = useDoc.getState().doc.paths;
  return useDoc.subscribe((s) => {
    const paths = s.doc.paths;
    if (paths === prev) return;
    const before = prev;
    prev = paths;
    const a = borders(before);
    const b = borders(paths);
    if (a.length === b.length && a.every((p, i) => p === b[i] || (p.points === b[i].points && p.id === b[i].id))) return;
    if (!Object.values(s.doc.territories).some((x) => x.seed)) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      retraceNow();
    }, 250);
  });
}
