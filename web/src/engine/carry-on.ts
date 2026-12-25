import { dayEnd, paceOf } from './hours'
import type { Cargo, Effect, Leg, Point, Portion, Receipt, Stop, Trip, Unmet, World } from './model'
import { parameters as p } from './parameters'
import { availableAt, closureDelay, distance, travelTime } from './world'

export type Road = {
  world: World
  receipts: Receipt[]
  /** What had been reported until now, and with the latest report. */
  before: Effect[]; effects: Effect[]
  /** Where each van is. */
  at: Record<string, Point>
  /** The trip each van is on, with the stops it still has to make. One without stops is a van on its way home. */
  out: Trip[]
  /** Meals on those vans that no stop is waiting for. */
  spare: Cargo[]
  /** Trips that have not left the depot. */
  planned: Trip[]
  /** A van whose drop was confirmed late, and when it can leave that site. */
  leaves?: { vanId: string; at: number }
}

/**
 * Carries trips on after a change and applies only what the change itself causes. Each trip lists the stops still to
 * make, and comes back as it looks from here: where the van is, what it still has to drive and what that costs.
 *
 * Vans keep their stops, order and loads. Nothing is reassigned, reloaded or shared again.
 * - Breakdown: the van stops where it is until it is repaired, or for the rest of the day.
 * - Delay: the van does the same work later.
 * - Road closure: the detour delays that stop and every later stop on the same van.
 * - More guests: loads stay the same, so the extra guests wait.
 * - Donation: no van is due to collect the new meals, so nobody receives them.
 *
 * A driver skips a stop that has closed, whose meals have expired, or that would overrun the shift.
 * A van reloads only once it is back at the depot. One that waits for a confirmation leaves now at the earliest.
 *
 * Every van that is out has one trip, and all that is on board and not dropped off is back at the depot when that trip
 * ends. Until then no other van can load it. The snapshot for a new plan and the forecast without one both come from here,
 * so they agree on where the vans and the food are.
 */
