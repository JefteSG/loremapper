import { Container, Graphics, Text, TextStyle } from 'pixi.js';
import type { Geo } from '../core/geo';
import { simplifyPath } from '../core/math';
import { objectCorners, objectHandles, rotateHandle } from '../assets/objectGeometry';
import type { MapDocument, SelectionRef, Vec2 } from '../model/types';
import { brushWeight } from '../terrain/brushes';
import { roadLook } from '../model/roads';
import { FONT_FAMILY } from './fonts';
import type { WorldLayer } from './MapRenderer';
import { territoryLabelPos } from './TerritoryLayer';
import { fixedOutline, outlineCurve, pathLine, sampleSpline } from '../model/curves';
import { looseEnds } from '../model/borderJunctions';
import { pathLayerOf } from '../model/layers';
import { dashes, strokePolyline } from './vectorGeometry';

export interface BrushCursor {
  x: number;
  y: number;
  radiusKm: number;
  falloff: number;
  color: number;
  /** Its size in words, written over the ring. */
  label?: string;
}

export interface MeasureState {
  points: Vec2[];
  /** great-circle polylines per segment */
  arcs: Vec2[][];
  labels: { x: number; y: number; text: string }[];
}

export interface OverlayState {
  brush: BrushCursor | null;
  /**
   * A line being drawn: its points, and the pointer it runs on to. `corners`: straight from point
   * to point (a road laid straight), else a smooth curve; `guides`: the guides the next point
   * follows, drawn dashed; `label`: what to write by the pointer (the length of the last piece).
   */
  draft: { points: Vec2[]; closed: boolean; color: number; cursor: Vec2 | null; corners?: boolean; guides?: { a: Vec2; b: Vec2 }[]; label?: string; legs?: DraftLeg[]; fill?: { pieces: Vec2[][]; color: number } } | null;
  measure: MeasureState | null;
  marquee: { x0: number; y0: number; x1: number; y1: number } | null;
  hover: SelectionRef | null;
  stampPreview: { x: number; y: number; w: number; h: number; rotation: number } | null;
  /** shoreline of the inspected landmass / water body: polylines [x0, y0, x1, y1, …] in world cells */
  region: Float32Array[] | null;
  /** Crest lines of mountain ranges (smooth curves), shown while drawing them. */
  crests: { lines: Vec2[][]; active: boolean }[] | null;
  /** Where a line being drawn will join another one. */
  snap: Vec2 | null;
  /**
   * What a border's end drawn at `snap` closes on, marked there and named by it: another border
   * (a diamond), the shore (a ring the colour of water), or its own first point, the ring closed by
   * a click there (two rings). None: the plain mark of a join.
   */
  snapMark: { kind: 'border' | 'shore' | 'close' | 'river'; label: string } | null;
  /** Water sources (the one being edited is active). */
  sources: { at: Vec2; active: boolean }[] | null;
  /** Where the water of a source being placed or moved would go: its courses, and its lakes' cells (corners). */
  waterPreview: { lines: Vec2[][]; lakes: Vec2[] } | null;
  /**
   * The document's detail areas, shown while they are worked with: the active one (picked in the
   * list or with the area tool) in the accent, with handles to resize it when `handles`.
   */
  areas: { show: boolean; active: string | null; hover: string | null; handles: boolean };
  /** A rectangle being placed or changed as an area: whether it can be one, and what to write by it. */
  areaDraft: { x: number; y: number; w: number; h: number; ok: boolean; text: string } | null;
  /** While working inside a detail area: its frame; the world around it is dimmed. */
  dim: { x: number; y: number; w: number; h: number } | null;
  /** The stretch of a border picked to be drawn again: its line, its first point and its last, once picked. */
  stretch: { line: Vec2[]; a: Vec2; b: Vec2 | null } | null;
}

/** An area smaller than this on screen (px) is marked by a dot, so it can be found from afar. */
export const AREA_DOT_PX = 8;
const AREA_BAD = 0xff6b5b;

const ACCENT = 0xf2b14a;
/** The colour of a border's piece led along the crest, as it is drawn. */
const CREST_LEG = 0x8a4b16;
/** The colour of a border's piece along the shore, as it is drawn (no border kept there). */
const COAST_LEG = 0x1f8a80;

