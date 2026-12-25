import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { comparePolicies, startDay } from '../src/engine/coordinator'
import type { Plan, World } from '../src/engine/model'
import { findStops, newPlace, newSetup, newVan, ownWorld } from '../src/engine/own-day'
import type { Setup } from '../src/engine/own-day'
import { simulatedRoutes } from '../src/engine/routing'
import { neighbourhoods, random } from '../src/engine/world'

/**
 * Checks the routes of small days against every route there is. It shares no planning, driving or review code with the
 * engine: distances, arrival times and limits are worked out again here from the form.
 */
export const resultsPath = fileURLToPath(new URL('../bench/results/own-day-best.json', import.meta.url))
export const firstDays = 20
const days = 1200

const loading = 5
const detour = 1.28
type Spot = readonly number[]
function kilometres(a: Spot, b: Spot) {
  const radians = Math.PI / 180
  return Math.hypot((a[0] - b[0]) * radians * Math.cos((a[1] + b[1]) * radians / 2), (a[1] - b[1]) * radians) * 6371 * detour
}

/** One van, 1 to 4 sites and 1 to 3 batches of food. Hours, freshness, room and food are often too tight for everything. */
function smallSetup(seed: number): Setup {
  const next = random(seed)
  const int = (low: number, high: number) => low + Math.floor(next() * (high - low + 1))
  const pick = <T>(list: T[]) => list[int(0, list.length - 1)]
  const setup = newSetup()
  if (seed % 2) {
    for (let count = int(1, 4); count; count--) {
      const { id, point } = pick(neighbourhoods)
      const opens = 480 + 15 * int(0, 18)
      setup.sites.push({ ...newPlace(setup, id, point), name: `Site ${count}`, meals: pick([int(1, 30), int(20, 120), int(60, 200)]), opens, closes: opens + 15 * int(1, 14), lowIncome: pick([0, 25, 50, 100]) })
    }
    setup.vans = [{ ...newVan(), capacity: pick([30, 60, 100, 200]), back: 600 + 30 * int(0, 9) }]
    const need = setup.sites.reduce((sum, site) => sum + site.meals!, 0)
    const batches = int(1, 3)
    const meals = Math.max(1, Math.round(need * pick([.3, .6, 1]) / batches))
    setup.food = Array.from({ length: batches }, () => {
      const readyAt = 480 + 15 * int(0, 12)
      return { meals, readyAt, useBy: readyAt + 15 * int(2, 16) }
    })
    return setup
  }
  // Every second day has food that comes in late and keeps for minutes, next to sites that close or open around that time.
  // Then a site may need two visits with different food, and what one trip leaves behind decides what the other can do.
  const late = 540 + 15 * int(0, 8)
  const near = [...neighbourhoods].sort((a, b) => kilometres(a.point, setup.depot) - kilometres(b.point, setup.depot)).slice(0, 20)
  for (let count = int(2, 4); count; count--) {
    const { id, point } = pick(near)
    const opens = pick([480, 480, late, late + 5 * int(2, 9)])
    setup.sites.push({ ...newPlace(setup, id, point), name: `Site ${count}`, meals: 10 * int(3, 12), opens, closes: opens === 480 ? late + 5 * int(0, 12) : opens + pick([2, 5, 15, 60]), lowIncome: pick([0, 25, 50, 100]) })
  }
  setup.vans = [{ ...newVan(), capacity: 20 * int(2, 6) }]
  setup.food = Array.from({ length: int(2, 3) }, (_, index) => index ? { meals: 10 * int(2, 9), readyAt: late, useBy: late + pick([20, 25, 40, 60]) }
    : { meals: 10 * int(3, 12), readyAt: 480, useBy: 840 })
  return setup
}

/** The largest flow from the first node to the last. */
function largestFlow(room: number[][]) {
  const end = room.length - 1
  let sum = 0
  for (;;) {
    const from: number[] = Array(room.length).fill(-1)
    from[0] = 0
    for (const queue = [0]; queue.length && from[end] < 0;) {
      const at = queue.shift()!
      for (let to = 0; to <= end; to++) if (from[to] < 0 && room[at][to] > 0) { from[to] = at; queue.push(to) }
    }
    if (from[end] < 0) return sum
    let part = Infinity
    for (let to = end; to; to = from[to]) part = Math.min(part, room[from[to]][to])
    for (let to = end; to; to = from[to]) { room[from[to]][to] -= part; room[to][from[to]] += part }
    sum += part
  }
}

