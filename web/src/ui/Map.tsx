import { memo, useId, useMemo, useSyncExternalStore } from 'react'
import neighbourhoods from '../data/neighbourhoods.json' with { type: 'json' }
import { shapes as areas } from '../data/shapes'
import type { Plan, Point, Site, World } from '../engine'
import { PlateFace, VanFace, vanColors } from './Illustrations'
import type { Words } from './format'
import { stillClock } from './playback'
import type { Clock } from './playback'
import { waitingDuring } from './plans'

export type PlateData = { site: Site; requested: number; waiting: number; lowWaiting?: number; change?: number }

export const width = 720
export const height = 450
export const project = ([lon, lat]: Point): Point => [28 + (lon + 79.64) * 1260, 22 + (43.855 - lat) * 1390]
export const unproject = ([x, y]: Point): Point => [(x - 28) / 1260 - 79.64, 43.855 - (y - 22) / 1390]
export const shapes = areas.map(({ id, polygons }) => ({
  id,
  share: neighbourhoods.find(area => area.id === id)?.lowIncomeShare ?? 0,
  path: polygons.flatMap(polygon =>
    polygon.map(ring => ring.map((point, index) => `${index ? 'L' : 'M'}${project(point).map(value => value.toFixed(1)).join(' ')}`).join('') + 'Z')
  ).join(''),
}))
type Trip = Plan['trips'][number]
const routes = (trips: Trip[] = []) => trips.map(trip => ({
  id: trip.vanId,
  path: trip.legs.map(leg => `M${project(leg.from).join(' ')}L${project(leg.to).join(' ')}`).join(''),
}))
const hue = (id: string) => vanColors[Number(id.split('-').at(-1)) - 1] ?? vanColors[0]
const yardY = 399

export function separate(anchors: Point[], distance: number) {
  const points = anchors.map(([x, y]): Point => [x, y])
  for (let step = 0; step < 75; step++) {
    points.forEach((point, index) => {
      point[0] += (anchors[index][0] - point[0]) * .045
      point[1] += (anchors[index][1] - point[1]) * .045
      for (let next = index + 1; next < points.length; next++) {
        const other = points[next]
        const dx = other[0] - point[0] || .1
        // Sites at the same spot spread in every direction, not along one line.
        const dy = other[1] - point[1] || Math.sin(index * 7 + next) / 5
        const gap = Math.hypot(dx, dy)
        if (gap >= distance) continue
        const shift = (distance - gap) / gap * .51
        point[0] -= dx * shift
        point[1] -= dy * shift
        other[0] += dx * shift
        other[1] += dy * shift
      }
      point[0] = Math.max(16, Math.min(width - 16, point[0]))
      point[1] = Math.max(16, Math.min(height - 16, point[1]))
    })
  }
  return points
}

function position(legs: Trip['legs'], minute: number, depot: Point): Point {
  const active = legs.find(leg => leg.arrive > minute)
  if (!active) return legs.at(-1)?.to ?? depot
  const progress = Math.max(0, Math.min(1, (minute - active.depart) / Math.max(1, active.arrive - active.depart)))
  return [active.from[0] + (active.to[0] - active.from[0]) * progress, active.from[1] + (active.to[1] - active.from[1]) * progress]
}

export const DepotIcon = () => <>
  <rect x="-10" y="-10" width="20" height="20" rx="5" fill="#1f3640" stroke="#fff8ea" strokeWidth="1.5" />
  <path d="m-5-1 5-4 5 4v6h-10zM-1 5V1h2v4" fill="none" stroke="#fff8ea" strokeWidth="1" />
</>

export const Land = memo(function Land({ income }: { income: boolean }) {
  const clip = useId()
  return <>
    <defs><clipPath id={clip}>{shapes.map(shape => <path key={shape.id} d={shape.path} fillRule="evenodd" />)}</clipPath></defs>
    <rect width={width} height={height} fill="#cbdfe1" />
    <g fill="none" stroke="#9dbdc1" strokeWidth="1.2" opacity=".7">
      {Array.from({ length: 28 }, (_, i) => <path key={i} d="M0 0q8-5 16 0t16 0m5 0h11" transform={`translate(${(i * 127) % 720} ${240 + (i * 37) % 190})`} />)}
    </g>
    <g fillRule="evenodd">{shapes.map(({ id, path, share }) => <path key={id} d={path}
      fill={income ? share >= .22 ? '#8fb5a4' : share >= .13 ? '#b5cebb' : '#e0ead4' : id % 4 === 0 ? '#e6ead4' : '#edf0dc'}
      stroke={income ? '#a1b49c' : '#c7cfb6'} strokeWidth=".85" />)}</g>
    <g clipPath={`url(#${clip})`} fill="none">
      <g stroke="#fff8ea" strokeWidth="2.3" opacity=".82">
        {Array.from({ length: 16 }, (_, i) => <path key={i} d={`M${i * 52 - 70} -15l156 480M0 ${i * 30 - 60}l760 -163`} />)}
      </g>
      <g stroke="#8caf9d" opacity=".64" strokeWidth="2">
        <path d="M174 1q-40 73 26 119t18 87q-18 24 26 84t-6 95M332 3q-11 84 32 123t55 88q-29 40-14 78M562-1q27 85-40 132t19 96" />
      </g>
    </g>
  </>
})

