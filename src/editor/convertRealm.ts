/**
 * «Convert to borders»: a realm drawn by hand made one filled between borders (see
 * model/realmConvert.ts), as the Territory inspector offers for a realm whose outline is its own.
 * Worked out first, so the inspector can say how the realm comes out; kept in one step of the
 * history: the borders drawn where its outline crosses the land, the realm traced as far as them,
 * the borders there and the shore, its pieces one realm.
 */
import { uid } from '../core/math';
import { t } from '../i18n';
import { endRef } from '../model/borderJunctions';
import type { BorderEnd } from '../model/borderSnap';
import type { KeptBorder } from '../model/borderDraft';
import { outlineCurve } from '../model/curves';
import { mapSpan } from '../model/names';
import { convertRealm, type Conversion } from '../model/realmConvert';
import { autoNameSize, joinRealm } from '../model/realms';
import type { PathFeature, Territory, Vec2 } from '../model/types';
import { useDoc } from '../store/docStore';
import { useEditor } from '../store/editorStore';
import { fillLand, landGrid } from '../terrain/realmLand';
import { borderLine } from './borderEnds';
import { editor } from './Editor';

/** A realm's conversion worked out: what it would keep, and its land before and after in km². */
export interface Planned {
  id: string;
  plan: Conversion<Territory>;
  km2Before: number;
  km2After: number;
}

/** Square map cells about `y` in km². */
const km2At = (cells: number, y: number) => {
  const g = editor.model!.geo;
  return cells * g.kmPerCellY * g.kmPerCellX(y);
};

/** The conversion of realm `id`, nothing changed; null if it cannot be converted (no map, gone, filled between borders already). */
export function planConversion(id: string): Planned | null {
  const model = editor.model;
  const doc = useDoc.getState().doc;
  const terr = doc.territories[id];
  if (!model || !terr || terr.seed || terr.points.length < 3) return null;
  const borders = Object.values(doc.paths)
    .filter((p) => p.kind === 'border' && !p.hidden && p.points.length >= 2)
    .map((p) => ({ id: p.id, pts: borderLine(p) }));
  const seeded = Object.values(doc.territories).filter((x): x is Territory & { seed: Vec2 } => !!x.seed && !x.hidden);
  const outline = outlineCurve(terr, 1, 2);
  const plan = convertRealm(outline, { land: fillLand(model), grid: landGrid(model), borders, seeded });
  const cy = outline.reduce((s, p) => s + p[1], 0) / outline.length;
  return { id, plan, km2Before: km2At(plan.landBefore, cy), km2After: km2At(plan.landAfter, cy) };
}

/** A border on these points and ends, in the realm's line colour, as the Border tool keeps one. */
function borderOf(k: KeptBorder<BorderEnd>, color: string): PathFeature {
  const model = editor.model!;
  const def = useEditor.getState().pathDefaults.border;
  const shift = model.geo.wrapX(k.points[0][0]) - k.points[0][0];
  return {
    id: uid('path-'),
    kind: 'border',
    points: k.points.map(([x, y]) => [x + shift, y] as Vec2),
    width: def.share * mapSpan(model.W, model.H),
    color,
    style: def.style,
    taper: false,
    name: '',
    hidden: false,
    locked: false,
    corners: true,
    ...(k.ends[0] || k.ends[1] ? { ends: [endRef(k.ends[0]), endRef(k.ends[1])] as PathFeature['ends'] } : {}),
  };
}

/** The conversion kept, in one step of the history; the realm selected. False: the realm changed meanwhile, or nothing to keep. */
export function applyConversion(p: Planned): boolean {
  const st = useEditor.getState();
  const terr = useDoc.getState().doc.territories[p.id];
  const { plan } = p;
  if (!terr || terr.seed || plan.leaks || !plan.pieces.length) return false;
  const borders = plan.borders.map((k) => borderOf(k, terr.borderColor));
  const main: Territory = { ...terr, points: plan.pieces[0].region.points, seed: plan.pieces[0].seed };
  delete main.corners;
  // (the other pieces of land, pieces of its realm: named on the map only where far from the rest)
  const more = plan.pieces.slice(1).map((piece): Territory => ({ ...main, id: uid('terr-'), points: piece.region.points, seed: piece.seed, showLabel: false, labelPos: null, labelSize: autoNameSize(piece.region.points, terr.labelSize) }));
  useDoc.getState().commit(t('Convert to borders'), (doc) => {
    const added = { ...doc.territories, [main.id]: main, ...Object.fromEntries(more.map((x) => [x.id, x])) };
    return {
      paths: { ...doc.paths, ...Object.fromEntries(borders.map((b) => [b.id, b])) },
      territories: more.length ? joinRealm(added, more.map((x) => x.id), main.id, () => uid('realm-')) : added,
    };
  });
  st.select([{ kind: 'territory', id: main.id }]);
  if (plan.cut.length) st.notify(t('The new borders cross {names}: their outline now follows them.', { names: plan.cut.map((x) => x.name).join(', ') }));
  return true;
}