/**
 * A piece of a border being drawn, between two of its points or from the last to the pointer,
 * drawn as its mode says: as drawn, a plain line in the border's colour; along the crest, dashed
 * brown; along a river, dashed blue; along the shore (where no border is kept), short teal dashes. A way not final yet (the coarse preview while the final one is
 * worked out) is drawn dotted and faint.
 */
export interface DraftLeg {
  points: Vec2[];
  mode: 'free' | 'ridge' | 'river' | 'coast';
  final: boolean;
}
/** The mark of a border's end put at the shore: the colour of water (as a source's drop). */
const WATER_MARK = 0x2f6f9f;
/** The mark of a border's end left loose (the border it was put on deleted). */
const LOOSE_MARK = 0xd0342c;

/** Of many points, those at least `gap` apart one from the last kept, both ends kept: where handles are drawn on a line kept as traced. */
function spaced(points: Vec2[], gap: number): Vec2[] {
  if (points.length < 3) return points;
  const out: Vec2[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [lx, ly] = out[out.length - 1];
    if (Math.hypot(points[i][0] - lx, points[i][1] - ly) >= gap) out.push(points[i]);
  }
  out.push(points[points.length - 1]);
  return out;
}

/** Interaction overlay: cursor, selection handles, drafts, measurement. */
export class OverlayLayer implements WorldLayer {
  readonly container = new Container();
  private g = new Graphics();
  /** the inspected region's outline: rebuilt only when the region or the zoom level changes noticeably */
  private regionG = new Graphics();
  private regionKey: { lines: Float32Array[] | null; bucket: number } = { lines: null, bucket: NaN };
  private texts = new Container();
  private textPool: Text[] = [];
  private style = new TextStyle({
    fontFamily: FONT_FAMILY.sans,
    fontSize: 12,
    fontWeight: '600',
    fill: '#ffffff',
    stroke: { color: '#1b1612', width: 3.5, join: 'round' },
  });
  state: OverlayState = { brush: null, draft: null, measure: null, marquee: null, hover: null, stampPreview: null, region: null, crests: null, snap: null, snapMark: null, sources: null, waterPreview: null, areas: { show: false, active: null, hover: null, handles: false }, areaDraft: null, dim: null, stretch: null };
  private doc: MapDocument | null = null;
  private selection: SelectionRef[] = [];
  private dirty = true;
  private zoom = 1;
  private geo: Geo;
  private labelBounds: (id: string) => { w: number; h: number } | null;

  constructor(geo: Geo, labelBounds: (id: string) => { w: number; h: number } | null) {
    this.geo = geo;
    this.labelBounds = labelBounds;
    this.container.addChild(this.regionG, this.g, this.texts);
  }

  setGeo(geo: Geo) {
    this.geo = geo;
  }

  set(patch: Partial<OverlayState>) {
    this.state = { ...this.state, ...patch };
    // (a join marked anew is a plain one, unless said what a border's end closes on there)
    if ('snap' in patch && !('snapMark' in patch)) this.state.snapMark = null;
    this.dirty = true;
  }

  setContext(doc: MapDocument, selection: SelectionRef[]) {
    this.doc = doc;
    this.selection = selection;
    this.dirty = true;
  }

  prepare(zoom: number, zoomChanged: boolean) {
    if (!this.dirty && !zoomChanged) return;
    this.dirty = false;
    this.zoom = zoom;
    this.draw();
  }