export function carryOn({ world, receipts, before, effects, at, out, spare, planned, leaves }: Road) {
  const { now, depot } = world
  const { service } = paceOf(world)
  const causes = new Map<string, Unmet['code']>()
  const vans = new Map(world.vans.map(van => {
    const [known, free] = [before, effects].map(reported => availableAt(van, reported, now))
    // Vans that nothing holds up keep their planned times.
    const stopped = free > known || free >= 1440
    return [van.id, { van, stopped, free, wasOut: known >= 1440, clock: stopped || known >= 1440 ? free : now }]
  }))

  /** Makes the stops that can still be made and comes home. `onHand` says which of the meals are there. */
  function drive(trip: Trip, origin: { point: Point; start: number; loadAt: number; depart: number; leave: number; due?: number },
    onHand = (portions: Portion[]) => portions) {
    const { van, stopped, free } = vans.get(trip.vanId)!
    const { start, loadAt, depart } = origin
    const legs: Leg[] = []
    const stops: Stop[] = []
    let { point, leave: clock, due } = origin
    let km = 0
    for (const stop of trip.stops) {
      const site = world.sites.find(item => item.id === stop.siteId)!
      const length = distance(point, site.point)
      const ready = due ?? clock + travelTime(length, world) + closureDelay(effects, site.id, clock)
      due = undefined
      const arrive = Math.max(ready, site.open[0])
      const back = travelTime(distance(site.point, depot.point), world)
      const fresh = stop.portions.filter(portion => world.stock.find(batch => batch.id === portion.batchId)!.useBy >= arrive)
      if (fresh.length < stop.portions.length) causes.set(site.id, 'expiry')
      if (arrive > site.open[1] || arrive + service + back > van.shift[1]) {
        causes.set(site.id, stopped && free >= dayEnd(world) ? 'vehicle' : 'window')
        continue
      }
      const portions = onHand(fresh)
      if (sum(portions) < sum(fresh)) causes.set(site.id, 'stock-timing')
      if (!portions.length) continue
      legs.push({ from: point, to: site.point, depart: clock, arrive: ready })
      stops.push({ ...stop, ready, arrive, portions })
      km += length
      clock = arrive + service
      point = site.point
    }
    const length = distance(point, depot.point)
    // Without any stop to make, the road ahead already led home.
    const returnAt = !trip.stops.length && due !== undefined ? due : clock + travelTime(length, world)
    legs.push({ from: point, to: depot.point, depart: clock, arrive: returnAt })
    km += length
    // A van that cannot get home today stands still, and nobody counts its hours.
    const cost = returnAt >= 1440 ? 0 : km * van.costPerKm + (returnAt - start) / 60 * van.costPerHour
    return { ...trip, anchor: origin.point, start, loadAt, depart, stops, legs, returnAt, km, cost }
  }

  const underway: Trip[] = []
  const homeward: Trip[] = []
  const holds: (Cargo & { until: number })[] = []
  /** What is left of each batch at the depot, or comes back to it. */
  const stock = new Map(world.stock.map(batch => [batch.id, batch.meals]))
  const take = ({ batchId, meals }: { batchId: string; meals: number }) => stock.set(batchId, stock.get(batchId)! - meals)
  for (const { portions } of receipts) portions.forEach(take)

  for (const trip of out) {
    const state = vans.get(trip.vanId)!
    const next = trip.stops.at(0)
    /** The road this van is on, or takes next. */
    const leg = next ? trip.legs.findLast(leg => leg.arrive <= next.arrive)! : trip.legs.at(-1)!
    const from = leaves?.vanId === trip.vanId ? leaves.at : leg.depart
    let leave = state.clock
    let due: number
    // A van that is already driving, or waiting outside, is only held up while it is stopped.
    if (from <= now) due = Math.max(leg.arrive, now) + leave - now
    else {
      // A repair can be done sooner than the drop where the van broke down. That drop still takes its time.
      const served = Math.max(0, ...receipts.flatMap(({ vanId, at }) => vanId === trip.vanId && at >= trip.depart ? [at + service] : []))
      leave = Math.max(leave, state.wasOut ? served : from)
      due = leave + leg.arrive - leg.depart
      if (next) {
        // This van stands still. When it moves on at another time, or a road closed since, it can take another way.
        const [was, is] = [closureDelay(before, next.siteId, leg.depart), closureDelay(effects, next.siteId, leave)]
        const length = distance(at[trip.vanId], world.sites.find(({ id }) => id === next.siteId)!.point)
        // Next door there is no road to see. A van that is not busy with a drop and has no detour ahead is outside already.
        const outside = !length && leg.arrive === leg.depart && served <= now && leaves?.vanId !== trip.vanId
        if (!outside && was !== is) due = leave + travelTime(length, world) + is
      }
    }
    const rest = drive(trip, { point: at[trip.vanId], start: now, loadAt: trip.loadAt, depart: trip.depart, leave, due })
    if (rest.stops.length) underway.push(rest)
    else homeward.push(rest)
    state.clock = rest.returnAt
    const aboard = new Map<string, number>()
    const count = (portions: { batchId: string; meals: number }[], sign: 1 | -1) => {
      for (const { batchId, meals } of portions) aboard.set(batchId, (aboard.get(batchId) ?? 0) + sign * meals)
    }
    count(spare.filter(({ vanId }) => vanId === trip.vanId), 1)
    for (const stop of trip.stops) count(stop.portions, 1)
    for (const stop of rest.stops) { count(stop.portions, -1); stop.portions.forEach(take) }
    for (const [batchId, meals] of aboard) if (meals) holds.push({ vanId: trip.vanId, batchId, meals, until: rest.returnAt })
  }

  /** When a trip that has not left can load, and leave. */
  const loading = (trip: Trip) => {
    const start = Math.max(trip.start, vans.get(trip.vanId)!.clock)
    // A van that is being loaded goes on with it.
    if (start <= now && trip.loadAt <= now && now < trip.depart) return { start, loadAt: trip.loadAt, depart: trip.depart }
    const loadAt = Math.max(trip.loadAt, start)
    return { start, loadAt, depart: loadAt + p.loading }
  }
  const later = new Map<Trip, Trip>()
  for (let waiting = [...planned]; waiting.length;) {
    // Vans load in the order they are at the depot, because one can take what another was going to.
    const [{ trip, times }] = waiting.filter((trip, index) => waiting.findIndex(({ vanId }) => vanId === trip.vanId) === index)
      .map(trip => ({ trip, times: loading(trip) })).sort((a, b) => a.times.loadAt - b.times.loadAt)
    waiting = waiting.filter(other => other !== trip)
    const rest = drive(trip, { ...times, point: depot.point, leave: times.depart }, portions => portions.flatMap(portion => {
      const away = holds.filter(hold => hold.batchId === portion.batchId && hold.until > times.loadAt)
      const meals = Math.min(portion.meals, stock.get(portion.batchId)! - sum(away))
      if (meals <= 0) return []
      take({ ...portion, meals })
      return [{ ...portion, meals }]
    }))
    // A van with nothing to bring stays at the depot.
    if (!rest.stops.length) continue
    vans.get(trip.vanId)!.clock = rest.returnAt
    later.set(trip, rest)
  }
  return { underway, homeward, holds, planned: planned.flatMap(trip => later.get(trip) ?? []), causes }
}

const sum = (list: { meals: number }[]) => list.reduce((all, { meals }) => all + meals, 0)
