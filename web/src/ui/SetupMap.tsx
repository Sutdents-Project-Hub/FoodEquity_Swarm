import { useMemo, useState } from 'react'
import type { MouseEvent } from 'react'
import { areaAt } from '../data/shapes'
import type { Point } from '../engine'
import { area } from '../engine/own-day'
import type { Setup } from '../engine/own-day'
import type { Words } from './format'
import { PlateFace } from './Illustrations'
import { DepotIcon, height, Land, project, separate, shapes, unproject, width } from './Map'

/** Tap a neighbourhood to place something there. Everything it does is also in the search box and the site list. */
export default function SetupMap({ setup, selected, trouble, moving, onPick, onMiss, onSite, w }: {
  setup: Setup; selected?: string; trouble: Set<string>; moving?: string;
  onPick: (point: Point, neighbourhoodId: number) => void; onMiss: () => void; onSite: (id: string) => void; w: Words;
}) {
  const { t } = w
  const [over, setOver] = useState<number>()
  const [depotX, depotY] = project(setup.depot)
  const [anchors, markers] = useMemo(() => {
    const points = setup.sites.map(site => project(site.point))
    return [points, separate(points, 33)]
  }, [setup.sites])
  const spot = (event: MouseEvent<SVGSVGElement>) => {
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(event.currentTarget.getScreenCTM()!.inverse())
    const [lng, lat] = unproject([x, y])
    const point: Point = [Number(lng.toFixed(6)), Number(lat.toFixed(6))]
    return { point, id: areaAt(point) }
  }
  const shape = shapes.find(({ id }) => id === over)
  return <div className="map-frame setup-map"><svg className="city-map" viewBox={`0 0 ${width} ${height}`} role="img"
    aria-label={t('Map of Toronto with your sites and depot. The search box and the site list do the same things.', '多倫多地圖，標示你的站點與出發地。搜尋欄和站點清單可做同樣的事。')}
    onPointerMove={event => { if (event.pointerType === 'mouse') setOver(spot(event).id) }} onPointerLeave={() => setOver(undefined)}
    onClick={event => {
      const { point, id } = spot(event)
      if (id === undefined) onMiss()
      else onPick(point, id)
    }}>
    <Land income={false} />
    {shape && <path className="area-over" d={shape.path} fillRule="evenodd" />}
    <g transform={`translate(${depotX} ${depotY})`}><g className={moving === 'depot' ? 'being-moved' : undefined}><DepotIcon /></g></g>
    {setup.sites.map((site, index) => {
      const [[x, y], [ax, ay]] = [markers[index], anchors[index]]
      return <g key={site.id} data-site={site.id} className="map-hit" onClick={event => { event.stopPropagation(); onSite(site.id) }}>
        {Math.hypot(ax - x, ay - y) > 4 && <path d={`M${ax} ${ay}L${x} ${y}`} stroke="#516964" strokeWidth="1.2" />}
        <g transform={`translate(${x} ${y}) scale(1.05)`}><g className={moving === site.id ? 'being-moved' : 'new-plate'}><circle r="15" fill="transparent" />
          <PlateFace fill={0} mark={selected === site.id ? 'selected' : trouble.has(site.id) ? 'worse' : undefined} /></g></g>
      </g>
    })}
  </svg>{over !== undefined && <span className="map-note">{area(over)?.name}</span>}</div>
}
