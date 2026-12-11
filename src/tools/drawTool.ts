import { track } from '../analytics';
import { simplifyPath, uid } from '../core/math';
import { addFeature, addFeatures } from '../editor/commands';
import { addRoad } from '../editor/fieldRoads';
import { editor } from '../editor/Editor';
import { addCrestLine, snapToCrest } from '../editor/ranges';
import { fillAt, lassoRegions } from '../editor/regions';
import { innerPoints, lassoPieces, nextRealmColor, type LassoPiece } from '../model/lassoRealm';
import type { TracedRegion } from '../model/regionTrace';
import { routeThrough, type BorderFollow } from '../model/borderRoute';
import type { DraftLeg } from '../render/OverlayLayer';
import { autoWay } from '../model/autoLeg';
import { coastFrom, type CoastFrom } from '../model/coastRoute';
import { nearestRiver, riverFrom, riverNetOf, type RiverFrom, type RiverNetLines } from '../model/riverWay';
import { fillLand, shoreAt } from '../terrain/realmLand';
import { askedMode, closedRing, keptBorders, otherWay, pending, type BorderDraft, putPoint, settle, takeBack, type KeptBorder, type Leg } from '../model/borderDraft';
import { askFinalCrest, crestKey, finalCrest, previewCrest } from '../terrain/crestWays';
import type { BorderEnd } from '../model/borderSnap';
import { endRef } from '../model/borderJunctions';
import { borderLine, roundSpan, snapBorderPoint, snapMarkOf } from '../editor/borderEnds';
import { settleOn } from '../model/borderJunctions';
import { replaceStretch } from '../model/borderStretch';
import { history } from '../model/history';
import { pathLayerOf } from '../model/layers';
import { mapSpan } from '../model/names';
import { autoNameSize, joinRealm } from '../model/realms';
import { roadKindOf, roadSnapAt, type RoadSnap } from '../model/roadSnap';
import { curveLengths, riverCurve, riverNet, widthAt } from '../model/rivers';
import type { PathFeature, Territory, Vec2 } from '../model/types';
import { hexToNumber } from '../render/styles';
import { useDoc } from '../store/docStore';
import { useEditor } from '../store/editorStore';
import type { ToolId } from '../store/tools';
import { crestCurve } from '../terrain/ranges';
import { cellsAlong, erodeRiver } from '../terrain/riverErosion';
import { riverSnapAt, snapRiver, type SnappedRiver } from '../terrain/riverSnap';
import { routeRiverThrough } from '../model/riverRoute';
import { nearX } from './hitTest';
import { BORDER_SNAP_PX, CREST_SNAP_PX, GUIDE_PX, GUIDE_REACH_PX, riverSnapRadius, ROAD_SNAP_PX, snaps } from './reach';
import { guideRoadPoint, type GuideRoad, type Guided } from '../model/roadGuides';
import { curveNear, keepTraced, pathLine, sampleSpline, TRACE_STEP } from '../model/curves';
import { scaleAt } from '../editor/buildings';
import { formatLength } from '../core/units';
import type { Session } from './session';
import type { SourceTool } from './sourceTool';
import { t } from '../i18n';

/** A line drawn freehand: a press that does not move is a click (a point added to the draft). */
interface FreehandDrag {
  points: Vec2[];
  startScreen: Vec2;
  moved: boolean;
  /** A road's point, or a border's end, is put where the pointer is, not on what is near it: the switch off, or Alt held at the press (see snaps). */
  free: boolean;
}

function darken(hex: string): string {
  const v = hex.replace('#', '');
  const f = (i: number) => Math.round(parseInt(v.slice(i, i + 2), 16) * 0.55).toString(16).padStart(2, '0');
  return `#${f(0)}${f(2)}${f(4)}`;
}

/** The most a river drawn by hand cuts into the land beyond its own channel, m (see `cutMost` in terrain/riverErosion.ts). */
const DRAWN_CUT_M = 12;

