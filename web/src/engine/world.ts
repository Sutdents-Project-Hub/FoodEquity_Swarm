import { z } from 'zod'
import neighbourhoodData from '../data/neighbourhoods.json' with { type: 'json' }
import { neighbourhoodSchema, worldSchema, zero } from './model'
import type { Batch, Demand, Effect, Point, Site, Snapshot, Van, World } from './model'
import { paceOf } from './hours'
import { lowIncomeFactor, parameters as p } from './parameters'

export const neighbourhoods = z.array(neighbourhoodSchema).length(158).parse(neighbourhoodData)

export function random(seed: number) {
  let value = seed >>> 0
  return () => {
    value = (value + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(value ^ (value >>> 15), value | 1)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61)
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

export function distance(a: Point, b: Point): number {
  const radians = Math.PI / 180
  const dx = (a[0] - b[0]) * radians * Math.cos((a[1] + b[1]) * radians / 2)
  const dy = (a[1] - b[1]) * radians
  return Math.hypot(dx, dy) * 6371 * p.detour
}

export const travelTime = (km: number, world: Pick<World, 'own'>) => Math.ceil(km / paceOf(world).speedKph * 60)

/** Which way a place lies from the depot. Neighbours in this order share a van in the morning. */
export const bearing = (depot: Point, point: Point) => Math.atan2(point[1] - depot[1], (point[0] - depot[0]) * 0.72)

/** Gives each van's morning sites their order: always the nearest one next. */
export function orderMorning(sites: Site[], vans: number, depot: Point) {
  for (let van = 1; van <= vans; van++) {
    const rest = sites.filter(site => site.morningVan === `van-${van}`)
    let last = depot
    for (let index = 0; rest.length; index++) {
      rest.sort((a, b) => distance(last, a.point) - distance(last, b.point))
      const site = rest.shift()!
      site.morningOrder = index
      last = site.point
    }
  }
}

export function createWorld(seed: number = p.defaultSeed, backup = false, day = 1,
  carry: Record<string, Demand> = {}): World {
  z.int().min(0).max(0xffff_ffff).parse(seed)
  const rnd = random((seed + (day - 1) * 17389) >>> 0)
  const depot = { id: 'depot', name: 'Fictional Toronto meal depot', point: [...p.depot] as Point }
  const sorted = [...neighbourhoods].sort((a, b) =>
    bearing(depot.point, a.point) - bearing(depot.point, b.point) || a.id - b.id)
  const sites = Array.from({ length: p.siteCount }, (_, index): Site => {
    const area = sorted[Math.floor((index + 0.5) * sorted.length / p.siteCount)]
    const id = `site-${index + 1}`
    const full = Math.max(22, Math.round(area.population * p.demandPerPopulation * (0.8 + rnd() * 0.4)))
    const lowIncome = Math.min(full, Math.round(full * area.lowIncomeShare * lowIncomeFactor))
    const openAt = p.siteOpening + Math.floor(rnd() * p.siteOpeningSpread)
    return {
      id, name: `Fictional site · ${area.name}`, neighbourhoodId: area.id, point: area.point,
      open: [openAt, Math.min(p.end, openAt + p.siteWindowMinimum + Math.floor(rnd() * p.siteWindowSpread))],
      requests: { lowIncome, other: full - lowIncome }, carriedOver: carry[id] ?? zero(),
      morningVan: `van-${Math.floor(index / 6) + 1}`, morningOrder: 0,
    }
  })
  orderMorning(sites, 4, depot.point)
  const vans = [...p.vans, ...(backup ? [p.backupCapacity] : [])].map((capacity, index) => ({
    id: `van-${index + 1}`, capacity, shift: [p.start, p.end - index * 8],
    costPerKm: 0.64 + index * 0.03, costPerHour: 28 + index,
  }))
  const stock = p.batches.map((batch, index) => ({
    ...batch, id: `batch-${index + 1}`, meals: Math.round(batch.meals * (0.89 + rnd() * 0.22)),
  }))
  return worldSchema.parse({ seed, day, now: p.start, depot, sites, vans, stock, backup })
}

export function initialSnapshot(world: World): Snapshot {
  const validated = worldSchema.parse(world)
  const baseline = Object.fromEntries(validated.sites.map(site => [
    site.id, { vanId: site.morningVan, order: site.morningOrder },
  ]))
  return { world: validated, effects: [], anchors: {}, receipts: [], holds: [], accruedCost: 0, departed: {}, underway: [], homeward: [], baseline }
}

/** Loads a van can still take. Each van has two a day, and one that has left the depot is gone, whatever plan it was for. */
export const loadsLeft = (van: Van, departed: Snapshot['departed']) => Math.max(0, (van.tripLimit ?? 2) - (departed[van.id] ?? 0))

/**
 * Delays and timed repairs add up. A repair time reported for a van that was out for the day brings it back, but never
 * before its driver starts: that is the shift, plus any delay.
 */
export function availableAt(van: Van, effects: Effect[], from: number) {
  let [driver] = van.shift
  let available = driver
  let out = false
  for (const { at, change } of effects) {
    if ((change.type !== 'delay' && change.type !== 'breakdown') || change.vanId !== van.id) continue
    if (change.minutes === undefined) { out = true; continue }
    if (change.type === 'delay') driver = Math.max(driver, at) + change.minutes
    available = out && change.type === 'breakdown' ? Math.max(driver, at + change.minutes) : Math.max(available, at) + change.minutes
    if (change.type === 'breakdown') out = false
  }
  return Math.max(from, out ? 1440 : available)
}

export function closureDelay(effects: Effect[], siteId: string, depart: number) {
  let arrival = depart
  for (const { at, change } of effects) {
    if (change.type === 'closure' && change.siteId === siteId && at <= depart && depart < at + change.minutes) {
      arrival += Math.min(25, Math.ceil((at + change.minutes - depart) / 2))
    }
  }
  return arrival - depart
}

export type Lot = Batch & { key: string }

/** The food still at the depot or on its way back to it, soonest use-by first. */
export function inventory({ world, receipts, holds }: Snapshot): Lot[] {
  const remainingBatches = Object.fromEntries(world.stock.map(batch => [batch.id, batch.meals]))
  for (const receipt of receipts) for (const portion of receipt.portions) remainingBatches[portion.batchId] -= portion.meals
  return world.stock.flatMap(batch => {
    const held = holds.filter(hold => hold.batchId === batch.id && hold.until > world.now)
    const unheld = remainingBatches[batch.id] - held.reduce((sum, hold) => sum + hold.meals, 0)
    return [
      { ...batch, key: batch.id, meals: unheld },
      ...held.map((hold, index) => ({ ...batch, key: `${batch.id}/${index}`, readyAt: hold.until, meals: hold.meals })),
    ]
  }).filter(lot => lot.useBy >= Math.max(lot.readyAt, world.now) && lot.meals > 0)
    // On a food bank's own day the order of the rows in the form makes no difference.
    .sort((a, b) => a.useBy - b.useBy || (world.own ? a.readyAt - b.readyAt || a.meals - b.meals : a.key.localeCompare(b.key, 'en')))
}
