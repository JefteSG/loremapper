/**
 * The way a border's piece takes in the automatic mode (see borderDraft.ts): the land's feature
 * between its two points, if there is one, else straight. Tried in this order, the first that holds
 * kept: the shore, both points by the same shore and the way along it at most twice as long as the
 * straight line; a river, both points by rivers that join and the way along them at most three
 * times as long (a tributary to the river it flows into goes by the confluence, a V); a crest, its
 * way at most 1.6 times as long and on a crest for seven tenths of it at least (higher than the land
 * eight cells off on both sides by a hundred metres). Measured on the new world's map: the crest
 * between Moharan and Kamara on a crest for 97% of its way, from it down to the plain 53%, the
 * plain 9%.
 */
import type { Vec2 } from './types';

export const AUTO_LIMITS = {
  /** The longest way along the shore, along a river, along a crest, as times the straight line. */
  coast: 2,
  river: 3,
  ridge: 1.6,
  /** The least share of a crest's way on a crest. */
  crestShare: 0.7,
  /** How far off the way on each side the land is looked at (map cells), and how much lower it must be (metres). */
  crestSide: 8,
  crestRise: 100,
};

/** The feature an automatic piece follows. */
export type AutoFeature = 'coast' | 'river' | 'ridge' | 'free';

/** The length of a line. */
export function lineLength(l: Vec2[]): number {
  let s = 0;
  for (let i = 1; i < l.length; i++) s += Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]);
  return s;
}

/**
 * The share of a way that runs on a crest: of its points every two cells, those higher than the
 * land `side` cells off on both sides, square to the way, by `rise` metres.
 */
export function crestShare(way: Vec2[], heightAt: (x: number, y: number) => number, side = AUTO_LIMITS.crestSide, rise = AUTO_LIMITS.crestRise): number {
  const pts: Vec2[] = [];
  for (let i = 1; i < way.length; i++) {
    const [p, q] = [way[i - 1], way[i]];
    const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 2));
    for (let k = 0; k < n; k++) pts.push([p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n]);
  }
  let on = 0;
  let all = 0;
  for (let i = 2; i < pts.length - 2; i++) {
    const [p0, p1] = [pts[i - 2], pts[i + 2]];
    const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) || 1;
    const nx = -(p1[1] - p0[1]) / len;
    const ny = (p1[0] - p0[0]) / len;
    const [x, y] = pts[i];
    const h = heightAt(x, y);
    all++;
    if (h > heightAt(x + nx * side, y + ny * side) + rise && h > heightAt(x - nx * side, y - ny * side) + rise) on++;
  }
  return all ? on / all : 0;
}

/** The ways an automatic piece may take, each looked for only when the ones before it do not hold. */
export interface AutoWays {
  coast: () => Vec2[] | null;
  river: () => Vec2[] | null;
  ridge: () => Vec2[] | null;
  heightAt: (x: number, y: number) => number;
}

/** The feature the piece from `a` to `b` follows, and its way (straight if none holds). */
export function autoWay(a: Vec2, b: Vec2, ways: AutoWays): { feature: AutoFeature; points: Vec2[] } {
  const straight = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (straight < 1e-6) return { feature: 'free', points: [a, b] };
  const within = (w: Vec2[] | null, ratio: number) => !!w && w.length >= 2 && lineLength(w) <= ratio * straight;
  const coast = ways.coast();
  if (within(coast, AUTO_LIMITS.coast)) return { feature: 'coast', points: coast! };
  const river = ways.river();
  if (within(river, AUTO_LIMITS.river)) return { feature: 'river', points: river! };
  const ridge = ways.ridge();
  if (within(ridge, AUTO_LIMITS.ridge) && crestShare(ridge!, ways.heightAt) >= AUTO_LIMITS.crestShare) return { feature: 'ridge', points: ridge! };
  return { feature: 'free', points: [a, b] };
}
