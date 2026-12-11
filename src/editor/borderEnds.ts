import { t } from '../i18n';
import type { LineOf } from '../model/borderJunctions';
import { snapBorderEnd, type BorderEnd, type SnapLine } from '../model/borderSnap';
import { pathLine } from '../model/curves';
import { pathLayerOf } from '../model/layers';
import type { PathFeature, Vec2 } from '../model/types';
import { useDoc } from '../store/docStore';
import { fillLand } from '../terrain/realmLand';
import { editor } from './Editor';

/** Borders' ends put on what closes them, as a border is drawn or its points dragged (see model/borderSnap.ts, model/borderJunctions.ts). */

/** A border's line as drawn, worked out once for each version of the border. */
const lines = new WeakMap<PathFeature, Vec2[]>();
export const borderLine: LineOf = (p) => {
  let l = lines.get(p);
  if (!l) lines.set(p, (l = pathLine(p, 1, 2)));
  return l;
};

/** How wide the map is when it goes round (a border's points may lie past its edge); none on a flat map. */
export const roundSpan = (): number | null => (editor.model?.height.wrap ? editor.model.W : null);

/**
 * Where a border's point put at (x, y) stands: on another border's line or past the shore near it,
 * `reach` map cells off at the most (the tools give a dozen pixels of the screen, see
 * tools/reach.ts BORDER_SNAP_PX); none when nothing is near. `skip`: borders not to
 * put it on (the one being edited, and what goes with it). Borders are met only while they are
 * shown; the shore always.
 */
export function snapBorderPoint(x: number, y: number, reach: number, skip?: Set<string>): BorderEnd | null {
  const model = editor.model;
  if (!model) return null;
  const doc = useDoc.getState().doc;
  const near: SnapLine[] = [];
  if (doc.systemLayers[pathLayerOf('border')].visible)
    for (const p of Object.values(doc.paths)) if (p.kind === 'border' && !p.hidden && p.points.length >= 2 && !skip?.has(p.id)) near.push({ id: p.id, pts: borderLine(p) });
  return snapBorderEnd([x, y], reach, near, fillLand(model));
}

/** The mark by the pointer of what a border's point is put on there. */
export const snapMarkOf = (end: BorderEnd) => ({ kind: end.kind, label: end.kind === 'border' ? t('On the border') : t('Past the shore') });