/** The tools that draw lines, by clicks or freehand: rivers, roads, borders, realms, the crests of ranges. */
export function drawTool(s: Session, source: SourceTool) {
  /**
   * Draft for click-to-add drawing (paths, territories). `on`: for each point of a road, the road it
   * was put on (none: put freely); `ends`: for each point of a border, what it was put on.
   */
  let draft: { tool: ToolId; points: Vec2[]; on: (string | null)[]; ends: (BorderEnd | null)[]; legs: Leg[]; redraw?: Redraw } | null = null;

  /** A stretch of a border drawn again: the border, its two points (by their places in it) and where they stand. */
  interface Redraw {
    id: string;
    from: number;
    to: number;
    a: Vec2;
    b: Vec2;
  }

  /**
   * A border is drawn piece by piece: between each two of its points a piece led as its mode says
   * (as drawn, along the crest, along a river: see BorderFollow), chosen piece by piece. `legs[i]`
   * runs from `draft.points[i]` to `draft.points[i + 1]`; `live` from the last point to the pointer.
   * A piece along the crest shows a coarse way at once and the final way when it is worked out (the
   * pointer still a moment, or the point put); the border is kept only as it is shown, all its
   * pieces final. `waiting`: Enter was pressed while a piece was being worked out.
   */
  let live: Leg | null = null;
  /** Whether the piece along the shore to the pointer is to go the other way round (4 pressed again), till its point is put. */
  let coastOther = false;
  /**
   * The realm the border being drawn round would fill, once its outline is closed (the lasso): worked
   * out a moment after it closes, shown tinted, and filled with the borders when they are kept.
   * `key`: the outline it was worked out for; `busy`: being worked out.
   */
  interface Lasso {
    key: string;
    paths: unknown;
    busy: boolean;
    /** The pieces of land it fills, the largest first (an island inside the outline, a piece of its own). */
    pieces: LassoPiece<TracedRegion>[];
    /** The realms filled already that the outline falls in. */
    taken: Territory[];
    /** The outline does not close: the realm would run out of it, so none is filled. */
    leaks: boolean;
    cut: Territory[];
    color: string;
  }
  let realm: Lasso | null = null;
  let realmTimer: ReturnType<typeof setTimeout> | null = null;
  /** The realm shown tinted now (the draft closed and its realm asked), or none. */
  let shown: Lasso | null = null;
  /** Whether it was said, this session, that the shore needs not be drawn along. */
  let shoreTold = false;
  let waiting = false;
  let idle: ReturnType<typeof setTimeout> | null = null;
  /** How long the pointer stays still before the final way of the piece to it is worked out, ms. */
  const IDLE_MS = 150;

  function down(e: PointerEvent, x: number, y: number) {
    const tool = s.tool;
    const st = useEditor.getState();
    if (tool === 'territory' && st.territoryDefaults.method === 'fill') {
      fillRealm(x, y);
      return;
    }
    if (tool === 'river' && st.riverMode === 'source') {
      source.down(e, x, y);
      return;
    }
    const d: FreehandDrag = { points: [[x, y]], startScreen: [e.clientX, e.clientY], moved: false, free: !snaps(tool === 'border' ? st.snap.borders : st.snap.roads, e.altKey) };
    s.drag = {
      kind: 'freehand',
      move(e, x, y) {
        const geo = editor.model!.geo;
        if (Math.hypot(e.clientX - d.startScreen[0], e.clientY - d.startScreen[1]) > 6) d.moved = true;
        // (every place the pointer passed since the last event, not only where it is now: the
        // browser hands the events of a quick stroke over once a frame, and the line between two
        // of them would cut across what was drawn)
        const passed = e.getCoalescedEvents?.() ?? [];
        const at: Vec2[] = passed.length > 1 ? passed.map((c) => s.world(c)) : [[x, y]];
        for (const [cx, cy] of at) {
          const last = d.points[d.points.length - 1];
          const qx = nearX(geo, d.points[0][0], cx);
          const gap = Math.hypot(qx - last[0], cy - last[1]);
          if (d.moved && (traced(s.tool) ? gap > TRACE_STEP : gap * editor.zoom > 4)) d.points.push([qx, cy]);
        }
        const px = nearX(geo, d.points[0][0], x);
        // (a road laid straight, with none being laid: dragged, a straight piece from the press to the pointer)
        if (d.moved && straight() && !draft) {
          const from = roadPoint(d.points[0][0], d.points[0][1], d.free, null, null);
          const to = roadPoint(px, y, d.free, from.at, null);
          showDraft([from.at], to.at, to.guided);
        } else if (d.moved && !straight()) showDraft(d.points, null);
        if (s.tool === 'river') showRiverSnap(x, y);
        if (s.tool === 'border') {
          const end = borderSnap(px, y, d.free);
          const wet = end ? null : onRiver(px, y, d.free);
          if (wet) showRiverMark(wet);
          else showBorderSnap(end);
        }
      },
      end: () => finishFreehand(d),
    };
  }

  /** The free pointer: the draft runs on to it, and where a line's end would snap is marked. */
  function hover(x: number, y: number) {
    // (a stretch of a border picked to be drawn again: the Border tool draws it from its first point)
    if (s.tool === 'border' && !draft) beginRedraw();
    const endB = s.tool === 'border' ? redrawEnd(x, y) : null;
    if (endB) {
      liveTo(endB);
      showCloseMark(endB, t('Click to end the stretch here'));
      return;
    }
    // (a road laid straight: its next corner where the guides lead it, they shown, with the length of the piece)
    if (straight()) {
      const px = draft ? nearX(editor.model!.geo, draft.points[0][0], x) : x;
      const r = roadPoint(px, y, !snaps(useEditor.getState().snap.roads, s.alt), draft?.points.at(-1) ?? null, draft?.points.at(-2) ?? null);
      showDraft(draft?.points ?? [], r.at, r.guided);
      showSnap(r.on || r.guided?.guides.length ? r.at : null);
      return;
    }
    // (what was shown at the pointer of a road laid straight goes, laid so no more)
    leave();
    // (a road's next point would stand on a road near the pointer, a border's on a border or past
    // the shore near it: the draft runs on to there)
    // (a border's first point near the pointer: a click there closes the ring, so marked)
    const first = s.tool === 'border' ? ringClose(x, y) : null;
    if (first) {
      liveTo(first);
      showCloseMark(first);
      return;
    }
    const snap = s.tool === 'road' ? roadSnap(x, y) : s.tool === 'border' ? borderSnap(x, y) : null;
    // (along a river, a border's point on the river near the pointer, if it stands on no border nor past the shore)
    const wet = s.tool === 'border' && !snap ? onRiver(x, y) : null;
    if (wet) {
      if (draft?.tool === 'border') liveTo([nearX(editor.model!.geo, draft.points[0][0], wet[0]), wet[1]]);
      showRiverMark(wet);
      return;
    }
    if (draft?.tool === 'border' && s.tool === 'border') liveTo([nearX(editor.model!.geo, draft.points[0][0], snap ? snap.at[0] : x), snap ? snap.at[1] : y]);
    else if (draft) showDraft(draft.points, [nearX(editor.model!.geo, draft.points[0][0], snap ? snap.at[0] : x), snap ? snap.at[1] : y]);
    if (s.tool === 'road') showSnap(snap ? snap.at : null);
    if (s.tool === 'border') showBorderSnap(snap as BorderEnd | null);
    if (crestLines()) showCrestSnap(x, y);
    if (s.tool === 'river' && useEditor.getState().riverMode !== 'source') showRiverSnap(x, y);
  }

  /** A double click ends the draft, if there is one. */
  function dblclick(): boolean {
    if (!draft) return false;
    // the second click of the double-click already added a point; drop it (not the point that closed a ring)
    if (draft.points.length > 2 && !ringClosed()) popPoint(false);
    finishDraft();
    return true;
  }

  /** Whether the Mountain range tool is drawing crest lines. */
  function crestLines() {
    return s.tool === 'ridge' && useEditor.getState().rangeMode === 'lines';
  }

  /** The mark of where a line's point would snap (none: nowhere), drawn anew only when it moves. */
  function showSnap(next: Vec2 | null) {
    const prev = s.overlay().state.snap;
    if (prev === next || (prev && next && prev[0] === next[0] && prev[1] === next[1])) return;
    s.overlay().set({ snap: next });
    editor.requestRender();
  }

  /**
   * Border tool: where a point put here would stand, on another border or past the shore near it
   * (see editor/borderEnds.ts); none: nothing is near, or the point is put freely (the switch off,
   * or Alt held).
   */
  function borderSnap(x: number, y: number, free = !snaps(useEditor.getState().snap.borders, s.alt)): BorderEnd | null {
    return free ? null : snapBorderPoint(x, y, BORDER_SNAP_PX / editor.zoom);
  }

  /** The mark of where a border's end would be put, and what it closes on there (none: nowhere). */
  function showBorderSnap(end: BorderEnd | null) {
    const prev = s.overlay().state;
    const at = end ? end.at : null;
    if (prev.snapMark?.kind === end?.kind && (prev.snap === at || (prev.snap && at && prev.snap[0] === at[0] && prev.snap[1] === at[1]))) return;
    // (the shore, a border being drawn: said that the realm ends there, so the border may end there)
    const mark = end ? snapMarkOf(end) : null;
    if (mark && end?.kind === 'shore' && draft?.tool === 'border' && draft.points.length) mark.label = t('Past the shore: realms stop at the sea, Enter ends the border');
    s.overlay().set({ snap: at, snapMark: mark });
    editor.requestRender();
  }

  /**
   * Border tool, along a river: the point of the river near (x, y) a point put there stands on,
   * when it stands on no border nor past the shore (none: no river near, another mode, or the point
   * put freely: the switch off, or Alt held).
   */
  function onRiver(x: number, y: number, free = !snaps(useEditor.getState().snap.borders, s.alt)): Vec2 | null {
    return !free && legMode() === 'river' ? riverPoint(x, y) : null;
  }

  /** The mark of where a border's point would stand on a river. */
  function showRiverMark(at: Vec2) {
    const prev = s.overlay().state;
    if (prev.snapMark?.kind === 'river' && prev.snap && prev.snap[0] === at[0] && prev.snap[1] === at[1]) return;
    s.overlay().set({ snap: at, snapMark: { kind: 'river', label: t('On the river') } });
    editor.requestRender();
  }

  /**
   * The first point of the border being drawn, if the pointer at (x, y) is near enough to it to
   * close the ring there (three points put at least, so the ring has a side).
   */
  function ringClose(x: number, y: number): Vec2 | null {
    if (draft?.tool !== 'border' || draft.points.length < 3 || draft.redraw) return null;
    const f = draft.points[0];
    return Math.hypot(nearX(editor.model!.geo, f[0], x) - f[0], y - f[1]) * editor.zoom <= BORDER_SNAP_PX ? f : null;
  }

  /** Whether the border being drawn is closed already, its last point on its first (kept once its pieces are worked out). */
  const ringClosed = () => draft?.tool === 'border' && closedRing(draft);

  /** The mark that a click closes the ring, on the border's first point. */
  function showCloseMark(at: Vec2, label = t('Click to close the ring')) {
    const prev = s.overlay().state;
    if (prev.snapMark?.kind === 'close' && prev.snap === at) return;
    s.overlay().set({ snap: at, snapMark: { kind: 'close', label } });
    editor.requestRender();
  }

  /** River tool: where the river's end would snap (a shore, or another river). */
  function showRiverSnap(x: number, y: number) {
    const at = riverSnapAt(editor.model!, useDoc.getState().doc.paths, [x, y], riverSnapRadius(editor.zoom));
    showSnap(at && at.d > 0 ? at.at : null);
  }

  /**
   * Road tool: where a point put here would stand on another road, a dozen pixels of the screen
   * off at the most, so that roads meet without the map being brought close (none: no road is
   * near, the roads are hidden, or the point is put freely: the switch off, or Alt held).
   */
  function roadSnap(x: number, y: number, free = !snaps(useEditor.getState().snap.roads, s.alt)): RoadSnap | null {
    const doc = useDoc.getState().doc;
    if (free || !doc.systemLayers[pathLayerOf('road')].visible) return null;
    const geo = editor.model!.geo;
    return roadSnapAt(Object.values(doc.paths), [x, y], ROAD_SNAP_PX / editor.zoom, editor.zoom, undefined, (ref, at) => ref + geo.deltaX(ref, at));
  }

  /** Whether what this tool draws is kept as traced, straight from point to point: a territory, or a border not led along a crest or a river. */
  function traced(tool: ToolId) {
    return tool === 'territory' || (tool === 'border' && useEditor.getState().pathDefaults.border.follow === 'free');
  }

  /** Whether a road is being laid straight: from click to click, a corner at each, led by guides (see EditorState.pathDefaults.road). */
  function straight() {
    return s.tool === 'road' && useEditor.getState().pathDefaults.road.straight;
  }

  /**
   * Where a road's next point stands, put at a point: on a road near it (see roadSnap), and, laid
   * straight, where the guides about it lead it from its last corner (`from`) and the one before
   * (`prev`; see model/roadGuides.ts). `on`: the road it stands on; `guided`: the guides followed.
   * Put freely (the switch off, or Alt held), it stands where it is put.
   */
  function roadPoint(x: number, y: number, free: boolean, from: Vec2 | null, prev: Vec2 | null): { at: Vec2; on: string | null; guided: Guided | null } {
    const snap = roadSnap(x, y, free);
    if (!straight() || free) return { at: snap ? snap.at : [x, y], on: snap?.id ?? null, guided: null };
    const geo = editor.model!.geo;
    const doc = useDoc.getState().doc;
    const sc = scaleAt(y);
    const pxM = sc.my / editor.zoom;
    const blockM = useEditor.getState().pathDefaults.road.blockM;
    const reachM = Math.max(3.5 * blockM, GUIDE_REACH_PX * pxM);
    const reach = reachM / Math.min(sc.mx, sc.my);
    const roads: GuideRoad[] = [];
    if (doc.systemLayers[pathLayerOf('road')].visible)
      for (const q of Object.values(doc.paths)) {
        if (q.kind !== 'road' || q.hidden || q.points.length < 2) continue;
        const qx = nearX(geo, q.points[0][0], x);
        if (!curveNear(q.points, qx, y, reach)) continue;
        const back = x - qx;
        roads.push({ id: q.id, pts: pathLine(q, editor.zoom).map(([a, b]) => [a + back, b] as Vec2) });
      }
    const near = (p: Vec2 | null): Vec2 | null => (p ? [nearX(geo, x, p[0]), p[1]] : null);
    const guided = guideRoadPoint({ pointer: [x, y], from: near(from), prev: near(prev), roads, blockM, mx: sc.mx, my: sc.my, nearM: GUIDE_PX * pxM, reachM, onRoad: snap ? snap.at : null });
    return { at: guided.at, on: snap?.id ?? guided.road ?? null, guided };
  }

  /** What is written by the pointer while a road is laid straight: the length of the piece, the guides it follows, how many blocks off the road it stands. */
  function guideLabel(g: Guided | null): string | undefined {
    if (!g || g.lengthM === null) return undefined;
    // (in words: the map's font has no signs for them)
    const marks = [...new Set(g.guides.map((x) => (x.kind === 'square' ? t('square') : x.kind === 'straight' ? t('straight on') : t('parallel'))))].join(', ');
    return [formatLength(g.lengthM / 1000, useEditor.getState().units), marks, g.blocks === 1 ? t('a block from the road') : g.blocks ? t('{n} blocks from the road', { n: g.blocks }) : ''].filter(Boolean).join(' · ');
  }

  function showCrestSnap(x: number, y: number) {
    const at = snapToCrest([x, y], CREST_SNAP_PX / editor.zoom);
    s.overlay().set({ snap: at ? at.at : null });
    editor.requestRender();
  }

  /** Show the crest lines of mountain ranges while drawing them. */
  function syncCrests() {
    if (!editor.layers) return;
    const st = useEditor.getState();
    const crests = crestLines()
      ? Object.values(useDoc.getState().doc.ranges).map((r) => ({ lines: r.lines.map((l) => crestCurve(l.points)), active: r.id === st.activeRange }))
      : null;
    s.overlay().set({ crests, snap: crests ? s.overlay().state.snap : null });
    editor.requestRender();
  }

  function showDraft(points: Vec2[], cursor: Vec2 | null, guided: Guided | null = null) {
    const t = draft?.tool ?? s.tool;
    const st = useEditor.getState();
    const color =
      t === 'river'
        ? hexToNumber(st.pathDefaults.river.color)
        : t === 'road' || t === 'border'
          ? hexToNumber(st.pathDefaults[t].color)
          : t === 'ridge'
            ? 0x3b2a1e
            : hexToNumber(st.territoryDefaults.color);
    // (a territory and a border drawn freely are kept as traced, straight from point to point)
    const corners = (t === 'road' && st.pathDefaults.road.straight) || traced(t);
    s.overlay().set({ draft: { points, closed: t === 'territory', color, cursor, ...(corners ? { corners, guides: guided?.guides ?? [], label: points.length ? guideLabel(guided) : undefined } : {}) } });
    editor.requestRender();
  }

  function finishFreehand(d: FreehandDrag) {
    const tool = s.tool;
    // (a road laid straight, dragged: a straight road from the press to the release; with one being laid, a corner where it is let go)
    if (straight() && d.moved && d.points.length >= 2) {
      const end = d.points[d.points.length - 1];
      if (draft) d.points = [end];
      else {
        const from = roadPoint(d.points[0][0], d.points[0][1], d.free, null, null);
        const to = roadPoint(end[0], end[1], d.free, from.at, null);
        s.overlay().set({ draft: null, snap: null });
        editor.requestRender();
        commitDrawing(tool, [from.at, to.at], [from.on, to.on]);
        return;
      }
    } else if (d.moved && d.points.length >= 2) {
      // freehand stroke → simplified, editable line: a spline through a few points, or for a
      // territory or a border drawn freely the stroke as traced, but for points on a straight line
      // (a border led along a crest or a river is drawn roughly: the line between its points is found on the land)
      const loose = tool === 'border' && useEditor.getState().pathDefaults.border.follow !== 'free';
      const pts = traced(tool) ? keepTraced(d.points, tool === 'territory') : simplifyPath(d.points, (loose ? 14 : 2.2) / editor.zoom);
      // (a stretch drawn again in one stroke: its points put after those put already, the stroke let go by the last point of the stretch ending it)
      if (tool === 'border' && draft?.tool === 'border' && draft.redraw) {
        const rd = draft.redraw;
        const geo = editor.model!.geo;
        const last = pts[pts.length - 1];
        const ends = Math.hypot(nearX(geo, rd.b[0], last[0]) - rd.b[0], last[1] - rd.b[1]) * editor.zoom <= BORDER_SNAP_PX;
        const put = ends ? pts.slice(0, -1) : pts;
        for (const p of put) addPoint([nearX(geo, rd.a[0], p[0]), p[1]], null, null);
        if (ends) {
          addPoint(rd.b, null, null);
          finishDraft();
        } else showBorderDraft();
        return;
      }
      // (a road drawn in one stroke: each of its ends stands on the road it was begun or ended near)
      const on: (string | null)[] = pts.map(() => null);
      // (a border drawn in one stroke: each of its ends on the border or past the shore it was begun or ended near)
      const ends: (BorderEnd | null)[] = [null, null];
      if (tool === 'border' && !d.free)
        for (const [k, i] of [0, pts.length - 1].entries()) {
          const end = borderSnap(pts[i][0], pts[i][1], false);
          if (end) pts[i] = end.at;
          ends[k] = end;
        }
      if (tool === 'road' && !d.free)
        for (const i of [0, pts.length - 1]) {
          const snap = roadSnap(pts[i][0], pts[i][1], false);
          if (!snap) continue;
          pts[i] = snap.at;
          on[i] = snap.id;
        }
      // (a border led along a crest or a river, drawn in one stroke: its pieces between the stroke's
      // points worked out, and kept when Enter is pressed, as they are shown)
      // (along the shore, a stroke is a piece from where it is begun, if no border is being drawn, to where it is let go)
      if (loose && (legMode() === 'coast' || legMode() === 'river')) {
        // (along a river, each end on the river near it, if it stands on no border nor past the shore)
        if (legMode() === 'river' && !d.free)
          for (const [k, i] of [0, pts.length - 1].entries()) {
            const wet = ends[k] ? null : onRiver(pts[i][0], pts[i][1], false);
            if (wet) pts[i] = wet;
          }
        if (draft?.tool !== 'border' || !draft.points.length) {
          cancelDraft();
          draft = { tool, points: [], on: [], ends: [], legs: [] };
          addPoint(pts[0], null, ends[0]);
        }
        addPoint([nearX(editor.model!.geo, draft.points[0][0], pts[pts.length - 1][0]), pts[pts.length - 1][1]], null, ends[1]);
        showBorderDraft();
        return;
      }
      if (loose) {
        cancelDraft();
        draft = { tool, points: [], on: [], ends: [], legs: [] };
        pts.forEach((p, i) => addPoint(p, null, i === 0 ? ends[0] : i === pts.length - 1 ? ends[1] : null));
        showBorderDraft();
        return;
      }
      draft = null;
      commitDrawing(tool, pts, on, ends);
      s.overlay().set({ draft: null });
      editor.requestRender();
      return;
    }
    // click mode: add a vertex to the draft
    if (tool === 'border' && !draft) beginRedraw();
    if (!draft || draft.tool !== tool) draft = { tool, points: [], on: [], ends: [], legs: [] };
    // (a road's point stands on a road near it, and laid straight where the guides lead it)
    const put = tool === 'road' ? roadPoint(draft.points.length ? nearX(editor.model!.geo, draft.points[0][0], d.points[0][0]) : d.points[0][0], d.points[0][1], d.free, draft.points.at(-1) ?? null, draft.points.at(-2) ?? null) : null;
    const snap = put?.on ? put : null;
    // (a border's point on a border or past the shore near it, as marked by the pointer)
    const end = tool === 'border' ? borderSnap(d.points[0][0], d.points[0][1], d.free) : null;
    // (along a river, else on the river near it)
    const wet = tool === 'border' && !end ? onRiver(d.points[0][0], d.points[0][1], d.free) : null;
    const p = put ? put.at : end ? end.at : wet ?? d.points[0];
    const pts = draft.points;
    if (tool === 'territory' && pts.length >= 3) {
      const [fx, fy] = pts[0];
      if (Math.hypot(nearX(editor.model!.geo, fx, p[0]) - fx, p[1] - fy) * editor.zoom < 10) {
        finishDraft();
        return;
      }
    }
    // (a border's first point clicked: the ring is closed on it and kept, as Enter would)
    // (the last point of a stretch drawn again clicked: the stretch ends there and is kept, as Enter would)
    const endB = tool === 'border' ? redrawEnd(d.points[0][0], d.points[0][1]) : null;
    if (endB) {
      addPoint(endB, null, null);
      finishDraft();
      return;
    }
    const first = tool === 'border' ? ringClose(d.points[0][0], d.points[0][1]) : null;
    if (first) {
      // (closed already, a piece of it still worked out: not closed twice)
      if (!ringClosed()) addPoint(first, null, null);
      finishDraft();
      return;
    }
    const at: Vec2 = pts.length ? [nearX(editor.model!.geo, pts[0][0], p[0]), p[1]] : p;
    if (tool === 'border') {
      addPoint(at, null, end);
      showBorderDraft();
      return;
    }
    pts.push(at);
    draft.on.push(snap ? snap.on : null);
    draft.ends.push(end);
    showDraft(pts, null);
  }

  function finishDraft() {
    const dr = draft;
    // (a stretch drawn again: ended on its last point, by the piece in the mode chosen if it was not clicked; kept as shown)
    if (dr?.tool === 'border' && dr.redraw) {
      const b = dr.redraw.b;
      const last = dr.points[dr.points.length - 1];
      if (dr.points.length < 2 || last[0] !== b[0] || last[1] !== b[1]) addPoint(b, null, null);
      const end = dr.points[dr.points.length - 1];
      if (end[0] !== b[0] || end[1] !== b[1]) return;
      if (pending(dr)) {
        waiting = true;
        showBorderDraft();
        return;
      }
      commitRedraw(dr, dr.redraw);
      return;
    }
    // (a border is kept as it is shown: not while a piece of it is being worked out)
    // (closed round: kept only once its realm is worked out and shown)
    const ring = dr?.tool === 'border' && closedRing(dr) && !pending(dr) ? dr : null;
    const lasso = ring && realm && realm.key === keyOf(ring) && realm.paths === useDoc.getState().doc.paths ? realm : null;
    if (dr?.tool === 'border' && (pending(dr) || (ring && (!lasso || lasso.busy)))) {
      waiting = true;
      showBorderDraft();
      return;
    }
    if (realmTimer) clearTimeout(realmTimer);
    realmTimer = null;
    realm = null;
    draft = null;
    live = null;
    waiting = false;
    s.overlay().set({ draft: null });
    editor.requestRender();
    if (!dr) return;
    const ends: (BorderEnd | null)[] = [dr.ends[0] ?? null, dr.ends[dr.ends.length - 1] ?? null];
    if (dr.tool === 'border') {
      // (cut where it went along the shore: a border for each part)
      const kept = keptBorders(dr);
      // (closed round land that is no realm yet: its realm filled with the borders)
      if (kept?.length && lasso?.pieces.length && !lasso.leaks) commitRealm(kept, lasso.pieces, lasso.color, lasso.cut);
      else if (kept?.length) {
        commitBorders(kept);
        if (lasso?.leaks) useEditor.getState().notify(t('The outline does not close, so no realm is filled: the borders are kept. Close it on a border or the shore, then fill it with the Territory tool.'));
        else if (lasso?.taken.length) useEditor.getState().notify(t('This land is a realm already: {name}. The borders are kept; no realm is filled.', { name: lasso.taken.map((x) => x.name).join(', ') }));
      }
      else if (kept && dr.legs.some((l) => l.mode === 'coast')) useEditor.getState().notify(t('Only the shore was drawn: no border is kept there, realms end at the sea.'));
      return;
    }
    commitDrawing(dr.tool, dr.points, dr.on, ends);
  }

  // ---------------------------------------------------------------- a border, piece by piece

  /** The mode the next piece of a border is led by (the Border tool's choice, set by the keys 1 to 4 or Tab). */
  const legMode = (): BorderFollow => useEditor.getState().pathDefaults.border.follow;

  /** How far, in map cells, a border led along a river may stand off the river's line, its points thinned. */
  const RIVER_WAY_TOLERANCE = 0.2;

  /** The rivers a border may be led along, as one net, made anew only when the map's lines change. */
  let rivers: { paths: object; net: RiverNetLines } | null = null;
  function riverNetNow(): RiverNetLines {
    const paths = useDoc.getState().doc.paths;
    if (rivers?.paths !== paths) {
      const lines = Object.values(paths).filter((p) => p.kind === 'river' && !p.hidden && p.points.length >= 2).map((p) => riverCurve(p.points));
      rivers = { paths, net: riverNetOf(lines) };
    }
    return rivers.net;
  }

  /** The point of a river a border's point near (x, y) is put on, along a river (none: no river near). */
  function riverPoint(x: number, y: number): Vec2 | null {
    const model = editor.model!;
    const on = nearestRiver(riverNetNow(), [x, y], riverSnapRadius(editor.zoom), model.height.wrap ? model.W : undefined);
    return on ? [on.at[0] + on.shift, on.at[1]] : null;
  }

  /** The ways along the rivers from the last point put, worked out once and kept while the pointer moves (till the rivers change). */
  let along: { a: Vec2; net: RiverNetLines; reach: number; from: RiverFrom | null; shift: number } | null = null;
  function riverWay(a: Vec2, b: Vec2): Vec2[] | null {
    const model = editor.model!;
    const net = riverNetNow();
    const span = model.height.wrap ? model.W : undefined;
    const reach = riverSnapRadius(editor.zoom);
    if (!along || along.a[0] !== a[0] || along.a[1] !== a[1] || along.net !== net || along.reach !== reach) {
      const on = nearestRiver(net, a, reach, span);
      along = { a, net, reach, from: on ? riverFrom(net, on) : null, shift: on?.shift ?? 0 };
    }
    const to = along.from ? nearestRiver(net, b, reach, span) : null;
    const way = to && along.from!.wayTo(to);
    if (!way) return null;
    // (the way as the rivers' lines have it, moved by whole rounds of the map to lie by the first point)
    const pts = way.map(([x, y]) => [x + along!.shift, y] as Vec2);
    if (span) for (let i = 1; i < pts.length; i++) pts[i] = [nearX(model.geo, pts[i - 1][0], pts[i][0]), pts[i][1]];
    const out: Vec2[] = [a];
    for (const p of [...pts, b]) {
      const q = out[out.length - 1];
      if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6) out.push(p);
    }
    // (the rivers' lines are dense, a point every few tenths of a cell: kept as far as a fifth of a cell off them)
    return simplifyPath(out, RIVER_WAY_TOLERANCE);
  }

  /** The piece from `a` to `b` in mode `mode`, as far as it is known now (a crest's final way, if it is worked out; its coarse way if not). */
  function legOf(a: Vec2, b: Vec2, mode: BorderFollow, _preview: boolean): Leg {
    const model = editor.model!;
    if (mode === 'ridge') {
      const known = finalCrest(model, a, b);
      return { mode, to: b, points: known ?? previewCrest(model, a, b), final: !!known };
    }
    // (along a river: the way along the rivers from the river by one point to the river by the other; none, straight)
    if (mode === 'river') {
      const way = riverWay(a, b);
      return { mode, to: b, points: way ?? [a, b], final: true, ways: way ? [way] : [] };
    }
    // (along the shore: the shorter way round shown, or the other if it was asked; none, straight)
    if (mode === 'coast') {
      const ways = shoreFrom(a)?.ways(b) ?? [];
      const way = coastOther && ways.length > 1 ? 1 : 0;
      return { mode, to: b, points: ways[way] ?? [a, b], final: true, ways, way };
    }
    // (automatic: the shore, a river or a crest between the points, the first that holds, else straight; Alt held, straight)
    if (mode === 'auto') return autoLeg(a, b);
    return { mode, to: b, points: [a, b], final: mode === 'free' };
  }

  /** The piece from `a` to `b` in the automatic mode: led along the feature found between them, in its style. */
  function autoLeg(a: Vec2, b: Vec2): Leg {
    const model = editor.model!;
    if (s.alt) return { mode: 'free', to: b, points: [a, b], final: true, auto: true };
    // (along the shore only from past the shore to past the shore, as in mode 4: a point on the land by it takes no shore)
    const wet = shoreAt(model);
    let ways: Vec2[][] = [];
    let crestFinal = true;
    const pick = autoWay(a, b, {
      coast: () => {
        if (wet(a[0], a[1]) || wet(b[0], b[1])) return null;
        ways = shoreFrom(a)?.ways(b) ?? [];
        return ways[0] ?? null;
      },
      river: () => riverWay(a, b),
      ridge: () => {
        const known = finalCrest(model, a, b);
        crestFinal = !!known;
        return known ?? previewCrest(model, a, b);
      },
      heightAt: (x, y) => model.landHeightAt(model.geo.wrapX(x), y),
    });
    if (pick.feature === 'coast') return { mode: 'coast', to: b, points: pick.points, final: true, ways, way: 0, auto: true };
    if (pick.feature === 'ridge') return { mode: 'ridge', to: b, points: pick.points, final: crestFinal, auto: true };
    return { mode: pick.feature, to: b, points: pick.points, final: true, auto: true };
  }

  /** The shore walked from the last point put, kept while the pointer moves (till the land changes). */
  let shore: { a: Vec2; rev: string; from: CoastFrom | null } | null = null;
  function shoreFrom(a: Vec2): CoastFrom | null {
    const model = editor.model!;
    const rev = `${model.revision.height},${model.revision.lake},${model.seaLevel}`;
    if (!shore || shore.a[0] !== a[0] || shore.a[1] !== a[1] || shore.rev !== rev) shore = { a, rev, from: coastFrom(fillLand(model), a, { shoreAt: shoreAt(model) }) };
    return shore.from;
  }

  /** Whether the final way between two points is still wanted by the border being drawn. */
  function wanted(key: string): boolean {
    if (draft?.tool !== 'border') return false;
    const last = draft.points.at(-1);
    if (live && last && !live.final && crestKey(last, live.to) === key) return true;
    return draft.legs.some((l, i) => !l.final && crestKey(draft!.points[i], l.to) === key);
  }

  /** The final way along the crest from `a` to the end of `leg`, worked out; shown on every piece it is the way of once it is. */
  function refine(a: Vec2, leg: Leg) {
    if (leg.final || leg.mode !== 'ridge') return;
    const key = crestKey(a, leg.to);
    const b = leg.to;
    void askFinalCrest(editor.model!, a, b, () => wanted(key)).then((way) => {
      if (way && draft?.tool === 'border' && settle(draft, live, a, b, way)) showBorderDraft();
    });
  }

  /** The piece from the border's last point to the pointer at `to`; its final way worked out when the pointer stays still. */
  function liveTo(to: Vec2) {
    if (!draft?.points.length) return;
    const a = draft.points[draft.points.length - 1];
    const mode = pieceMode(legMode() === 'coast' ? borderSnap(to[0], to[1]) : null);
    if (!live || live.to[0] !== to[0] || live.to[1] !== to[1] || askedMode(live) !== mode) live = legOf(a, to, mode, true);
    if (idle) clearTimeout(idle);
    const leg = live;
    idle = leg.final ? null : setTimeout(() => refine(a, leg), IDLE_MS);
    showBorderDraft();
  }

  /** A point put on the border being drawn: the piece to it led as the mode says (the piece shown to the pointer, if it ends there). */
  /**
   * The mode the piece from the border's last point to a point standing on `end` is led in: the
   * mode chosen, but straight along the shore if either of its points is not past the shore (a
   * piece along the shore runs from past it to past it).
   */
  function pieceMode(end: BorderEnd | null): BorderFollow {
    const mode = legMode();
    if (mode !== 'coast' || !draft?.points.length) return mode;
    return draft.ends.at(-1)?.kind === 'shore' && end?.kind === 'shore' ? mode : 'free';
  }

  function addPoint(at: Vec2, _on: string | null, end: BorderEnd | null) {
    if (!draft) return;
    const a = draft.points.at(-1);
    const before = draft.ends.at(-1);
    // (along the shore, a point or the last one not past the shore: the piece put straight, as in mode 1, and the app says which)
    const mode = pieceMode(end);
    if (a && mode !== legMode())
      useEditor.getState().notify(
        before?.kind !== 'shore'
          ? t('The last point is not past the shore, so this piece runs straight. A piece along the shore runs from past the shore to past the shore.')
          : t('This point is not past the shore, so the piece to it runs straight. A piece along the shore runs from past the shore to past the shore.'),
      );
    draft.on.push(null);
    const leg = putPoint(draft, at, end, mode, live, (p, q, m) => legOf(p, q, m, false));
    // (two points in a row put past the shore, as drawn: the shore traced by hand, which the fill needs not; said once)
    if (leg?.mode === 'free' && before?.kind === 'shore' && end?.kind === 'shore' && !shoreTold) {
      shoreTold = true;
      useEditor.getState().notify(t('No need to draw along the shore: realms are filled up to the sea. A border only has to cross the land, from shore to shore.'));
    }
    if (leg && a) refine(a, leg);
    live = null;
    coastOther = false;
    waiting = false;
  }

  /**
   * The last point of the draft taken away, with the piece to it (Backspace, whatever mode is
   * chosen now); none left, the draft goes. `show`: draw the draft as it is now.
   */
  function popPoint(show = true) {
    if (!draft) return;
    draft.on.pop();
    if (draft.tool === 'border') takeBack(draft);
    else {
      draft.points.pop();
      draft.ends.pop();
    }
    live = null;
    waiting = false;
    if (!draft.points.length) cancelDraft();
    else if (show && draft.tool === 'border') showBorderDraft();
    else if (show) showDraft(draft.points, null);
  }

  /**
   * 4 pressed again along the shore: the piece to the pointer shown the other way round the land
   * (else the last piece put along the shore). Said so if there is no other way.
   */
  function flipCoast() {
    if (draft?.tool !== 'border') return;
    const last = draft.legs.at(-1);
    const leg = live?.mode === 'coast' ? live : last?.mode === 'coast' ? last : null;
    if (leg && otherWay(leg)) {
      if (leg === live) coastOther = !coastOther;
      showBorderDraft();
    } else useEditor.getState().notify(t('There is no other way along the shore between these points.'));
  }

  /** The mode of the next piece chosen (keys 1, 2, 3 or Tab, or the tool's options): the piece to the pointer shown in it. */
  function modeChanged() {
    if (draft?.tool !== 'border' || !live) return;
    liveTo(live.to);
  }

  /** What is written by the pointer for a piece along the shore: no border there, and the ways round. */
  function coastLabel(): string {
    const name = t('Along the shore (4): no border there');
    const ways = live?.mode === 'coast' ? live.ways : undefined;
    if (!ways) return name;
    if (!ways.length) return `${name} · ${t('no shore joins these points')}`;
    return ways.length > 1 ? `${name} · ${t('4 again: the other way round')}` : name;
  }

  /** What is written by the pointer in the automatic mode: the feature the piece to it follows, and the key that leads it so by hand. */
  function autoLabel(): string {
    const found = live?.auto ? live.mode : null;
    if (found === 'coast') return t('Auto (5): along the shore, no border there · 1 straight');
    if (found === 'river') return t('Auto (5): along a river · 1 straight');
    if (found === 'ridge') return t('Auto (5): along the crest · 1 straight');
    return t('Auto (5): straight, no shore, river or crest here');
  }

  /** What is written by the pointer for a piece along a river: whether the rivers join its points. */
  function riverLabel(): string {
    const name = t('Along a river (3)');
    return live?.mode === 'river' && live.ways && !live.ways.length ? `${name} · ${t('no river joins these points')}` : name;
  }

  /** What is written by the pointer while a border is drawn: the mode of the piece to it, and whether a way is being worked out. */
  function legLabel(): string {
    const mode = legMode();
    const name = mode === 'auto' ? autoLabel() : mode === 'ridge' ? t('Along the crest (2)') : mode === 'river' ? riverLabel() : mode === 'coast' ? (live?.mode === 'free' ? t('Along the shore (4): not past the shore at both ends, so straight') : coastLabel()) : t('As drawn (1)');
    const busy = !!draft?.legs.some((l) => !l.final) || (live?.mode === 'ridge' && !live.final);
    if (waiting && busy) return t('Working out the crest: press Enter again once it is drawn');
    if (shown) {
      if (shown.busy) return waiting ? t('Working out the realm: press Enter again once it is shown') : t('Working out the realm…');
      if (shown.leaks) return t('The outline does not close: Enter keeps the borders only');
      if (!shown.pieces.length && shown.taken.length) return t('This land is a realm already: {name}.', { name: shown.taken.map((x) => x.name).join(', ') });
      if (!shown.pieces.length) return t('No land inside: Enter keeps the borders only');
      const part = shown.taken.length ? ` · ${t('{names} keep their land', { names: shown.taken.map((x) => x.name).join(', ') })}` : '';
      return t('Enter keeps the borders and fills the realm') + part;
    }
    const again = draft?.redraw ? ` · ${t('drawing the stretch again: click the ringed point to end')}` : '';
    return (busy ? `${name} · ${t('working out the crest…')}` : name) + again;
  }

  /**
   * The border being drawn as it closes, if it does: closed already (its last point on its first), or
   * about to, the pointer on its first point and the piece to it known. Null if open.
   */
  function closedDraft(): BorderDraft<BorderEnd> | null {
    if (draft?.tool !== 'border' || draft.redraw) return null;
    if (closedRing(draft)) return draft;
    const f = draft.points[0];
    if (!live || !f || draft.points.length < 3 || live.to[0] !== f[0] || live.to[1] !== f[1] || !live.final) return null;
    return { points: [...draft.points, f], ends: [...draft.ends, null], legs: [...draft.legs, live] };
  }

  /** The line shown of a draft, from its first point by every piece (those along the shore too). */
  const outlineOf = (d: BorderDraft<BorderEnd>): Vec2[] => [d.points[0], ...d.legs.flatMap((l) => l.points.slice(1))];

  /** A line moved by whole rounds of the map so its first point lies within it (as the borders kept are). */
  function wrapped(pts: Vec2[]): Vec2[] {
    const shift = editor.model!.geo.wrapX(pts[0][0]) - pts[0][0];
    return shift ? pts.map(([x, y]) => [x + shift, y] as Vec2) : pts;
  }

  /** The realm the closed draft would fill, worked out a moment after it closes (the screen drawn first); none while it is open or a piece of it is worked out. */
  function askRealm(): Lasso | null {
    const ring = closedDraft();
    if (!ring || pending(ring)) return null;
    const outline = outlineOf(ring);
    const paths = useDoc.getState().doc.paths;
    const key = keyOf(ring);
    // (the last worked out kept: the pointer back on the first point, it is not worked out again)
    if (realm?.key === key && realm.paths === paths) return realm;
    const used = Object.values(useDoc.getState().doc.territories).map((x) => x.color);
    realm = { key, paths, busy: true, pieces: [], taken: [], leaks: false, cut: [], color: realm?.color ?? nextRealmColor(used) };
    if (realmTimer) clearTimeout(realmTimer);
    realmTimer = setTimeout(() => {
      realmTimer = null;
      const model = editor.model;
      if (!model || realm?.key !== key) return;
      const land = fillLand(model);
      const isLand = (x: number, y: number) => {
        const gy = Math.floor(y / land.step);
        const gx = Math.floor(model.geo.wrapX(x) / land.step);
        return gy >= 0 && gy < land.h && gx >= 0 && gx < land.w && land.land(gx, gy);
      };
      // (the land inside the outline asked at points over it, and the regions they fall in traced at once: each region a piece)
      const inner = innerPoints(outline, isLand);
      const lines = (keptBorders(ring) ?? []).map((k) => wrapped(k.points));
      // (the deepest inside first: the fill starts there, away from the lines)
      const at = inner.points.map((p) => ({ ...p, at: [model.geo.wrapX(p.at[0]), p.at[1]] as Vec2 })).sort((p, q) => q.depth - p.depth);
      const { regionOf, cut } = lassoRegions(lines, at.map((p) => p.at));
      realm = { ...realm, busy: false, cut, ...lassoPieces(at, inner.cell, regionOf) };
      showBorderDraft();
    }, 30);
    return realm;
  }

  /** The outline of a draft closed, as a key: the realm worked out for it is known by it. */
  const keyOf = (ring: BorderDraft<BorderEnd>) =>
    outlineOf(ring)
      .map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`)
      .join(';');

  /** The border being drawn, piece by piece as each is led, and the piece to the pointer. */
  function showBorderDraft() {
    if (draft?.tool !== 'border') return;
    const st = useEditor.getState();
    const legs: DraftLeg[] = [...draft.legs, ...(live ? [live] : [])];
    const cursor = live ? live.to : (draft.points.at(-1) ?? null);
    shown = askRealm();
    // (the realm the outline closes, tinted in its colour once worked out)
    const fill = shown && !shown.busy && !shown.leaks && shown.pieces.length ? { pieces: shown.pieces.map((p) => p.region.points), color: hexToNumber(shown.color) } : undefined;
    s.overlay().set({ draft: { points: draft.points, closed: false, color: hexToNumber(st.pathDefaults.border.color), cursor, corners: true, legs, label: legLabel(), fill } });
    editor.requestRender();
  }

  /** A drawn river and the valley it cuts, as one undo step. */
  function addRiverWithValley(p: PathFeature) {
    const model = editor.model!;
    const W = model.W;
    // the cells under the river's line, as wide as the river
    const cells = cellsAlong(model, sampleSpline(p.points, 6), p.width);
    const before = useDoc.getState().doc.paths;
    const after = { ...before, [p.id]: p };
    const setPaths = (paths: typeof before) => useDoc.setState((s) => ({ doc: { ...s.doc, paths }, revision: s.revision + 1 }));
    setPaths(after);
    const end = p.points[p.points.length - 1];
    // (laid on the land as it is: its bed and a modest valley, no canyon through a plateau)
    const carve = erodeRiver(model, { fresh: cells.values(), wet: (x, y) => cells.has(y * W + x), mouth: [end[0], end[1]], cutMost: DRAWN_CUT_M });
    history.push({
      label: t('Draw river'),
      cost: carve ? [...carve.before.values(), ...carve.after.values()].reduce((a, t) => a + (t?.byteLength ?? 0), 2048) : 2048,
      undo: () => {
        if (carve) model.applyTiles(carve, 'before');
        setPaths(before);
      },
      redo: () => {
        if (carve) model.applyTiles(carve, 'after');
        setPaths(after);
      },
    });
    track('first_edit');
  }

  /** The stretch picked to be drawn again, if it is whole and its border is still there with its two points where they were. */
  function stretchNow(): Redraw | null {
    const r = useEditor.getState().stretch;
    if (!r || r.to === null) return null;
    const p = useDoc.getState().doc.paths[r.id];
    if (!p || p.kind !== 'border' || p.locked || !p.points[r.from] || !p.points[r.to]) return null;
    return { id: r.id, from: r.from, to: r.to, a: p.points[r.from], b: p.points[r.to] };
  }

  /** The Border tool takes up the stretch picked: a draft from its first point. True: one was begun. */
  function beginRedraw(): boolean {
    const rd = stretchNow();
    if (!rd) return false;
    draft = { tool: 'border', points: [], on: [], ends: [], legs: [], redraw: rd };
    addPoint(rd.a, null, null);
    return true;
  }

  /** The last point of the stretch being drawn again, if the pointer at (x, y) is on it (a point put at least). */
  function redrawEnd(x: number, y: number): Vec2 | null {
    const rd = draft?.tool === 'border' ? draft.redraw : undefined;
    if (!rd || !draft || draft.points.length < 1) return null;
    return Math.hypot(nearX(editor.model!.geo, rd.b[0], x) - rd.b[0], y - rd.b[1]) * editor.zoom <= BORDER_SNAP_PX ? rd.b : null;
  }

  /**
   * The stretch drawn again kept: the border's points between its two put back by the line drawn, in
   * one step with the borders whose ends stood on it put back on its new line; the border selected.
   */
  function commitRedraw(dr: BorderDraft<BorderEnd>, rd: Redraw) {
    const line = outlineOf(dr);
    const p = useDoc.getState().doc.paths[rd.id];
    const st = useEditor.getState();
    // (the border changed meanwhile, its points not where they were: nothing kept)
    if (!p || p.points[rd.from] !== rd.a || p.points[rd.to] !== rd.b) {
      st.notify(t('The border changed meanwhile: pick the stretch again.'));
      cancelDraft();
      st.set({ stretch: null });
      return;
    }
    useDoc.getState().commit(t('Draw a stretch again'), (d) => {
      const q = d.paths[rd.id];
      if (!q) return {};
      const after = { ...d.paths, [rd.id]: { ...q, points: replaceStretch(q.points, rd.from, rd.to, line) } };
      return { paths: { ...after, ...settleOn(d.paths, after, rd.id, borderLine, roundSpan()) } };
    });
    cancelDraft();
    st.set({ stretch: null });
    st.select([{ kind: 'path', id: rd.id }]);
  }

  /** The stretch picked shown on the map; let go of if its border is no longer the one selected, or is gone. */
  function syncStretch() {
    // (asked as the map loads too, before the screen is laid out: nothing to show yet)
    if (!editor.layers) return;
    const st = useEditor.getState();
    const r = st.stretch;
    const p = r ? useDoc.getState().doc.paths[r.id] : null;
    const selected = r && st.selection.length === 1 && st.selection[0].kind === 'path' && st.selection[0].id === r.id;
    if (r && (!p || p.kind !== 'border' || !p.points[r.from] || (r.to !== null && !p.points[r.to]) || (!selected && !draft?.redraw))) {
      st.set({ stretch: null });
      return;
    }
    const next = r && p ? { line: r.to === null ? [] : p.points.slice(Math.min(r.from, r.to), Math.max(r.from, r.to) + 1), a: p.points[r.from], b: r.to === null ? null : p.points[r.to] } : null;
    if (!next && !s.overlay().state.stretch) return;
    s.overlay().set({ stretch: next });
    editor.requestRender();
  }

  function cancelDraft() {
    draft = null;
    live = null;
    coastOther = false;
    realm = null;
    shown = null;
    if (realmTimer) clearTimeout(realmTimer);
    realmTimer = null;
    waiting = false;
    if (idle) clearTimeout(idle);
    idle = null;
    s.overlay().set({ draft: null });
    editor.requestRender();
  }

  /** The borders drawn piece by piece, their points as they were shown: kept straight from point to point, all in one step of the history. */
  function commitBorders(kept: KeptBorder<BorderEnd>[]) {
    const st = useEditor.getState();
    const borders = kept.map((k) => borderOf(k.points, k.ends));
    s.overlay().set({ snap: null });
    if (borders.length === 1) addFeature('path', borders[0], t('Draw border'));
    else addFeatures('path', borders, t('Draw borders'));
    st.select(borders.map((b) => ({ kind: 'path' as const, id: b.id })));
  }

  /**
   * How a realm drawn round looks: a faint wash, and its own line, solid and plain, in its colour
   * all round it, along the shore too (as the realms laid out by hand were asked for: «preenchimento
   * quase transparente e borda bem visível»).
   */
  const LASSO_LOOK = { fillOpacity: 0.06, borderStyle: 'solid', borderWidth: 3 } as const;

  /**
   * The borders drawn round a realm and the realm they close, filled between them and the shore in
   * its colour, all in one step of the history. The realms filled already that the borders cross
   * are traced again with them (see editor/regions.ts watchBorders): said so.
   */
  function commitRealm(kept: KeptBorder<BorderEnd>[], pieces: LassoPiece<TracedRegion>[], color: string, cut: Territory[]) {
    const st = useEditor.getState();
    // (the borders round it in its colour, darker, so its line and theirs read as one)
    const borders = kept.map((k) => ({ ...borderOf(k.points, k.ends), color: darken(color) }));
    // (the largest piece the realm, the others pieces of it: named on the map only where far from the rest)
    const terrs = pieces.map((p, i) => {
      const terr: Territory = { ...territoryOf(p.region.points, p.seed, color), ...LASSO_LOOK, borderColor: color };
      delete terr.fillOnly;
      if (i > 0) {
        terr.showLabel = false;
        terr.labelSize = autoNameSize(p.region.points, terr.labelSize);
      }
      return terr;
    });
    const main = terrs[0];
    s.overlay().set({ snap: null });
    useDoc.getState().commit(t('Draw realm'), (doc) => {
      const added = { ...doc.territories, ...Object.fromEntries(terrs.map((x) => [x.id, x])) };
      return {
        paths: { ...doc.paths, ...Object.fromEntries(borders.map((b) => [b.id, b])) },
        territories: terrs.length > 1 ? joinRealm(added, terrs.slice(1).map((x) => x.id), main.id, () => uid('realm-')) : added,
      };
    });
    st.select([{ kind: 'territory', id: main.id }]);
    if (cut.length) st.notify(t('The new borders cross {names}: their outline now follows them.', { names: cut.map((x) => x.name).join(', ') }));
  }

  /** A border with these points (the first moved into the map's width), put on these ends, as the tool draws it. */
  function borderOf(points: Vec2[], ends: (BorderEnd | null)[]): PathFeature {
    const def = useEditor.getState().pathDefaults.border;
    const model = editor.model!;
    const shift = model.geo.wrapX(points[0][0]) - points[0][0];
    return {
      id: uid('path-'),
      kind: 'border',
      points: points.map(([x, y]) => [x + shift, y] as Vec2),
      width: def.share * mapSpan(model.W, model.H),
      color: def.color,
      style: def.style,
      taper: false,
      name: '',
      hidden: false,
      locked: false,
      corners: true,
      ...(ends[0] || ends[1] ? { ends: [endRef(ends[0] ?? null), endRef(ends[1] ?? null)] as PathFeature['ends'] } : {}),
    };
  }

  /** `on`: for each point of a road, the road it was put on (none: put freely); `ends`: what a border's first and last points were put on. */
  function commitDrawing(tool: ToolId, raw: Vec2[], on: (string | null)[] = [], ends: (BorderEnd | null)[] = []) {
    const st = useEditor.getState();
    const geo = editor.model!.geo;
    if (!raw.length) return;
    // normalise so the first point lies in [0, W)
    const shift = geo.wrapX(raw[0][0]) - raw[0][0];
    const pts = raw.map(([x, y]) => [x + shift, y] as Vec2);
    const zoom = editor.zoom;
    if (tool === 'ridge' && pts.length >= 2) {
      addCrestLine(pts, CREST_SNAP_PX / zoom);
      s.overlay().set({ snap: null });
    } else if (tool === 'border' && pts.length >= 2) {
      const def = st.pathDefaults.border;
      const model = editor.model!;
      const rivers = def.follow === 'river' ? Object.values(useDoc.getState().doc.paths).filter((p) => p.kind === 'river' && !p.hidden && p.points.length >= 2).map((p) => riverCurve(p.points)) : [];
      // (dry lowland is land to a border's way, though it lies under the sea's level)
      const land = { w: model.W, h: model.H, seaLevel: model.seaLevel, wrap: model.height.wrap, heightAt: (x: number, y: number) => model.landHeightAt(x, y) };
      const border: PathFeature = {
        id: uid('path-'),
        kind: 'border',
        points: routeThrough(land, pts, def.follow, rivers),
        width: def.share * mapSpan(model.W, model.H),
        color: def.color,
        style: def.style,
        taper: false,
        name: '',
        hidden: false,
        locked: false,
        ...(def.follow === 'free' ? { corners: true } : {}),
        // (what its ends were put on: kept, so they stay on it when it changes; see model/borderJunctions.ts)
        ...(ends[0] || ends[1] ? { ends: [endRef(ends[0] ?? null), endRef(ends[1] ?? null)] as PathFeature['ends'] } : {}),
      };
      s.overlay().set({ snap: null });
      addFeature('path', border, t('Draw border'));
      st.select([{ kind: 'path', id: border.id }]);
    } else if ((tool === 'river' || tool === 'road') && pts.length >= 2) {
      const def = tool === 'river' ? st.pathDefaults.river : st.pathDefaults.road;
      // a river's mouth meets the sea, a lake or another river; one drawn on through a lake
      // goes on as a second river flowing out of it
      // (drawn by clicks, it finds its way down the land between them)
      const model = editor.model!;
      const course = tool === 'river' && st.riverFollow ? routeRiverThrough({ w: model.W, h: model.H, seaLevel: model.seaLevel, heightAt: (x, y) => model.landHeightAt(x, y) }, pts) : pts;
      const snapped: SnappedRiver = tool === 'river' ? snapRiver(model, useDoc.getState().doc.paths, course, riverSnapRadius(zoom)) : { points: pts };
      s.overlay().set({ snap: null });
      // a width on the map, the same whatever the zoom it is drawn at; a tributary starts narrower
      // than the river it joins, so it does not come out as wide as it, or as a thread
      const paths = useDoc.getState().doc.paths;
      // (a road begun on another may be of that road's kind: its class, true width and surface, and its line's look)
      const startOn = tool === 'road' ? (on[0] ?? null) : null;
      const endOn = tool === 'road' ? (on[pts.length - 1] ?? null) : null;
      const like = startOn && st.pathDefaults.road.inherit ? paths[startOn] : undefined;
      const net = riverNet(paths);
      const widthFor = (r: SnappedRiver) => {
        const w = st.pathDefaults.river.widthM / (1000 * geo.kmPerCellY);
        const main = r.outlet?.kind === 'path' ? paths[r.outlet.id] : undefined;
        if (!main || r.outlet?.kind !== 'path' || main.kind !== 'river') return w;
        const mc = riverCurve(main.points);
        return Math.min(w, 0.6 * widthAt(main, r.outlet.t, net, curveLengths(mc)[mc.length - 1]));
      };
      const make = (r: SnappedRiver): PathFeature => ({
        id: uid('path-'),
        kind: tool,
        points: r.points,
        ...(r.outlet ? { outlet: r.outlet } : {}),
        width: tool === 'river' ? widthFor(r) : st.pathDefaults.road.share * mapSpan(editor.model!.W, editor.model!.H),
        ...(tool === 'river' ? { physicalWidth: true } : {}),
        color: def.color,
        style: tool === 'road' ? st.pathDefaults.road.style : 'solid',
        taper: tool === 'river' ? st.pathDefaults.river.taper : false,
        name: '',
        hidden: false,
        locked: false,
        ...(like ? roadKindOf(like) : {}),
        ...(tool === 'road' && st.pathDefaults.road.straight ? { corners: true } : {}),
      });
      const all = [snapped, ...(snapped.more ?? [])].filter((r) => r.points.length >= 2).map(make);
      if (!all.length) return;
      if (tool === 'river' && st.riverCarve) for (const p of all) addRiverWithValley(p);
      else if (all.length > 1) addFeatures('path', all, t('Draw river'));
      else if (tool === 'river') addFeature('path', all[0], t('Draw river'));
      // (a road drawn over fields parts them: it runs between two fields, not over one)
      else addRoad(all[0], t('Draw road'));
      if (tool === 'river') track('river_drawn', { follow: st.riverFollow ? 'on' : 'off', carve: st.riverCarve ? 'on' : 'off', into: snapped.outlet?.kind === 'path' ? 'river' : snapped.outlet ? 'water' : 'land' });
      if (tool === 'road') track('road_drawn', { snap: startOn ? (endOn ? 'both' : 'start') : endOn ? 'end' : 'none', kind: like ? 'as_joined' : 'own', lay: st.pathDefaults.road.straight ? 'straight' : 'curve' });
      st.select(all.map((p) => ({ kind: 'path' as const, id: p.id })));
    } else if (tool === 'territory' && pts.length >= 3) addTerritory(pts);
  }

  /** A new territory with this outline; with `seed`, one filled between the borders around that point. */
  function addTerritory(pts: Vec2[], seed?: Vec2) {
    const st = useEditor.getState();
    const d = st.territoryDefaults;
    const terr = territoryOf(pts, seed, d.color);
    // one more piece of the selected territory's realm (an island of it): its name and colours, and its name on the map only where it lies far from the rest
    const host = d.piece && st.selection.length === 1 && st.selection[0].kind === 'territory' ? useDoc.getState().doc.territories[st.selection[0].id] : null;
    if (host) {
      terr.showLabel = false;
      terr.labelSize = autoNameSize(pts, host.labelSize);
      useDoc.getState().commit(t('Draw territory'), (doc) => ({ territories: joinRealm({ ...doc.territories, [terr.id]: terr }, [terr.id], host.id, () => uid('realm-')) }));
    } else addFeature('territory', terr, t('Draw territory'));
    st.select([{ kind: 'territory', id: terr.id }]);
  }

  /** A new realm with this outline, in this colour, as the Territory tool makes one; `seed`, the point it was filled from (none: drawn). */
  function territoryOf(pts: Vec2[], seed: Vec2 | undefined, color: string): Territory {
    const st = useEditor.getState();
    const zoom = editor.zoom;
    const d = st.territoryDefaults;
    const count = Object.keys(useDoc.getState().doc.territories).length;
    return {
      id: uid('terr-'),
      name: t('New realm {n}', { n: count + 1 }),
      type: d.type,
      points: pts,
      color,
      fillOpacity: 0.22,
      borderColor: darken(color),
      borderStyle: d.borderStyle,
      borderWidth: 2,
      showLabel: true,
      labelSize: 26 / zoom,
      labelPos: null,
      description: '',
      hidden: false,
      locked: false,
      // (its edge is the borders and the shore: no line of its own over them; drawn, it is kept as traced)
      ...(seed ? { seed, fillOnly: true } : { corners: true }),
    };
  }

  /** Territory tool, filling: the land under the click, as far as the borders and the shore, becomes a realm. */
  function fillRealm(x: number, y: number) {
    const st = useEditor.getState();
    const px = editor.model!.geo.wrapX(x);
    const { region, taken } = fillAt(px, y);
    if (taken) {
      st.select([{ kind: 'territory', id: taken.id }]);
      st.notify(t('This land is a realm already: {name}.', { name: taken.name }));
      return;
    }
    if (!region || region.points.length < 3) {
      st.notify(t('Click on land: a realm is filled as far as the borders and the shore.'));
      return;
    }
    addTerritory(region.points, [px, y]);
  }

  /** The pointer gone from the map, or another tool taken up: what is shown at the pointer of a road laid straight goes, but a draft being drawn stays. */
  function leave() {
    // (the mark of where a border's end would be put goes with the pointer)
    if (!draft && s.overlay().state.snapMark) {
      s.overlay().set({ snap: null });
      editor.requestRender();
    }
    if (draft || !s.overlay().state.draft) return;
    s.overlay().set({ draft: null, snap: null });
    editor.requestRender();
  }

  return {
    get draft() {
      return draft;
    },
    down,
    hover,
    leave,
    dblclick,
    syncCrests,
    showDraft,
    finishDraft,
    cancelDraft,
    popPoint,
    modeChanged,
    syncStretch,
    flipCoast,
  };
}

export type DrawTool = ReturnType<typeof drawTool>;
