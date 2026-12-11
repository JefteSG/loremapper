/**
 * The way a border's piece takes between two points, in each mode (see model/borderDraft.ts): as
 * drawn, along a crest (model/ridgeRoute.ts), along the rivers (model/riverWay.ts), along the shore
 * (model/coastRoute.ts), or the feature found between them (model/autoLeg.ts). The same for the
 * Border tool, which asks it at every move of the pointer, and for the map's MCP server: the
 * rivers' net, the ways along them from a point and the shore walked from it are kept from one
 * question to the next, till the map's lines or its land change.
 */
import { simplifyPath } from '../core/math';
import { autoWay } from '../model/autoLeg';
import type { Leg } from '../model/borderDraft';
import type { BorderFollow } from '../model/borderRoute';
import { coastFrom, type CoastFrom } from '../model/coastRoute';
import { routeRidge } from '../model/ridgeRoute';
import { nearestRiver, riverFrom, riverNetOf, type RiverFrom, type RiverNetLines } from '../model/riverWay';
import { riverCurve } from '../model/rivers';
import type { PathFeature, Vec2 } from '../model/types';
import { finalCrest, previewCrest, ridgeLandOf } from './crestWays';
import { fillLand, shoreAt } from './realmLand';
import type { TerrainModel } from './TerrainModel';

/** How far, in map cells, a border led along a river may stand off the river's line, its points thinned. */
const RIVER_WAY_TOLERANCE = 0.2;

/** A crest's way between two points as far as it is known now, and whether it is the final one. */
export type CrestOf = (a: Vec2, b: Vec2) => { points: Vec2[]; final: boolean };

/** The Border tool's crest: the final way if it is worked out already, else the coarse one (the final worked out apart, see crestWays.ts). */
export const crestSoFar =
  (model: TerrainModel): CrestOf =>
  (a, b) => {
    const known = finalCrest(model, a, b);
    return { points: known ?? previewCrest(model, a, b), final: !!known };
  };

/** The final crest at once, however long it takes (for the MCP server, which has no pointer to keep moving). */
export const crestNow =
  (model: TerrainModel): CrestOf =>
  (a, b) => ({ points: routeRidge(ridgeLandOf(model), a, b), final: true });

/** What a piece is led by besides its mode. */
export interface WayOptions {
  /** How far off a river a point may be to be led along it, in map cells. */
  riverReach: number;
  /** The crest's way. */
  crest: CrestOf;
  /** Along the shore: the other way round, if there is one. */
  otherWay?: boolean;
  /** Automatic: straight, whatever lies between (Alt held). */
  straight?: boolean;
}

/** The ways of a border's pieces on this land, with what is kept from one question to the next. */
export class BorderWays {
  private rivers: { paths: object; net: RiverNetLines } | null = null;
  private along: { a: Vec2; net: RiverNetLines; reach: number; from: RiverFrom | null; shift: number } | null = null;
  private shore: { a: Vec2; rev: string; from: CoastFrom | null } | null = null;

  readonly model: TerrainModel;

  constructor(model: TerrainModel) {
    this.model = model;
  }

  /** The rivers of the map's lines as one net, made anew only when the lines change. */
  riverNet(paths: Record<string, PathFeature>): RiverNetLines {
    if (this.rivers?.paths !== paths) {
      const lines = Object.values(paths).filter((p) => p.kind === 'river' && !p.hidden && p.points.length >= 2).map((p) => riverCurve(p.points));
      this.rivers = { paths, net: riverNetOf(lines) };
    }
    return this.rivers.net;
  }

  private span = () => (this.model.height.wrap ? this.model.W : undefined);

  /** The point of a river within `reach` of `p` a border's point is put on (none: no river near). */
  riverPoint(paths: Record<string, PathFeature>, p: Vec2, reach: number): Vec2 | null {
    const on = nearestRiver(this.riverNet(paths), p, reach, this.span());
    return on ? [on.at[0] + on.shift, on.at[1]] : null;
  }

