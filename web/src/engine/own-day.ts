import { z } from 'zod'
import { minute, pointSchema, worldSchema, zero } from './model'
import type { Demand, Options, Point, Site, World } from './model'
import { parameters as p } from './parameters'
import { bySite } from './policy'
import { bearing, distance, neighbourhoods, orderMorning, travelTime } from './world'

/** What one browser can plan in a few seconds. Larger numbers are usually typing mistakes. */
export const limits = { sites: 40, vans: 8, batches: 12, siteMeals: 1000, vanMeals: 1000, batchMeals: 5000, name: 60, stay: 120, speed: [5, 100] } as const

const within = (max: number) => z.int().min(0).max(max).nullable()
const place = z.object({
  id: z.string().regex(/^place-[1-9]\d{0,5}$/), name: z.string().max(limits.name), neighbourhoodId: z.int(), point: pointSchema,
  meals: within(limits.siteMeals), opens: minute.nullable(), closes: minute.nullable(), lowIncome: z.number().min(0).max(100).nullable(),
}).strict()
const vehicle = z.object({
  capacity: within(limits.vanMeals), out: minute.nullable(), back: minute.nullable(),
  perKm: z.number().positive().max(100).nullable(), perHour: z.number().positive().max(1000).nullable(),
}).strict()
const batch = z.object({ meals: within(limits.batchMeals), readyAt: minute.nullable(), useBy: minute.nullable() }).strict()

/** Ten minutes is a guess that leaves room for unloading and a signature. The speed is the simulator's. */
export const newPace = (): { stay: number | null; speed: number | null } => ({ stay: 10, speed: p.speedKph })
const pace = z.object({ stay: z.int().min(1).max(limits.stay).nullable(), speed: z.number().min(limits.speed[0]).max(limits.speed[1]).nullable() }).strict()

/** The form as the food bank fills it in. `null` is a box that is still empty or cannot be used. */
export const setupSchema = z.object({
  kind: z.literal('foodequity-own-day'), format: z.literal(1), depot: pointSchema,
  sites: z.array(place).max(limits.sites), vans: z.array(vehicle).min(1).max(limits.vans), food: z.array(batch).max(limits.batches),
  pace: pace.default(newPace),
}).strict().superRefine(({ sites }, context) => {
  if (new Set(sites.map(site => site.id)).size !== sites.length || sites.some(site => !area(site.neighbourhoodId))) {
    context.addIssue({ code: 'custom', path: ['sites'], message: 'Site IDs must be unique and inside Toronto' })
  }
})
export type Setup = z.infer<typeof setupSchema>
export type Place = Setup['sites'][number]
export type Vehicle = Setup['vans'][number]
export type Food = Setup['food'][number]

export const area = (id: number) => neighbourhoods.find(item => item.id === id)
/** The city's low-income share for a neighbourhood, in percent. */
export const cityShare = (id: number) => Math.round((area(id)?.lowIncomeShare ?? 0) * 1000) / 10

export const newVan = (): Vehicle => ({ capacity: 300, out: p.start, back: p.end, perKm: 0.64, perHour: 28 })
export const newFood = (): Food => ({ meals: null, readyAt: p.start, useBy: p.end })
export const newSetup = (): Setup => ({
  kind: 'foodequity-own-day', format: 1, depot: [...p.depot], sites: [], vans: [newVan()], food: [newFood()], pace: newPace(),
})

export const nameKey = (name: string) => name.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()

/** The name itself, or with the next free number when another site already uses it. */
export function freeName(name: string, taken: string[]) {
  const used = new Set(taken.map(nameKey))
  let free = name
  for (let count = 2; used.has(nameKey(free)); count++) free = `${name.slice(0, limits.name - 4)} ${count}`
  return free
}

export function newPlace(setup: Setup, neighbourhoodId: number, point: Point): Place {
  const next = Math.max(0, ...setup.sites.map(site => Number(site.id.slice(6)))) + 1
  return {
    id: `place-${next}`, name: freeName(area(neighbourhoodId)!.name, setup.sites.map(site => site.name)), neighbourhoodId, point,
    meals: null, opens: 540, closes: 720, lowIncome: cityShare(neighbourhoodId),
  }
}

export type Part = 'sites' | 'vans' | 'food'
/** Something to fix before the day can start. `at` is the row and `field` the box. */
export type Stop = { code: 'no-sites' | 'no-need' | 'no-food' | 'blank' | 'order' | 'same-name'; part: Part; at?: number; field?: string }
/** The day can start, but some people will go without for this reason. */
export type Warning =
  | { code: 'closed' | 'expired' | 'loads'; sites: Place[] }
  | { code: 'food' | 'vans'; most: number }
  | { code: 'unused'; at: number }

/** Every box that is empty, impossible or doubled. */
export function findStops({ sites, vans, food, pace }: Setup): Stop[] {
  const stops: Stop[] = []
  const check = <T extends object>(part: Part, rows: T[], fields: (keyof T & string)[], [from, to]: [keyof T & string, keyof T & string], positive?: keyof T & string) =>
    rows.forEach((row, at) => {
      for (const field of fields) if (row[field] === null || (field === positive && !row[field])) stops.push({ code: 'blank', part, at, field })
      const [start, end] = [row[from], row[to]] as (number | null)[]
      if (start !== null && end !== null && start >= end) stops.push({ code: 'order', part, at, field: to })
    })
  if (!sites.length) stops.push({ code: 'no-sites', part: 'sites' })
  check('sites', sites, ['meals', 'opens', 'closes', 'lowIncome'], ['opens', 'closes'])
  const names = sites.map(site => nameKey(site.name))
  names.forEach((name, at) => {
    if (!name) stops.push({ code: 'blank', part: 'sites', at, field: 'name' })
    else if (names.indexOf(name) < at) stops.push({ code: 'same-name', part: 'sites', at, field: 'name' })
  })
  if (sites.length && sites.every(site => site.meals === 0)) stops.push({ code: 'no-need', part: 'sites' })
  check('vans', vans, ['capacity', 'out', 'back', 'perKm', 'perHour'], ['out', 'back'], 'capacity')
  for (const field of ['stay', 'speed'] as const) if (pace[field] === null) stops.push({ code: 'blank', part: 'vans', field })
  if (!food.length) stops.push({ code: 'no-food', part: 'food' })
  check('food', food, ['meals', 'readyAt', 'useBy'], ['readyAt', 'useBy'], 'meals')
  return stops
}