const none: Trip[] = []

export default function Map({ plates, world, plan, homeward = none, old, broken = [], selected, onSite, onVan, income = false, compact = false,
  clock = stillClock, startingPlates, vanId, nextSite, completed = [], tags, w }: {
  /** `homeward` are the vans on their way back, or standing still, that `plan` has no stop for. */
  plates: PlateData[]; world: World; plan?: Plan; homeward?: Trip[]; old?: Plan; broken?: string[];
  selected?: string; onSite?: (id: string) => void; onVan?: (id: string) => void; income?: boolean;
  compact?: boolean; clock?: Clock; startingPlates?: PlateData[];
  vanId?: string; nextSite?: string; completed?: string[]; tags?: Record<string, string>; w: Words;
}) {
  const { t } = w
  const playing = useSyncExternalStore(clock.subscribe, clock.get)
  const minute = playing ?? world.now
  const legs = useMemo(() => Object.fromEntries(world.vans.map(van => [van.id,
    [...homeward, ...plan?.trips ?? []].filter(trip => trip.vanId === van.id).flatMap(trip => trip.legs).sort((a, b) => a.depart - b.depart),
  ])), [homeward, plan, world.vans])
  const waitingNow = waitingDuring(plates, startingPlates ?? plates, plan, playing)
  const selectedStops = vanId ? new Set(plan?.trips.filter(trip => trip.vanId === vanId).flatMap(trip => trip.stops.map(stop => stop.siteId))) : undefined
  const sites = world.sites
  const [anchors, markers] = useMemo(() => {
    const points = sites.map(site => project(site.point))
    return [points, separate(points, compact ? 35 : 33)]
  }, [sites, compact])
  const [depotX, depotY] = project(world.depot.point)
  const showVans = !compact && !vanId
  const yardWidth = world.vans.length * 41 + 34
  const yard = { x: Math.min(603, width - 8 - yardWidth / 2), y: yardY }
  const vans = world.vans.map((van, index) => {
    const itinerary = legs[van.id]
    const inactive = broken.includes(van.id)
    const [x, y] = project(position(itinerary, minute, world.depot.point))
    const away = Math.hypot(x - depotX, y - depotY) >= 2 || (itinerary.length > 0 && minute > itinerary[0].depart && minute < itinerary.at(-1)!.arrive)
    return { id: van.id, inactive, point: away ? [x, y - 13] : [yard.x - yardWidth / 2 + 47 + index * 41, yard.y + 3] }
  })
  return <div className="map-frame"><svg className={`city-map${compact ? ' compact-map' : ''}`} viewBox={`0 0 ${width} ${height}`} role="img"
    aria-label={vanId ? t('This van’s route. Plates fill when deliveries are confirmed.', '本車的配送路線。確認送達後，站點餐盤就會填上。') : t('Toronto delivery map. Plates show meals planned and people waiting. Use the site list for details.', '多倫多送餐地圖。餐盤顯示餐點分配及等餐人數。詳細資訊可在站點清單查閱。')}>
    <Land income={income} />
    {!compact && <g fontWeight="900" fill="#315961" opacity=".94" letterSpacing="3" fontSize="14">
      <text x="505" y="345">{t('LAKE ONTARIO', '安大略湖')}</text>
      <text x="31" y="386" fontSize="12" letterSpacing="1.5">{t('TORONTO', '多倫多')}</text>
      <path d="m669 63 8-23 8 23-8-4Z" fill="#315961" />
      <text x="677" y="31" textAnchor="middle" letterSpacing="0" fontSize="12">{t('N', '北')}</text>
    </g>}
    {routes(old?.trips).map((route, index) => <path key={index} className="old-route" d={route.path} fill="none" stroke="#5a6462" strokeWidth="2"
      strokeDasharray="5 5" />)}
    {routes([...homeward.filter(trip => trip.returnAt < 1440), ...plan?.trips ?? []]).filter(route => !vanId || route.id === vanId).map((route, index) => <g key={index} fill="none" strokeLinejoin="round" strokeLinecap="round">
      <path d={route.path} stroke="#fff8ea" strokeWidth={compact ? 5 : 5.8} />
      <path className={old ? 'new-route' : undefined} d={route.path} stroke={hue(route.id)} strokeWidth={compact ? 2.5 : 3}
        opacity={compact ? '.64' : '.83'} />
    </g>)}
    <g transform={`translate(${depotX} ${depotY})`}><DepotIcon /></g>
    {plates.map(({ site, requested, change }, index) => {
      if (selectedStops && !selectedStops.has(site.id)) return null
      const [x, y] = markers[index]
      const [ax, ay] = anchors[index]
      const fill = requested ? (requested - waitingNow[index]) / requested : 1
      const mark = selected === site.id ? 'selected' : change ? change > 0 ? 'worse' : 'better' : undefined
      return <g key={site.id} data-site={site.id} data-filled={Math.round(fill * 100)} data-mark={mark} className={onSite ? 'map-hit' : undefined} onClick={onSite ? () => onSite(site.id) : undefined}>
        {Math.hypot(ax - x, ay - y) > 4 && <path d={`M${ax} ${ay}L${x} ${y}`} stroke="#516964" strokeWidth="1.2" />}
        <g className="map-plate" transform={`translate(${x} ${y}) scale(${compact ? 1.1 : 1.05})`}>
          <circle r="15" fill="transparent" />
          {nextSite === site.id && <circle r="15" fill="#fff" stroke="#1f3640" strokeWidth="2.5" strokeDasharray="4 2" />}
          <PlateFace fill={fill} mark={mark} />
          {completed.includes(site.id) && <g transform="translate(10 -9)">
            <circle r="7" fill="#336b62" stroke="#fff" strokeWidth="1.3" />
            <path d="m-3 0 2 2 4-4" stroke="#fff" strokeWidth="1.6" fill="none" />
          </g>}
        </g>
      </g>
    })}
    {tags && plates.map(({ site }, index) => tags[site.id] && <g key={site.id} transform={`translate(${markers[index][0] + 16} ${markers[index][1] - 17})`}>
      <g className="map-tag"><circle r="13.5" fill="#1f3640" stroke="#fff8ea" strokeWidth="2" />
        <text y="6.2" textAnchor="middle" fill="#fff" fontSize="18" fontWeight="900">{tags[site.id]}</text></g>
    </g>)}
    {showVans && <>
      <g transform={`translate(${yard.x} ${yard.y})`}>
        <rect x={-yardWidth / 2} y="-21" width={yardWidth} height="42" rx="10" fill="#e6eee6" stroke="#6d8f8c" strokeWidth="1.5" strokeDasharray="4 3" />
        <g transform={`translate(${-yardWidth / 2 + 17} 0) scale(.95)`}><DepotIcon /></g>
      </g>
      {vans.map(({ id, point: [x, y], inactive }, index) =>
        <g key={id} data-van={id} className={onVan ? 'map-hit' : undefined} onClick={onVan ? () => onVan(id) : undefined}
          transform={`translate(${x} ${y})`}>
          <rect x="-18" y="-14" width="36" height="27" fill="transparent" />
          <VanFace color={hue(id)} number={index + 1} broken={inactive} />
        </g>)}
    </>}
  </svg><span className="map-note">{world.own ? t('Drive times are estimates', '行車時間為估算') : t('Simulated sites', '站點為模擬')}</span></div>
}

export function RouteThumbnail({ plan, world }: { plan?: Plan; world: World }) {
  return <svg viewBox="0 0 720 450" aria-hidden="true" className="route-thumbnail">
    <rect width="720" height="450" fill="#d0e3e4" />
    <path d="M32 169 624 22l52 91 19 5-50 51-66 32-54 62-113 23-58-5-30 34-142 64-38-19-23-52-33-5 16-45Z" fill="#e9efda" />
    {routes(plan?.trips).map(({ id, path }, i) => <path key={i} d={path} fill="none" stroke={hue(id)} strokeWidth="13" />)}
    {plan && world.sites.map(site => {
      const [cx, cy] = project(site.point)
      return <circle key={site.id} cx={cx} cy={cy} r="11" fill="#f2b85f" stroke="#1f3640" strokeWidth="4" />
    })}
  </svg>
}
