import { dayEnd, paceOf } from './hours'
import type { Effect, Leg, Point, Stop, Trip, Unmet, World } from './model'
import { parameters as p } from './parameters'
import { availableAt, closureDelay, distance, travelTime } from './world'

export type Road = {
  world: World
  /** What had been reported until now, and with the latest report. */
  before: Effect[]; effects: Effect[]
  /** Where each van is. */
  at: Record<string, Point>
  /** Whether a trip has left the depot. */
  left: (trip: Trip) => boolean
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
 */
export function carryOn(trips: Trip[], { world, before, effects, at, left, leaves }: Road) {
  const { now, depot } = world
  const { service } = paceOf(world)
  const causes = new Map<string, Unmet['code']>()
  const carried = new Map<Trip, { trip: Trip; underway: boolean }>()

  for (const van of world.vans) {
    const free = availableAt(van, effects, now)
    // Vans that nothing holds up keep their planned times.
    const stopped = free > availableAt(van, before, now) || free >= 1440
    let clock = stopped ? free : now
    let home = false
    // A trip without stops is a van on its way home. Its next load starts from there.
    let homeward: Trip | undefined
    for (const trip of trips) {
      if (trip.vanId !== van.id) continue
      const underway = left(trip)
      const next = trip.stops.at(0)
      if (underway && !next && trip.returnAt <= now) continue
      const here = home ? depot.point : at[van.id] ?? depot.point
      const legs: Leg[] = []
      const stops: Stop[] = []
      let { loadAt, depart } = trip
      let start = homeward ? clock : Math.max(trip.start, clock)
      let point = here
      let km = 0
      let due: number | undefined
      if (underway) {
        // The road this van is on, or takes next.
        const leg = next ? trip.legs.findLast(leg => leg.arrive <= next.arrive)! : trip.legs.at(-1)!
        const from = leaves?.vanId === van.id ? leaves.at : leg.depart
        start = now
        // A van that is already driving, or waiting outside, is only held up while it is stopped.
        if (from <= now) due = Math.max(leg.arrive, now) + clock - now
        else {
          clock = Math.max(clock, from)
          const detour = (known: Effect[], time: number) => next ? closureDelay(known, next.siteId, time) : 0
          due = clock + leg.arrive - leg.depart - detour(before, leg.depart) + detour(effects, clock)
        }
      } else {
        const length = distance(here, depot.point)
        const atDepot = start + travelTime(length, world)
        if (length) legs.push({ from: here, to: depot.point, depart: start, arrive: atDepot })
        // A van that is being loaded goes on with it.
        if (length || start > now || loadAt > now || depart <= now) {
          loadAt = Math.max(loadAt, atDepot)
          depart = loadAt + p.loading
        }
        km = length
        point = depot.point
      }
      const idle = clock
      if (!underway) clock = depart
      for (const stop of trip.stops) {
        const site = world.sites.find(item => item.id === stop.siteId)!
        const length = distance(point, site.point)
        const ready = due ?? clock + travelTime(length, world) + closureDelay(effects, site.id, clock)
        due = undefined
        const arrive = Math.max(ready, site.open[0])
        const back = travelTime(distance(site.point, depot.point), world)
        const portions = stop.portions.filter(portion =>
          world.stock.find(batch => batch.id === portion.batchId)!.useBy >= arrive)
        if (portions.length < stop.portions.length) causes.set(site.id, 'expiry')
        if (arrive > site.open[1] || arrive + service + back > van.shift[1]) {
          causes.set(site.id, stopped && free >= dayEnd(world) ? 'vehicle' : 'window')
        } else if (portions.length) {
          legs.push({ from: point, to: site.point, depart: clock, arrive: ready })
          stops.push({ ...stop, ready, arrive, portions })
          km += length
          clock = arrive + service
          point = site.point
        }
      }
      // Nothing left worth loading. The van is still wherever it was.
      if (!stops.length && !underway) { clock = idle; continue }
      if (homeward) carried.delete(homeward)
      const length = distance(point, depot.point)
      const returnAt = next ? clock + travelTime(length, world) : due!
      legs.push({ from: point, to: depot.point, depart: clock, arrive: returnAt })
      km += length
      if (next) { clock = returnAt; home = true } else homeward = trip
      // A van that cannot get home today has no trip to show.
      if (returnAt <= 1440) {
        carried.set(trip, { underway, trip: { ...trip, anchor: here, start, loadAt, depart, stops, legs, returnAt, km,
          cost: km * van.costPerKm + (returnAt - start) / 60 * van.costPerHour } })
      }
    }
  }
  return { carried: trips.flatMap(trip => carried.get(trip) ?? []), causes }
}