  /** The pieces of a border being drawn, each as its mode says (see DraftLeg). */
  private drawLegs(g: Graphics, legs: DraftLeg[], color: number, px: number) {
    for (const leg of legs) {
      if (leg.points.length < 2) continue;
      // (a light edge under it, so a dashed piece reads over any ground)
      strokePolyline(g, leg.points);
      g.stroke({ width: 4.4 * px, color: 0xffffff, alpha: leg.final ? 0.55 : 0.3, cap: 'round', join: 'round' });
      const ink = leg.mode === 'ridge' ? CREST_LEG : leg.mode === 'river' ? WATER_MARK : leg.mode === 'coast' ? COAST_LEG : color;
      if (!leg.final) {
        for (const piece of dashes(leg.points, 2 * px, 4 * px)) strokePolyline(g, piece);
        g.stroke({ width: 2.2 * px, color: ink, alpha: 0.6, cap: 'round' });
      } else if (leg.mode === 'coast') {
        for (const piece of dashes(leg.points, 4 * px, 5 * px)) strokePolyline(g, piece);
        g.stroke({ width: 2.4 * px, color: ink, alpha: 0.9, cap: 'round' });
      } else if (leg.mode === 'free') {
        strokePolyline(g, leg.points);
        g.stroke({ width: 2.4 * px, color: ink, alpha: 0.95, cap: 'round', join: 'round' });
      } else {
        for (const piece of dashes(leg.points, 9 * px, 4 * px)) strokePolyline(g, piece);
        g.stroke({ width: 2.8 * px, color: ink, alpha: 0.95, cap: 'round', join: 'round' });
      }
    }
  }

  private text(i: number, s: string, x: number, y: number) {
    let t = this.textPool[i];
    if (!t) {
      t = new Text({ text: s, style: this.style, resolution: 2 });
      t.anchor.set(0.5, 1.2);
      this.textPool.push(t);
      this.texts.addChild(t);
    }
    t.text = s;
    t.visible = true;
    t.position.set(x, y);
    t.scale.set(1 / this.zoom);
  }

  /** A square resize handle, `r` px from its centre to a side. */
  private square(x: number, y: number, r: number) {
    const px = 1 / this.zoom;
    this.g.rect(x - r * px, y - r * px, 2 * r * px, 2 * r * px).fill({ color: 0xffffff }).stroke({ width: 1.4 * px, color: 0x1b1612 });
  }

  private handle(x: number, y: number, r = 4.5, fill = 0xffffff) {
    const px = 1 / this.zoom;
    this.g.circle(x, y, r * px).fill({ color: fill }).stroke({ width: 1.5 * px, color: 0x1b1612 });
  }

  /**
   * Inspected landmass or water body: a soft glow under a crisp line. Line
   * widths are in screen pixels, so the geometry is rebuilt per zoom step
   * (√2 apart), simplified to what that zoom can show.
   */
  private drawRegion() {
    const lines = this.state.region;
    const bucket = Math.round(Math.log2(this.zoom) * 2);
    if (lines === this.regionKey.lines && bucket === this.regionKey.bucket) return;
    this.regionKey = { lines, bucket };
    const g = this.regionG;
    g.clear();
    if (!lines?.length) return;
    const z = Math.pow(2, bucket / 2);
    const px = 1 / z;
    const tol = Math.max(0.35, 0.6 * px);
    const simple = lines.map((l) => {
      const pts: Vec2[] = [];
      for (let i = 0; i < l.length; i += 2) pts.push([l[i], l[i + 1]]);
      return pts.length > 2 ? simplifyPath(pts, tol) : pts;
    });
    for (const [w, alpha] of [
      [6, 0.25],
      [1.8, 1],
    ] as const) {
      for (const pts of simple) {
        g.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
      }
      g.stroke({ width: w * px, color: ACCENT, alpha, cap: 'butt', join: 'miter', miterLimit: 3 });
    }
  }

  /** A frame of an area: a dark edge under a coloured line, dashed while it is only being placed. */
  private frame(x: number, y: number, w: number, h: number, color: number, width: number, alpha = 1) {
    const px = 1 / this.zoom;
    this.g.rect(x, y, w, h).stroke({ width: (width + 2) * px, color: 0x1b1612, alpha: 0.45 * alpha });
    this.g.rect(x, y, w, h).stroke({ width: width * px, color, alpha });
  }

