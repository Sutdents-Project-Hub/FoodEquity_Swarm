import { evaluatePlan } from './coordinator'
import type { DayState } from './coordinator'
import { measure } from './metrics'
import { outstanding, total } from './model'
import type { Leg, Options, Plan, Snapshot, Stop, Trip, Unmet } from './model'
import { demoBudget, demoRule, parameters as p } from './parameters'
import { availableAt, closureDelay, distance, travelTime } from './world'

/** `before` is the plan in force when the latest setback was reported. `unchanged` carries it on regardless. */
export type Forecast = { current?: Plan; before?: Plan; unchanged?: Plan }

/** The rule last sent to review, or the demo's starting rule. */
export function currentRule({ commands, options }: DayState): Options {
  if (!commands.some(command => command.type === 'plan')) return demoRule
  const { policy, routing, welfareWeight } = options
  return { policy, routing, welfareWeight }
}

/** What Review starts from until the coordinator edits it. */
export function reviewOptions(day: DayState): Options {
  if (day.reviewTrace) return day.options
  return day.snapshot.effects.length ? { ...currentRule(day), dailyBudget: demoBudget } : currentRule(day)
}

function planInForce(day: DayState) {
  if (day.approved) return day.approved.plan
  // Review's first draft ignores the spending limit, so Today and Review show the same replanned routes.
  if (day.proposal && day.reviewTrace) return day.reviewTrace.plans[0]
  return evaluatePlan(day.snapshot, currentRule(day)).proposal?.plan
}

/** `previous` is the day just before its latest setback. */
export function forecastDay(day: DayState, previous?: DayState): Forecast {
  const current = planInForce(day)
  if (day.approved || !previous || !day.snapshot.effects.length) return { current }
  const before = planInForce(previous)
  return { current, before, unchanged: before && carryOn(before, previous, day.snapshot) }
}

/**
 * Carry on with a plan after a setback and apply only what the setback itself causes.
 *
 * Vans keep their stops, order and loads. Nothing is reassigned, reloaded or shared again.
 * - Breakdown: the van stops until it is repaired, or for the rest of the day.
 * - Delay: the van does the same work later.
 * - Road closure: the detour delays that stop and every later stop on the same van.
 * - More guests: loads stay the same, so the extra guests wait.
 * - Donation: no van is due to collect the new meals, so nobody receives them.
 *
 * A driver skips a stop that has closed, whose meals have expired, or that would overrun the shift.
 */
export function carryOn(plan: Plan, previous: DayState, snapshot: Snapshot): Plan {
  const { world, effects, receipts, anchors } = snapshot
  const { now } = world
  const { change } = effects.at(-1)!
  const dispatched = previous.approved?.plan === plan ? previous.approved.taskId : undefined
  const served = new Set(receipts.filter(receipt => receipt.taskId === dispatched).map(receipt => receipt.stopId))
  const missed = new Map<string, Unmet['code']>()

  const carried = new Map<Trip, Trip>()

  for (const van of world.vans) {
    const stopped = 'vanId' in change && change.vanId === van.id
    const free = stopped ? availableAt(van, effects, now) : now
    let clock = free
    for (const trip of plan.trips.filter(item => item.vanId === van.id)) {
      const remaining = trip.stops.filter(stop => !served.has(stop.id))
      if (!remaining.length) {
        clock = Math.max(clock, trip.returnAt)
        continue
      }
      const underway = dispatched !== undefined && trip.depart <= now
      const start = underway ? now : Math.max(trip.start, clock)
      const legs: Leg[] = []
      const stops: Stop[] = []
      let { loadAt, depart } = trip
      let point = world.depot.point
      let km = 0
      let due: number | undefined
      if (underway) {
        const index = trip.stops.indexOf(remaining[0])
        const leaves = index ? trip.stops[index - 1].arrive + p.service : trip.depart
        clock = Math.max(clock, leaves)
        point = anchors[van.id]?.point ?? point
        // A van already driving there, or waiting outside, is only held up while it is stopped.
        if (leaves <= now) due = Math.max(remaining[0].ready, now) + clock - now
      } else {
        km = distance(trip.anchor, point)
        const atDepot = start + travelTime(km)
        if (km) legs.push({ from: trip.anchor, to: point, depart: start, arrive: atDepot })
        loadAt = Math.max(loadAt, atDepot)
        depart = loadAt + p.loading
        clock = depart
      }
      for (const stop of remaining) {
        const site = world.sites.find(item => item.id === stop.siteId)!
        const length = distance(point, site.point)
        const ready = due ?? clock + travelTime(length) + closureDelay(effects, site.id, clock)
        due = undefined
        const arrive = Math.max(ready, site.open[0])
        const back = travelTime(distance(site.point, world.depot.point))
        const portions = stop.portions.filter(portion =>
          world.stock.find(batch => batch.id === portion.batchId)!.useBy >= arrive)
        if (portions.length < stop.portions.length) missed.set(site.id, 'expiry')
        if (arrive > site.open[1] || arrive + p.service + back > van.shift[1]) missed.set(site.id, free < p.end ? 'window' : 'vehicle')
        else if (portions.length) {
          legs.push({ from: point, to: site.point, depart: clock, arrive: ready })
          stops.push({ ...stop, ready, arrive, portions })
          km += length
          clock = arrive + p.service
          point = site.point
        }
      }
      if (!stops.length) continue
      const length = distance(point, world.depot.point)
      const returnAt = clock + travelTime(length)
      legs.push({ from: point, to: world.depot.point, depart: clock, arrive: returnAt })
      km += length
      clock = returnAt
      carried.set(trip, { ...trip, start, loadAt, depart, stops, legs, returnAt, km,
        cost: km * van.costPerKm + (returnAt - start) / 60 * van.costPerHour })
    }
  }
  const trips = plan.trips.flatMap(trip => carried.get(trip) ?? [])

  const unmet = world.sites.flatMap<Unmet>(site => {
    const need = outstanding(site, receipts)
    const left = { ...need }
    for (const stop of trips.flatMap(trip => trip.stops)) {
      if (stop.siteId === site.id) for (const { group, meals } of stop.portions) left[group] -= meals
    }
    if (!total(left)) return []
    const known = plan.unmet.find(entry => entry.siteId === site.id)
    const grew = change.type === 'surge' && change.siteId === site.id
    return [{
      siteId: site.id, ...left, code: missed.get(site.id) ?? (grew ? 'unplanned' : known?.code ?? 'share'),
      reason: 'The earlier plan carried on after the setback.',
      details: {
        requested: total(need), planned: total(need) - total(left), target: total(plan.targets[site.id]),
        opensAt: site.open[0], closesAt: site.open[1], dailyBudget: plan.options.dailyBudget,
        availableMeals: known?.details.availableMeals ?? plan.metrics.stock,
      },
    }]
  })
  return { ...plan, trips, unmet, metrics: measure(snapshot, trips, p.end) }
}
