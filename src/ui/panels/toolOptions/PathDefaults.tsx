import { formatLength } from '../../../core/units';
import { editor } from '../../../editor/Editor';
import type { BorderFollow } from '../../../model/borderRoute';
import type { RoadStyle } from '../../../model/types';
import { setSnap, useEditor } from '../../../store/editorStore';
import { track } from '../../../analytics';
import { mapSpan, PATH_SHARE_MAX, PATH_SHARE_MIN } from '../../../model/names';
import { RiverWidth } from '../RiverWidth';
import { ColorField, Hint, Segmented, Select, Slider, Toggle } from '../../controls/controls';
import { useTranslation } from 'react-i18next';
import { BORDER_SWATCHES, PATH_SWATCHES } from '../swatches';

/** The map's shorter side, km (what path widths are a share of). */
const pathSpanKm = () => (editor.model ? mapSpan(editor.model.W, editor.model.H) * editor.model.geo.kmPerCellY : 1000);

/** What a new river, road or border is given: its width on the map, its colour, its line. */
export function PathDefaults({ tool }: { tool: 'river' | 'road' | 'border' }) {
  const { t } = useTranslation();
  const st = useEditor();
  return (
    <>
      {tool === 'river' ? (
        <RiverWidth value={st.pathDefaults.river.widthM} onChange={(widthM) => st.set({ pathDefaults: { ...st.pathDefaults, river: { ...st.pathDefaults.river, widthM } } })} />
      ) : (
        <Slider
          label={t('Width on the map')}
          value={st.pathDefaults[tool].share}
          min={PATH_SHARE_MIN}
          max={PATH_SHARE_MAX}
          log
          onChange={(v) => st.set({ pathDefaults: { ...st.pathDefaults, [tool]: { ...st.pathDefaults[tool], share: v } } })}
          format={(v) => formatLength(v * pathSpanKm(), st.units)}
        />
      )}
      <Hint>
        {tool === 'river'
          ? t('New rivers are this wide on the map, whatever the zoom; one joining another river starts narrower than it. Change a river’s width after in its panel.')
          : tool === 'border'
            ? t('New borders are this wide on the map, whatever the zoom.')
            : t('New roads are this wide on the map, whatever the zoom.')}
      </Hint>
      <ColorField
        label={t('Colour')}
        value={st.pathDefaults[tool].color}
        swatches={tool === 'border' ? BORDER_SWATCHES : PATH_SWATCHES}
        onChange={(v) => st.set({ pathDefaults: { ...st.pathDefaults, [tool]: { ...st.pathDefaults[tool], color: v } } })}
      />
      {tool === 'border' ? (
        <>
          <Select<RoadStyle>
            label={t('Line style')}
            value={st.pathDefaults.border.style}
            options={[
              { value: 'dashed', label: t('Dashed') },
              { value: 'solid', label: t('Solid') },
              { value: 'dotted', label: t('Dotted') },
              { value: 'double', label: t('Double') },
            ]}
            onChange={(v) => st.set({ pathDefaults: { ...st.pathDefaults, border: { ...st.pathDefaults.border, style: v } } })}
          />
          <Segmented<BorderFollow>
            label={t('Lead the line')}
            value={st.pathDefaults.border.follow}
            onChange={(v) => st.set({ pathDefaults: { ...st.pathDefaults, border: { ...st.pathDefaults.border, follow: v } } })}
            options={[
              { value: 'free', label: t('As drawn'), title: t('The border runs exactly where you draw it') },
              { value: 'ridge', label: t('Along a crest'), title: t('Between your points the border climbs to the crest of the mountains and follows it') },
              { value: 'river', label: t('Along a river'), title: t('Between your points the border takes the nearest river and follows it') },
              { value: 'coast', label: t('Along the shore'), title: t('Between two points past the shore no border is kept: the realm ends at the sea there, and the border goes on from the second point') },
              { value: 'auto', label: t('Auto'), title: t('Between your points the border follows the shore, a river or a crest if there is one between them, else it runs straight') },
            ]}
          />
          <Hint>{t('Realms stop at the sea by themselves: a border only has to cross the land. End it at the shore or on another border. Then, with the Territory tool, fill the land between borders: neighbours share the line, with no gaps and no overlaps.')}</Hint>
          <Hint>{t('Draw round a realm to make it: close the outline on its first point (coming back along the shore with 4 where it meets the sea), and the land inside is tinted in a colour of its own; Enter keeps the borders and fills the realm.')}</Hint>
          <Hint>{t('Each piece between two points is led its own way: 1 as drawn, 2 along a crest, 3 along a river, 4 along the shore, 5 automatic (whichever of them lies between the points), Tab the next; Backspace takes back the last point. The piece to the pointer shows its way: a solid line as drawn, brown dashes along a crest, blue dashes along a river, short teal dashes along the shore, dots while the crest is being worked out. Where a piece goes along the shore, the border is cut in two. Enter keeps the border as it is shown.')}</Hint>
          <Hint>{t('To draw a stretch of a border again: select it, Shift-click two of its points (the stretch between them is lit), then draw it with this tool from the filled point, in any mode, and click the ringed point to end. The rest of the border stays as it is; Esc lets the stretch go.')}</Hint>
          {st.pathDefaults.border.follow === 'auto' && <Hint>{t('Each piece follows what lies between its points: the shore, if both are past it; a river, if both are on rivers that join; a crest, if the way between them keeps to one. Else it runs straight. The line to the pointer shows which, in its style; press 1 to 4 to lead the next piece by hand, Alt for a straight piece.')}</Hint>}
          {st.pathDefaults.border.follow === 'ridge' && <Hint>{t('Click a few points along the mountains: between them the border finds the crest itself. Rough strokes will do.')}</Hint>}
          {st.pathDefaults.border.follow === 'coast' && <Hint>{t('Put a point past the shore and another further along it: between them the realm ends at the sea, and no border is kept. The shorter way round the land is shown; press 4 again for the other.')}</Hint>}
          {st.pathDefaults.border.follow === 'river' && <Hint>{t('A point put near a river stands on it (the blue ring). Between two such points the border follows the rivers, through the confluences, from one to the other; if no river joins them, it runs straight.')}</Hint>}
          <Toggle
            label={t('Snap ends to borders and the shore')}
            checked={st.snap.borders}
            onChange={(v) => {
              setSnap('borders', v);
              track('snap_switched', { what: 'borders', to: v ? 'on' : 'off' });
            }}
          />
          <Hint>
            {st.snap.borders
              ? t('A point put near another border stands on its line (on its end, if that is near); one put near the shore, a lake’s too, goes just past it into the water. A diamond or a blue ring by the pointer shows which. Hold Alt to put a point freely.')
              : t('A point stands exactly where you put it, even by a border or the shore. Hold Alt to put it on what is near it.')}
          </Hint>
        </>
      ) : tool === 'road' ? (
        <>
          <Select<RoadStyle>
            label={t('Line style')}
            value={st.pathDefaults.road.style}
            options={[
              { value: 'dashed', label: t('Dashed track') },
              { value: 'solid', label: t('Paved') },
              { value: 'dotted', label: t('Footpath (dotted)') },
              { value: 'double', label: t('Highway (double)') },
            ]}
            onChange={(v) => st.set({ pathDefaults: { ...st.pathDefaults, road: { ...st.pathDefaults.road, style: v } } })}
          />
          <Segmented<'curve' | 'straight'>
            label={t('Lay it')}
            value={st.pathDefaults.road.straight ? 'straight' : 'curve'}
            onChange={(v) => st.set({ pathDefaults: { ...st.pathDefaults, road: { ...st.pathDefaults.road, straight: v === 'straight' } } })}
            options={[
              { value: 'curve', label: t('Curved'), title: t('A smooth curve through the points you click') },
              { value: 'straight', label: t('Straight'), title: t('Straight from click to click, a corner at each, led by guides along the roads near it') },
            ]}
          />
          {st.pathDefaults.road.straight && (
            <>
              <Slider
                label={t('Block')}
                value={st.pathDefaults.road.blockM}
                min={20}
                max={300}
                step={5}
                format={(v) => formatLength(v / 1000, st.units)}
                onChange={(v) => st.set({ pathDefaults: { ...st.pathDefaults, road: { ...st.pathDefaults.road, blockM: v } } })}
              />
              <Hint>{t('Click corner after corner, or drag a straight piece; double-click or Enter ends the road. The next corner is drawn to the dashed guides: parallel or square to a road near it, straight on, and a block away from a road, so a street beside another leaves room for houses between them. The length of the piece is written by the pointer.')}</Hint>
            </>
          )}
          <Toggle
            label={t('Same kind as the road it starts on')}
            checked={st.pathDefaults.road.inherit}
            onChange={(v) => st.set({ pathDefaults: { ...st.pathDefaults, road: { ...st.pathDefaults.road, inherit: v } } })}
          />
          <Hint>
            {st.pathDefaults.road.inherit
              ? t('A road begun on another road takes its class, true width, surface and line. One begun on open land is as set here.')
              : t('Every new road is as set here, whatever road it starts on.')}
          </Hint>
          <Toggle
            label={t('Snap to roads')}
            checked={st.snap.roads}
            onChange={(v) => {
              setSnap('roads', v);
              track('snap_switched', { what: 'roads', to: v ? 'on' : 'off' });
            }}
          />
          <Hint>
            {st.snap.roads
              ? t('A point put near another road stands on it, so roads meet without zooming in. Hold Alt to put a point freely. A road’s point dragged with Select does the same.')
              : t('A point stands exactly where you put it, even by another road. Hold Alt to put it on the road near it.')}
          </Hint>
        </>
      ) : (
        <Toggle label={t('Taper from source to mouth')} checked={st.pathDefaults.river.taper} onChange={(v) => st.set({ pathDefaults: { ...st.pathDefaults, river: { ...st.pathDefaults.river, taper: v } } })} />
      )}
    </>
  );
}

export const RoadOptions = () => <PathDefaults tool="road" />;
export const BorderOptions = () => <PathDefaults tool="border" />;