  /** Detail areas and the one being placed; returns the next free text. */
  private drawAreas(ti: number): number {
    const s = this.state;
    const px = 1 / this.zoom;
    const g = this.g;
    if (s.dim) {
      // the world around the area worked in, dimmed (far enough out to cover any view of it)
      const { x, y, w, h } = s.dim;
      const m = Math.max(this.geo.W, this.geo.H);
      g.rect(x - m, y - m, w + 2 * m, m)
        .rect(x - m, y + h, w + 2 * m, m)
        .rect(x - m, y, m, h)
        .rect(x + w, y, m, h)
        .fill({ color: 0x14110e, alpha: 0.45 });
    }
    if (s.areas.show && this.doc) {
      for (const a of Object.values(this.doc.areas)) {
        const on = a.id === s.areas.active;
        const hover = a.id === s.areas.hover;
        const color = on ? ACCENT : 0xffffff;
        if (Math.max(a.w, a.h) * this.zoom < AREA_DOT_PX) {
          const cx = a.x + a.w / 2;
          const cy = a.y + a.h / 2;
          g.circle(cx, cy, 4.5 * px).fill({ color, alpha: on || hover ? 1 : 0.85 }).stroke({ width: 1.5 * px, color: 0x1b1612 });
          if (on || hover) this.text(ti++, a.name, cx, cy - 5 * px);
          continue;
        }
        g.rect(a.x, a.y, a.w, a.h).fill({ color, alpha: hover || on ? 0.1 : 0.04 });
        this.frame(a.x, a.y, a.w, a.h, color, on ? 2 : 1.4, on || hover ? 1 : 0.8);
        this.text(ti++, a.name, a.x + a.w / 2, a.y - 2 * px);
        if (on && s.areas.handles)
          for (const [hx, hy] of [
            [a.x, a.y],
            [a.x + a.w, a.y],
            [a.x + a.w, a.y + a.h],
            [a.x, a.y + a.h],
          ])
            this.square(hx, hy, 4);
      }
    }
    const d = s.areaDraft;
    if (d) {
      const color = d.ok ? ACCENT : AREA_BAD;
      const small = Math.max(d.w, d.h) * this.zoom < AREA_DOT_PX;
      if (small) g.circle(d.x + d.w / 2, d.y + d.h / 2, 5 * px).stroke({ width: 2 * px, color });
      else {
        g.rect(d.x, d.y, d.w, d.h).fill({ color, alpha: 0.12 });
        this.frame(d.x, d.y, d.w, d.h, color, 2);
      }
      if (d.text) this.text(ti++, d.text, d.x + d.w / 2, small ? d.y + d.h / 2 - 6 * px : d.y - 2 * px);
    }
    return ti;
  }

