import rawMap from './neighbourhoods.geojson?raw'
import type { Point } from '../engine/model'

type Shape = { id: number; polygons: Point[][][] }

export const shapes: Shape[] = (JSON.parse(rawMap) as { features: { id: number; geometry:
  { type: 'Polygon'; coordinates: Point[][] } | { type: 'MultiPolygon'; coordinates: Point[][][] } }[] }).features
  .map(({ id, geometry }) => ({ id, polygons: geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates }))

const inside = (ring: Point[], [x, y]: Point) => ring.reduce((odd, [ax, ay], index) => {
  const [bx, by] = ring[(index || ring.length) - 1]
  return ay > y !== by > y && x < (bx - ax) * (y - ay) / (by - ay) + ax ? !odd : odd
}, false)

/** The neighbourhood a point lies in, or nothing for the lake and other cities. */
export const areaAt = (point: Point) => shapes.find(({ polygons }) =>
  polygons.some(rings => rings.reduce((odd, ring) => inside(ring, point) ? !odd : odd, false)))?.id