/** People to feed, meals on hand and what the vans take in one go, counting only the boxes filled in so far. */
export function totals({ sites, vans, food }: Setup) {
  const sum = (values: (number | null)[]) => values.reduce<number>((all, value) => all + (value ?? 0), 0)
  return { need: sum(sites.map(site => site.meals)), food: sum(food.map(item => item.meals)), load: sum(vans.map(van => van.capacity)) }
}

/** Turns a finished form into a day the engine can plan. `day` and `carried` continue from an earlier day. */
export function ownWorld(setup: Setup, day = 1, carried: Record<string, Demand> = {}, rule?: Options): World {
  if (findStops(setup).length) throw new Error('The day is not ready yet.')
  const hours: [number, number] = [Math.min(...setup.vans.map(van => van.out!)), Math.max(...setup.vans.map(van => van.back!))]
  // Ties go by name, so the same list gives the same day whatever order its rows are in.
  const named = [...setup.sites].sort((a, b) => nameKey(a.name) < nameKey(b.name) ? -1 : 1)
  const around = [...named].sort((a, b) => bearing(setup.depot, a.point) - bearing(setup.depot, b.point))
  const sites = setup.sites.map((site): Site => {
    const lowIncome = Math.round(site.meals! * site.lowIncome! / 100)
    return {
      id: site.id, name: site.name.trim(), neighbourhoodId: site.neighbourhoodId, point: site.point, open: [site.opens!, site.closes!],
      requests: { lowIncome, other: site.meals! - lowIncome }, carriedOver: carried[site.id] ?? zero(),
      morningVan: `van-${Math.floor(around.indexOf(site) * setup.vans.length / setup.sites.length) + 1}`, morningOrder: 0,
      rank: named.indexOf(site), lowIncomePercent: site.lowIncome!,
    }
  })
  orderMorning([...sites].sort(bySite), setup.vans.length, setup.depot)
  return worldSchema.parse({
    seed: 0, day, now: hours[0], depot: { id: 'depot', name: 'Depot', point: setup.depot }, sites,
    vans: setup.vans.map((van, index) => ({ id: `van-${index + 1}`, capacity: van.capacity, shift: [van.out, van.back], costPerKm: van.perKm, costPerHour: van.perHour })),
    stock: setup.food.map((item, index) => ({ id: `batch-${index + 1}`, meals: item.meals, readyAt: item.readyAt, useBy: item.useBy })),
    backup: false, own: { hours, pace: { service: setup.pace.stay!, speedKph: setup.pace.speed! }, ...(rule ? { rule } : {}) },
  })
}

/** Problems anyone can see before planning: sites no van can serve, food nobody can use, and too little of either. */
export function findWarnings(setup: Setup): Warning[] {
  const world = ownWorld(setup)
  const { depot, sites, stock, vans } = world
  /** The vans that can leave with a load that is ready at `ready` and still good at `useBy`, and be home in time. */
  const serving = (site: Site, ready: number, useBy: number) => vans.filter(van => {
    const drive = travelTime(distance(depot.point, site.point), world)
    const arrive = Math.max(site.open[0], Math.max(van.shift[0], ready) + p.loading + drive)
    return arrive <= Math.min(site.open[1], useBy) && arrive + setup.pace.stay! + drive <= van.shift[1]
  })
  const reaches = (...load: Parameters<typeof serving>) => serving(...load).length > 0
  const asking = setup.sites.map((place, index) => ({ place, site: sites[index] })).filter(({ place }) => place.meals)
  const closed = asking.filter(({ site }) => !reaches(site, 0, Infinity))
  const expired = asking.filter(item => !closed.includes(item) && !stock.some(lot => reaches(item.site, lot.readyAt, lot.useBy)))
  const reachable = asking.filter(item => !closed.includes(item) && !expired.includes(item))
  const heavy = reachable.filter(({ place, site }) => place.meals! > 2 * serving(site, 0, Infinity).reduce((sum, van) => sum + van.capacity, 0))
  const unused = stock.flatMap((lot, at) => reachable.length && !reachable.some(({ site }) => reaches(site, lot.readyAt, lot.useBy)) ? [at] : [])
  const { need, food, load } = totals(setup)
  return [
    ...(closed.length ? [{ code: 'closed' as const, sites: closed.map(({ place }) => place) }] : []),
    ...(expired.length ? [{ code: 'expired' as const, sites: expired.map(({ place }) => place) }] : []),
    ...(heavy.length ? [{ code: 'loads' as const, sites: heavy.map(({ place }) => place) }] : []),
    ...unused.map(at => ({ code: 'unused' as const, at })),
    ...(food < need ? [{ code: 'food' as const, most: food }] : []),
    ...(load * 2 < Math.min(need, food) ? [{ code: 'vans' as const, most: load * 2 }] : []),
  ]
}