  private draw() {
    const g = this.g;
    const px = 1 / this.zoom;
    g.clear();
    for (const t of this.textPool) t.visible = false;
    let ti = 0;
    const doc = this.doc;
    const s = this.state;

    this.drawRegion();

    // selection
    if (doc) {
      const refs = [...this.selection];
      if (s.hover && !refs.some((r) => r.id === s.hover!.id)) refs.push(s.hover);
      for (const ref of refs) {
        const isHover = !this.selection.some((r) => r.id === ref.id);
        const color = isHover ? 0xffffff : ACCENT;
        const alpha = isHover ? 0.6 : 1;
        if (ref.kind === 'object') {
          const o = doc.objects[ref.id];
          if (!o) continue;
          const c = objectCorners(o, 2 * px);
          g.poly(c.flat()).stroke({ width: 1.6 * px, color, alpha });
          if (!isHover && this.selection.length === 1 && !o.locked) {
            const [rx, ry] = rotateHandle(o, this.zoom);
            const top: Vec2 = [(c[0][0] + c[1][0]) / 2, (c[0][1] + c[1][1]) / 2];
            g.moveTo(top[0], top[1]).lineTo(rx, ry).stroke({ width: 1.2 * px, color: ACCENT });
            this.handle(rx, ry, 5, ACCENT);
            // corners resize keeping the proportions, sides stretch one way
            const hs = objectHandles(o, 2 * px);
            hs.forEach(([x, y], i) => this.square(x, y, i < 4 ? 4 : 3.2));
          }
        } else if (ref.kind === 'path') {
          const p = doc.paths[ref.id];
          if (!p || p.points.length < 2) continue;
          const pts = pathLine(p, this.zoom);
          strokePolyline(g, pts);
          // (a road as wide as it is drawn: its line, or itself close up)
          let w = p.width;
          if (p.kind === 'road') {
            const look = roadLook(p, this.zoom, this.geo.kmPerCellY);
            w = look.surface > 0.5 ? look.real : look.line;
          }
          g.stroke({ width: Math.max(w + 4 * px, 5 * px), color, alpha: 0.35 * alpha, cap: 'round', join: 'round' });
          if (!isHover) {
            strokePolyline(g, p.points);
            g.stroke({ width: 1 * px, color: 0xffffff, alpha: 0.6 });
            const ends = new Set([p.points[0], p.points[p.points.length - 1]]);
            for (const q of p.kind === 'border' && p.corners ? spaced(p.points, 6 * px) : p.points) this.handle(q[0], q[1], ends.has(q) ? 5 : 4, q === p.points[0] ? 0x8fd0ff : 0xffffff);
          }
        } else if (ref.kind === 'territory') {
          const t = doc.territories[ref.id];
          if (!t || t.points.length < 3) continue;
          const pts = outlineCurve(t, this.zoom);
          g.poly(pts.flat()).stroke({ width: 3 * px, color, alpha: 0.8 * alpha });
          if (!isHover) {
            // (a traced outline is not moved corner by corner)
            // (of an outline kept as traced, a handle where they would not crowd one on another)
            if (!fixedOutline(t)) for (const [x, y] of t.corners ? spaced(t.points, 6 * px) : t.points) this.handle(x, y, 4);
            const [lx, ly] = territoryLabelPos(t);
            this.handle(lx, ly, 5, ACCENT);
          }
        } else if (ref.kind === 'label') {
          const l = doc.labels[ref.id];
          const b = this.labelBounds(ref.id);
          if (!l || !b) continue;
          const a = (l.rotation * Math.PI) / 180;
          const hw = b.w / 2 + 4 * px;
          const hh = b.h / 2 + 2 * px;
          const corners = [
            [-hw, -hh],
            [hw, -hh],
            [hw, hh],
            [-hw, hh],
          ].map(([x, y]) => [l.x + x * Math.cos(a) - y * Math.sin(a), l.y + x * Math.sin(a) + y * Math.cos(a)]);
          g.poly(corners.flat()).stroke({ width: 1.5 * px, color, alpha });
        }
      }
    }

    ti = this.drawAreas(ti);

    // stamp preview
    if (s.stampPreview) {
      const { x, y, w, h, rotation } = s.stampPreview;
      const a = (rotation * Math.PI) / 180;
      const pts = [
        [-w / 2, -h / 2],
        [w / 2, -h / 2],
        [w / 2, h / 2],
        [-w / 2, h / 2],
      ].map(([u, v]) => [x + u * Math.cos(a) - v * Math.sin(a), y + u * Math.sin(a) + v * Math.cos(a)]);
      g.poly(pts.flat()).stroke({ width: 1.2 * px, color: 0xffffff, alpha: 0.8 });
    }

    // crest lines of mountain ranges: a dark line with a light edge, the active range in the accent
    if (s.crests) {
      for (const r of s.crests)
        for (const line of r.lines) {
          if (line.length < 2) continue;
          strokePolyline(g, line);
          g.stroke({ width: 4.2 * px, color: 0xfff6e6, alpha: 0.55, cap: 'round', join: 'round' });
          strokePolyline(g, line);
          g.stroke({ width: 2 * px, color: r.active ? ACCENT : 0x3b2a1e, alpha: 0.95, cap: 'round', join: 'round' });
        }
    }
    // where the water would go: lakes as a wash of blue, rivers as blue lines with a light edge
    if (s.waterPreview) {
      for (const [x, y] of s.waterPreview.lakes) g.rect(x, y, 1, 1);
      if (s.waterPreview.lakes.length) g.fill({ color: 0x4f86ad, alpha: 0.4 });
      for (const line of s.waterPreview.lines) {
        if (line.length < 2) continue;
        strokePolyline(g, line);
        g.stroke({ width: 4.5 * px, color: 0xffffff, alpha: 0.6, cap: 'round', join: 'round' });
        strokePolyline(g, line);
        g.stroke({ width: 2.2 * px, color: 0x3f7fae, alpha: 0.95, cap: 'round', join: 'round' });
      }
    }
    // water sources: a drop of water ringed in white, the one being edited in the accent
    if (s.sources) {
      for (const src of s.sources) {
        const [x, y] = src.at;
        if (src.active) g.circle(x, y, 10 * px).stroke({ width: 2.5 * px, color: ACCENT, alpha: 1 });
        g.circle(x, y, 6 * px).fill({ color: 0x2f6f9f, alpha: 1 }).stroke({ width: 2 * px, color: 0xffffff, alpha: 0.95 });
        g.circle(x - 1.6 * px, y - 1.6 * px, 1.6 * px).fill({ color: 0xffffff, alpha: 0.8 });
      }
    }
    // the stretch of a border picked to be drawn again: the accent along it, over a light edge; its first point filled, its last ringed
    if (s.stretch) {
      const { line, a, b } = s.stretch;
      if (line.length >= 2) {
        strokePolyline(g, line);
        g.stroke({ width: 7 * px, color: 0xffffff, alpha: 0.7, cap: 'round', join: 'round' });
        strokePolyline(g, line);
        g.stroke({ width: 3.5 * px, color: ACCENT, alpha: 1, cap: 'round', join: 'round' });
      }
      g.circle(a[0], a[1], 6 * px).fill({ color: ACCENT, alpha: 1 }).stroke({ width: 2 * px, color: 0xffffff, alpha: 1 });
      if (b) g.circle(b[0], b[1], 6 * px).fill({ color: 0xffffff, alpha: 0.95 }).stroke({ width: 2.5 * px, color: ACCENT, alpha: 1 });
    }
    // borders' ends left loose by a border deleted: a red ring crossed, until they are put on something again
    if (this.doc && this.doc.systemLayers[pathLayerOf('border')].visible)
      for (const e of looseEnds(this.doc.paths)) {
        const [x, y] = e.at;
        const r = 6 * px;
        g.circle(x, y, r).fill({ color: 0xffffff, alpha: 0.9 }).stroke({ width: 2.5 * px, color: LOOSE_MARK, alpha: 1 });
        g.moveTo(x - r * 0.55, y - r * 0.55).lineTo(x + r * 0.55, y + r * 0.55).moveTo(x + r * 0.55, y - r * 0.55).lineTo(x - r * 0.55, y + r * 0.55).stroke({ width: 2 * px, color: LOOSE_MARK, alpha: 1 });
      }
    if (s.snap) {
      const [x, y] = s.snap;
      if (s.snapMark?.kind === 'border') {
        const r = 7 * px;
        g.poly([x, y - r, x + r, y, x, y + r, x - r, y]).fill({ color: 0xffffff, alpha: 0.9 }).stroke({ width: 2 * px, color: ACCENT, alpha: 1 });
        g.circle(x, y, 2.2 * px).fill({ color: ACCENT, alpha: 1 });
      } else if (s.snapMark?.kind === 'close') {
        // (a click there closes the ring: two rings, round the border's first point)
        g.circle(x, y, 9 * px).fill({ color: 0xffffff, alpha: 0.85 }).stroke({ width: 2.2 * px, color: ACCENT, alpha: 1 });
        g.circle(x, y, 4.5 * px).stroke({ width: 2 * px, color: ACCENT, alpha: 1 });
      } else if (s.snapMark?.kind === 'river') {
        // (on a river: a ring in the water's colour, its middle on the river's line)
        g.circle(x, y, 6 * px).stroke({ width: 2.5 * px, color: WATER_MARK, alpha: 1 });
        g.circle(x, y, 2 * px).fill({ color: WATER_MARK, alpha: 1 });
      } else if (s.snapMark?.kind === 'shore') {
        g.circle(x, y, 7 * px).fill({ color: 0xffffff, alpha: 0.85 }).stroke({ width: 2.5 * px, color: WATER_MARK, alpha: 1 });
        g.circle(x, y, 2.5 * px).fill({ color: WATER_MARK, alpha: 1 });
      } else {
        g.circle(x, y, 7 * px).stroke({ width: 2 * px, color: ACCENT, alpha: 1 });
        g.circle(x, y, 2.5 * px).fill({ color: ACCENT, alpha: 1 });
      }
      if (s.snapMark) this.text(ti++, s.snapMark.label, x, y + 18 * px);
    }

    // draft polyline / polygon
    // (the guides a road laid straight follows, dashed under the line: before its first point too)
    for (const gd of s.draft?.guides ?? []) {
      for (const piece of dashes([gd.a, gd.b], 6 * px, 4 * px)) strokePolyline(g, piece);
      g.stroke({ width: 1.4 * px, color: ACCENT, alpha: 0.9 });
    }
    if (s.draft && s.draft.points.length) {
      const pts = s.draft.cursor ? [...s.draft.points, s.draft.cursor] : s.draft.points;
      // (the realm a border drawn round closes, tinted in its colour, under the line)
      for (const piece of s.draft.fill?.pieces ?? []) {
        if (piece.length < 3) continue;
        g.poly(piece.flat()).fill({ color: s.draft.fill!.color, alpha: 0.3 });
        strokePolyline(g, piece, true);
        g.stroke({ width: 1.6 * px, color: s.draft.fill!.color, alpha: 0.9, join: 'round' });
      }
      if (s.draft.legs) this.drawLegs(g, s.draft.legs, s.draft.color, px);
      else if (pts.length >= 2) {
        const line = s.draft.corners ? pts : sampleSpline(pts, this.zoom, s.draft.closed && pts.length > 2);
        strokePolyline(g, line, s.draft.closed && pts.length > 2);
        g.stroke({ width: 2.2 * px, color: s.draft.color, alpha: 0.95, cap: 'round', join: 'round' });
      }
      for (const [x, y] of spaced(s.draft.points, 6 * px)) this.handle(x, y, 3.5);
      if (s.draft.label && s.draft.cursor) this.text(ti++, s.draft.label, s.draft.cursor[0], s.draft.cursor[1] - 10 * px);
    }

    // marquee
    if (s.marquee) {
      const { x0, y0, x1, y1 } = s.marquee;
      g.rect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0))
        .fill({ color: ACCENT, alpha: 0.08 })
        .stroke({ width: 1 * px, color: ACCENT });
    }

    // measurement
    if (s.measure) {
      for (const arc of s.measure.arcs) {
        strokePolyline(g, arc);
        g.stroke({ width: 3.5 * px, color: 0x1b1612, alpha: 0.7, cap: 'round', join: 'round' });
        strokePolyline(g, arc);
        g.stroke({ width: 1.8 * px, color: 0xffffff, cap: 'round', join: 'round' });
      }
      for (const [x, y] of s.measure.points) this.handle(x, y, 4, ACCENT);
      for (const l of s.measure.labels) this.text(ti++, l.text, l.x, l.y);
    }

    // brush cursor: a true circle on the sphere, which is stretched in equirectangular
    if (s.brush) {
      const b = s.brush;
      const ring = (frac: number) => {
        const out: number[] = [];
        const r = b.radiusKm * frac;
        for (let i = 0; i <= 72; i++) {
          const th = (i / 72) * Math.PI * 2;
          const dy = (Math.cos(th) * r) / this.geo.kmPerCellY;
          const yy = Math.min(this.geo.H, Math.max(0, b.y + dy));
          const kx = Math.max(1e-3, Math.abs(this.geo.kmPerCellX(yy)));
          const dx = Math.min(this.geo.W / 2, (Math.sin(th) * r) / kx);
          out.push(b.x + dx, yy);
        }
        return out;
      };
      const outer = ring(1);
      g.poly(outer).stroke({ width: 3 * px, color: 0x000000, alpha: 0.35 });
      g.poly(outer).stroke({ width: 1.4 * px, color: b.color, alpha: 0.95 });
      if (b.falloff > 0.05 && b.falloff < 0.98) {
        // inner ring where the falloff starts
        let inner = 1 - b.falloff;
        // match the 50 % weight contour for clarity
        while (inner < 1 && brushWeight(inner, b.falloff) > 0.5) inner += 0.01;
        g.poly(ring(inner)).stroke({ width: 1 * px, color: b.color, alpha: 0.45 });
      }
      g.circle(b.x, b.y, 1.5 * px).fill({ color: b.color });
      if (b.label) this.text(ti++, b.label, b.x, Math.max(0, b.y - b.radiusKm / this.geo.kmPerCellY) - 3 * px);
    }
  }
}