  /** The way along the rivers from the river by `a` to the river by `b`, from `a` to `b`; none if no rivers join them. */
  riverWay(paths: Record<string, PathFeature>, a: Vec2, b: Vec2, reach: number): Vec2[] | null {
    const net = this.riverNet(paths);
    const span = this.span();
    const geo = this.model.geo;
    const al = this.along;
    if (!al || al.a[0] !== a[0] || al.a[1] !== a[1] || al.net !== net || al.reach !== reach) {
      const on = nearestRiver(net, a, reach, span);
      this.along = { a, net, reach, from: on ? riverFrom(net, on) : null, shift: on?.shift ?? 0 };
    }
    const now = this.along!;
    const to = now.from ? nearestRiver(net, b, reach, span) : null;
    const way = to && now.from!.wayTo(to);
    if (!way) return null;
    // (the way as the rivers' lines have it, moved by whole rounds of the map to lie by the first point)
    const pts = way.map(([x, y]) => [x + now.shift, y] as Vec2);
    if (span) for (let i = 1; i < pts.length; i++) pts[i] = [pts[i - 1][0] + geo.deltaX(pts[i - 1][0], pts[i][0]), pts[i][1]];
    const out: Vec2[] = [a];
    for (const p of [...pts, b]) {
      const q = out[out.length - 1];
      if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6) out.push(p);
    }
    // (the rivers' lines are dense, a point every few tenths of a cell: kept as far as a fifth of a cell off them)
    return simplifyPath(out, RIVER_WAY_TOLERANCE);
  }

  /** The shore walked from `a`, kept for the next question from it (till the land changes). */
  shoreFrom(a: Vec2): CoastFrom | null {
    const model = this.model;
    const rev = `${model.revision.height},${model.revision.lake},${model.seaLevel}`;
    const sh = this.shore;
    if (!sh || sh.a[0] !== a[0] || sh.a[1] !== a[1] || sh.rev !== rev) this.shore = { a, rev, from: coastFrom(fillLand(model), a, { shoreAt: shoreAt(model) }) };
    return this.shore!.from;
  }

  /** The piece from `a` to `b` in mode `mode` (for the lines of `paths`), as far as it is known now. */
  leg(paths: Record<string, PathFeature>, a: Vec2, b: Vec2, mode: BorderFollow, o: WayOptions): Leg {
    if (mode === 'ridge') {
      const c = o.crest(a, b);
      return { mode, to: b, points: c.points, final: c.final };
    }
    // (along a river: the way along the rivers from the river by one point to the river by the other; none, straight)
    if (mode === 'river') {
      const way = this.riverWay(paths, a, b, o.riverReach);
      return { mode, to: b, points: way ?? [a, b], final: true, ways: way ? [way] : [] };
    }
    // (along the shore: the shorter way round, or the other if it was asked; none, straight)
    if (mode === 'coast') {
      const ways = this.shoreFrom(a)?.ways(b) ?? [];
      const way = o.otherWay && ways.length > 1 ? 1 : 0;
      return { mode, to: b, points: ways[way] ?? [a, b], final: true, ways, way };
    }
    if (mode === 'auto') return this.autoLeg(paths, a, b, o);
    return { mode, to: b, points: [a, b], final: mode === 'free' };
  }

  /** The piece from `a` to `b` in the automatic mode: led along the feature found between them. */
  private autoLeg(paths: Record<string, PathFeature>, a: Vec2, b: Vec2, o: WayOptions): Leg {
    const model = this.model;
    if (o.straight) return { mode: 'free', to: b, points: [a, b], final: true, auto: true };
    // (along the shore only from past the shore to past the shore, as in mode 4: a point on the land by it takes no shore)
    const wet = shoreAt(model);
    let ways: Vec2[][] = [];
    let crestFinal = true;
    const pick = autoWay(a, b, {
      coast: () => {
        if (wet(a[0], a[1]) || wet(b[0], b[1])) return null;
        ways = this.shoreFrom(a)?.ways(b) ?? [];
        return ways[0] ?? null;
      },
      river: () => this.riverWay(paths, a, b, o.riverReach),
      ridge: () => {
        const c = o.crest(a, b);
        crestFinal = c.final;
        return c.points;
      },
      heightAt: (x, y) => model.landHeightAt(model.geo.wrapX(x), y),
    });
    if (pick.feature === 'coast') return { mode: 'coast', to: b, points: pick.points, final: true, ways, way: 0, auto: true };
    if (pick.feature === 'ridge') return { mode: 'ridge', to: b, points: pick.points, final: crestFinal, auto: true };
    return { mode: pick.feature, to: b, points: pick.points, final: true, auto: true };
  }
}
