/**
 * A stretch of a border drawn again (see tools/drawTool.ts): its points between two of them, `from`
 * and `to`, put back by a line drawn from the first to the second, the rest of the border kept as
 * it is. The two points are the border's own, so the new line meets the rest of it exactly.
 */
import type { Vec2 } from './types';

/** The stretch picked of a border to be drawn again: its first point and, once picked, its last (either way along it). */
export interface Stretch {
  id: string;
  from: number;
  to: number | null;
}

/**
 * The border's points with those between `from` and `to` (either way along it) put back by `line`,
 * which runs from point `from` to point `to`: its ends are taken to be those points exactly.
 */
export function replaceStretch(points: Vec2[], from: number, to: number, line: Vec2[]): Vec2[] {
  if (from === to || line.length < 2) return points;
  const lo = Math.min(from, to);
  const hi = Math.max(from, to);
  // (the line runs from `from`: turned round to run along the border's own way if `from` lies after `to`)
  const along = from < to ? line : line.slice().reverse();
  const mid = along.slice(1, -1);
  return [...points.slice(0, lo + 1), ...mid, ...points.slice(hi)];
}