/** The largest sum of shares, where each share counts towards some limits and none of the limits is exceeded. Simplex method. */
function largestSum(shares: number[][], limits: number[]) {
  const rows = limits.map((most, row) => [...shares.map(within => Number(within.includes(row))), ...limits.map((_, slack) => Number(slack === row)), most])
  const gain = [...shares.map(() => 1), ...limits.map(() => 0), 0]
  for (;;) {
    const enter = gain.findIndex((value, column) => column < gain.length - 1 && value > 1e-9)
    if (enter < 0) return -gain.at(-1)!
    let leave = -1
    for (const [row, values] of rows.entries()) {
      if (values[enter] > 1e-9 && (leave < 0 || values.at(-1)! / values[enter] < rows[leave].at(-1)! / rows[leave][enter] - 1e-12)) leave = row
    }
    const pivot = rows[leave][enter]
    rows[leave] = rows[leave].map(value => value / pivot)
    for (const values of [...rows.filter((_, row) => row !== leave), gain]) {
      const times = values[enter]
      if (times) rows[leave].forEach((value, column) => { values[column] -= times * value })
    }
  }
}

type Trip = { at: number; back: number; stops: { site: number; arrive: number }[] }

/**
 * No route brings more meals than this. Every order of stops, every pair of trips and every useful waiting time is tried.
 *
 * It is an upper bound. A plan that reaches it is proven to bring the most meals. The distance to it does not say how many
 * more meals were possible, because the best split over two trips may lie below it.
 */
export function ceiling(world: World) {
  const { sites, stock, vans: [van], depot } = world
  const { service, speedKph } = world.own!.pace!
  const minutes = (a: Spot, b: Spot) => Math.ceil(kilometres(a, b) / speedKph * 60)
  const needs = sites.map(site => site.requests.lowIncome + site.requests.other)
  const sum = (list: number[]) => list.reduce((a, b) => a + b, 0)
  const top = Math.min(sum(needs), sum(stock.map(lot => lot.meals)), 2 * van.capacity)
  const orders: number[][] = []
  const extend = (order: number[]) => sites.forEach((_, site) => {
    if (order.includes(site)) return
    orders.push([...order, site])
    extend([...order, site])
  })
  extend([])
  const drive = (order: number[], at: number): Trip | undefined => {
    const stops: Trip['stops'] = []
    let clock = at + loading
    let last: Spot = depot.point
    for (const site of order) {
      const { point, open } = sites[site]
      const arrive = Math.max(clock + minutes(last, point), open[0])
      if (arrive > open[1]) return undefined
      stops.push({ site, arrive })
      clock = arrive + service
      last = point
    }
    clock += minutes(last, depot.point)
    return clock > van.shift[1] ? undefined : { at, back: clock, stops }
  }
  let best = 0
  /**
   * The most that fixed trips can carry, or a little more. A site that is on both trips ties food, room and need together,
   * which a flow cannot hold at once, so each of the last two is left out in turn. When both answers beat what other trips
   * bring, all three count together. That sum may split a meal, so it is rounded down.
   */
  const limit = (trips: Trip[]) => {
    const stops = trips.flatMap(({ at, stops }, trip) => stops.map(stop => ({ ...stop, at, trip })))
    const flow = (groups: number[], group: (stop: typeof stops[number]) => number) => {
      const [firstStop, firstGroup] = [1 + stock.length, 1 + stock.length + stops.length]
      const end = firstGroup + groups.length
      const room = Array.from({ length: end + 1 }, () => Array<number>(end + 1).fill(0))
      stock.forEach((lot, index) => {
        room[0][1 + index] = lot.meals
        stops.forEach((stop, to) => { if (lot.readyAt <= stop.at && lot.useBy >= stop.arrive) room[1 + index][firstStop + to] = lot.meals })
      })
      stops.forEach((stop, index) => { room[firstStop + index][firstGroup + group(stop)] = Math.min(needs[stop.site], van.capacity) })
      groups.forEach((most, index) => { room[firstGroup + index][end] = most })
      return largestFlow(room)
    }
    const loose = Math.min(flow(trips.map(() => van.capacity), stop => stop.trip), flow(needs, stop => stop.site))
    if (loose <= best || trips.length < 2) return loose
    const shares = stops.flatMap(({ at, arrive, trip, site }) => stock.flatMap((lot, index) =>
      lot.readyAt <= at && lot.useBy >= arrive ? [[index, stock.length + trip, stock.length + trips.length + site]] : []))
    return Math.min(loose, Math.floor(largestSum(shares, [...stock.map(lot => lot.meals), ...trips.map(() => van.capacity), ...needs]) + 1e-6))
  }
  const starts = [...new Set([van.shift[0], ...stock.map(lot => Math.max(lot.readyAt, van.shift[0]))])]
  for (const order of orders) for (const start of starts) {
    const first = drive(order, start)
    if (!first) continue
    best = Math.max(best, limit([first]))
    for (const other of orders) for (const wait of starts) {
      if (best >= top) return top
      const second = drive(other, Math.max(first.back, wait))
      if (second) best = Math.max(best, limit([first, second]))
    }
  }
  return best
}

/** Everything a plan may not do, worked out from the form alone. */
export function brokenRules(world: World, plan: Plan) {
  const { sites, stock, vans, depot } = world
  const { service, speedKph } = world.own!.pace!
  const found: string[] = []
  const rule = (kept: boolean, name: string) => { if (!kept) found.push(name) }
  const used = new Map<string, number>()
  const add = (key: string, meals: number) => used.set(key, (used.get(key) ?? 0) + meals)
  for (const van of vans) {
    let clock = van.shift[0]
    const trips = plan.trips.filter(trip => trip.vanId === van.id)
    rule(trips.length <= 2, 'two trips')
    for (const trip of trips) {
      rule(trip.loadAt >= clock, 'home before loading')
      clock = trip.loadAt + loading
      let last: Spot = depot.point
      let load = 0
      for (const stop of trip.stops) {
        const site = sites.find(({ id }) => id === stop.siteId)!
        rule(stop.arrive >= Math.max(clock + Math.ceil(kilometres(last, site.point) / speedKph * 60), site.open[0]) && stop.arrive <= site.open[1], 'arrival')
        clock = stop.arrive + service
        last = site.point
        for (const { batchId, meals } of stop.portions) {
          const lot = stock.find(({ id }) => id === batchId)!
          rule(lot.readyAt <= trip.loadAt && lot.useBy >= stop.arrive, 'fresh food')
          add(batchId, meals)
          add(stop.siteId, meals)
          load += meals
        }
      }
      rule(load <= van.capacity, 'room on board')
      clock += Math.ceil(kilometres(last, depot.point) / speedKph * 60)
      rule(clock <= van.shift[1], 'home in time')
    }
  }
  for (const lot of stock) rule((used.get(lot.id) ?? 0) <= lot.meals, 'food in stock')
  for (const site of sites) rule((used.get(site.id) ?? 0) <= site.requests.lowIncome + site.requests.other, 'no more than asked')
  return found
}

export function check(count: number) {
  const result = { days: 0,
    /** Left out, because no route can bring a single meal there. */
    daysWithoutRoute: 0, plans: 0, brokenRules: 0, atTheLimit: 0, belowTheLimit: [] as { seed: number; policy: string; routing: string; meals: number; limit: number }[], meals: 0, daysShortOfSomething: 0,
    /** The simpler routes of the simulated days on the same lists, to show that these days are not easy. */
    basicRoutesAtTheLimit: 0 }
  for (let seed = 1; result.days < count; seed++) {
    const setup = smallSetup(seed)
    if (findStops(setup).length) continue
    const day = startDay(ownWorld(setup))
    const { world } = day.snapshot
    const limit = ceiling(world)
    if (!limit) { result.daysWithoutRoute++; continue }
    result.days++
    if (limit < setup.sites.reduce((sum, site) => sum + site.meals!, 0)) result.daysShortOfSomething++
    for (const routing of ['swarm', 'central'] as const) for (const { policy, plan } of comparePolicies(day, routing)) {
      const meals = plan?.metrics.onTime ?? 0
      result.plans++
      result.meals += meals
      if (simulatedRoutes(day.snapshot, { policy, routing, welfareWeight: 2.4 }).metrics.onTime === limit) result.basicRoutesAtTheLimit++
      if (plan) result.brokenRules += brokenRules(world, plan).length
      if (meals === limit) result.atTheLimit++
      else result.belowTheLimit.push({ seed, policy, routing, meals, limit })
    }
  }
  return result
}

function run() {
  const count = Number(process.argv[2] ?? days)
  if (!Number.isInteger(count) || count < firstDays) throw new Error(`Usage: node --import tsx scripts/own-day-best.ts [days, at least ${firstDays}]`)
  const began = performance.now()
  const result = check(count)
  writeFileSync(resultsPath, `${JSON.stringify({ ...result, firstDays: check(firstDays) }, null, 2)}\n`)
  console.log(`${result.plans} plans in ${((performance.now() - began) / 1000).toFixed(0)} seconds: ${result.atTheLimit} bring as many meals as any route could, ${result.belowTheLimit.length} stay below the upper bound. The basic routes reach it ${result.basicRoutesAtTheLimit} times. Broken rules: ${result.brokenRules}.`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) run()
