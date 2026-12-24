import { dispatch, evaluatePlan, handover, liveMetrics, nextStop, sessionSchema, startDay } from './coordinator'
import type { DayState, Handover } from './coordinator'
import { dayEnd, paceOf } from './hours'
import { measure } from './metrics'
import { outstanding, total, zero } from './model'
import type { Leg, Options, Plan, Snapshot, Stop, Trip, Unmet } from './model'
import { demoBudget, demoRule, parameters as p } from './parameters'
import { availableAt, closureDelay, distance, loadsLeft, travelTime } from './world'

/**
 * Where the day stands.
 * - `estimate`: nothing reviewed yet. - `reviewed`: a plan waits for approval. - `returned`: no plan passed review.
 * - `approved`: vans follow a plan. - `lapsed`: a late receipt ended the plan, or a draft went out of date.
 * - `closed`: the day is over.
 */
export type Stage = 'estimate' | 'reviewed' | 'returned' | 'approved' | 'lapsed' | 'closed'

export type Forecast = {
  stage: Stage
  /** What stopped the last review: its spending limit, no van that can reach anyone, or vans that have made all their trips. */
  blocked?: 'limit' | 'vans' | 'trips'
  /** `before` is the plan in force when the latest setback was reported. `unchanged` carries it on regardless. */
  current?: Plan; before?: Plan; unchanged?: Plan
  /** Meals each van can still hand over at its next stop. */
  handovers: Record<string, { meals: number; portions: Handover['portions']; blocked?: Handover['blocked'] }>
}

/** A day with the moments just before and just after its latest setback. */
export type Timeline = { day: DayState; previous?: DayState; struck?: DayState }

/** Runs one command. Live use and replay share it, so a refused report can never become the setback to compare with. */
export function step({ day, previous, struck }: Timeline, command: unknown): Timeline {
  const next = dispatch(day, command)
  const outcome = next.events.at(-1)?.type
  if (outcome === 'disruption-applied') {
    // A report for a later minute moved the clock first, and the day before it is the day at that minute.
    const minutes = next.snapshot.world.now - day.snapshot.world.now
    return { day: next, previous: minutes ? dispatch(day, { type: 'advance', minutes }) : day, struck: next }
  }
  return outcome === 'day-started' ? { day: next } : { day: next, previous, struck }
}

export function replay(input: unknown): Timeline {
  const { world, commands } = sessionSchema.parse(input)
  return commands.reduce<Timeline>(step, { day: startDay(world) })
}

/** The rule in force, or the one last sent to review, or the one this day started with. */
export function currentRule({ snapshot, commands, options, adopted }: DayState): Options {
  if (!adopted && !commands.some(command => command.type === 'plan')) return snapshot.world.own?.rule ?? demoRule
  const { policy, routing, welfareWeight } = adopted ?? options
  return { policy, routing, welfareWeight }
}

/** What Review starts from until the coordinator edits it. */
export function reviewOptions(day: DayState): Options {
  if (day.reviewTrace) return day.options
  const { effects, world } = day.snapshot
  // The low demo limit is there to show a returned plan. It has no place on a food bank's own day.
  const dailyBudget = day.adopted?.dailyBudget ?? (effects.length && !world.own ? demoBudget : undefined)
  return dailyBudget === undefined ? currentRule(day) : { ...currentRule(day), dailyBudget }
}

function planInForce(day: DayState) {
  if (day.approved) return standing(day)
  // Review's first draft ignores the spending limit, so Today and Review show the same replanned routes.
  if (day.proposal && day.reviewTrace) return day.reviewTrace.plans[0]
  const { proposal, plans } = evaluatePlan(day.snapshot, currentRule(day))
  // When no van can deliver, the honest forecast is that nobody else is served.
  return proposal?.plan ?? plans.find(plan => !plan.trips.length)
}

/** Why the last review ended without a plan to approve. */
function obstacle({ reviewTrace, events, snapshot }: DayState): Forecast['blocked'] {
  if (!reviewTrace || events.findLast(event => event.taskId === reviewTrace.taskId)?.type !== 'human-required') return undefined
  const [first] = reviewTrace.plans
  if (first.trips.length && first.options.dailyBudget !== undefined) return 'limit'
  const { world, effects, departed } = snapshot
  // A repair only helps when that van still has a trip left.
  const waiting = world.vans.some(van => loadsLeft(van, departed) && availableAt(van, effects, world.now) > world.now)
  return !waiting && first.unmet.some(entry => entry.code === 'trips') ? 'trips' : 'vans'
}

function stageOf(day: DayState): Stage {
  if (day.snapshot.world.now >= dayEnd(day.snapshot.world)) return 'closed'
  if (day.approved) return 'approved'
  if (day.proposal) return 'reviewed'
  if (obstacle(day)) return 'returned'
  const latest = day.events.findLast(event => ['dispatch-suspended', 'disruption-applied', 'day-started'].includes(event.type))
  return day.reviewTrace || latest?.type === 'dispatch-suspended' ? 'lapsed' : 'estimate'
}

export function forecastDay({ day, previous, struck }: Timeline): Forecast {
  const stage = stageOf(day)
  const handovers = Object.fromEntries(day.snapshot.world.vans.flatMap(van => {
    const stop = nextStop(day, van.id)
    if (!stop) return []
    const { portions, blocked } = handover(day.snapshot, van.id, stop)
    return [[van.id, { meals: portions.reduce((sum, portion) => sum + portion.meals, 0), portions, blocked }]]
  }))
  const status = { stage, blocked: obstacle(day), handovers }
  if (stage === 'closed') return { ...status, current: outcome(day) }
  const current = stage === 'returned' ? undefined : planInForce(day)
  if (stage === 'approved' || stage === 'lapsed' || !previous || !struck) return { ...status, current }
  const before = planInForce(previous)
  return { ...status, current, before, unchanged: before && carryOn(before, previous, struck) }
}

/** Counts what `trips` still deliver on top of the receipts, and who is left. */
function settle(plan: Plan, snapshot: Snapshot, trips: Trip[], causes: Map<string, Unmet['code']>): Plan {
  const { world, receipts } = snapshot
  const unmet = world.sites.flatMap<Unmet>(site => {
    const need = outstanding(site, receipts)
    const left = { ...need }
    for (const stop of trips.flatMap(trip => trip.stops)) {
      if (stop.siteId === site.id) for (const { group, meals } of stop.portions) left[group] -= meals
    }
    if (!total(left)) return []
    const known = plan.unmet.find(entry => entry.siteId === site.id)
    return [{
      siteId: site.id, ...left, code: causes.get(site.id) ?? known?.code ?? 'short',
      reason: 'Counted again from receipts and the stops still to come.',
      details: {
        requested: total(need), planned: total(need) - total(left), target: total(plan.targets[site.id] ?? zero()),
        opensAt: site.open[0], closesAt: site.open[1], dailyBudget: plan.options.dailyBudget,
        availableMeals: known?.details.availableMeals ?? plan.metrics.stock,
      },
    }]
  })
  return { ...plan, trips, unmet, metrics: measure(snapshot, trips, dayEnd(world)) }
}

/**
 * The approved plan as it stands: confirmed drops count as handed over, the others as planned.
 *
 * Trips keep their whole route and list only the stops still to confirm. A van that has arrived but not confirmed
 * counts as on schedule while the drop can still be confirmed. After that its remaining stops need a new plan.
 */
function standing({ approved, snapshot }: DayState): Plan {
  const { plan, taskId } = approved!
  const confirmed = new Set(snapshot.receipts.filter(receipt => receipt.taskId === taskId).map(receipt => receipt.stopId))
  const causes = new Map<string, Unmet['code']>()
  const held = new Set<string>()
  const trips = plan.trips.map(trip => ({ ...trip, stops: trip.stops.flatMap(stop => {
    if (confirmed.has(stop.id)) return []
    const { portions, blocked } = handover(snapshot, trip.vanId, stop)
    if (blocked && blocked !== 'expiry') held.add(trip.vanId)
    if (held.has(trip.vanId)) {
      causes.set(stop.siteId, 'unconfirmed')
      return []
    }
    if (portions.length < stop.portions.length) causes.set(stop.siteId, 'expiry')
    return portions.length ? [{ ...stop, portions }] : []
  }) }))
  return settle(plan, snapshot, trips, causes)
}

/** What really happened once the day is over. Only confirmed drops count. */
function outcome(day: DayState): Plan {
  const metrics = liveMetrics(day)
  const plan: Plan = day.approved?.plan ?? { options: currentRule(day), trips: [], unmet: [], targets: {}, operations: 0, trades: 0, bids: 0, metrics }
  const causes = new Map<string, Unmet['code']>(day.approved
    ? standing(day).unmet.flatMap(entry => entry.code === 'unconfirmed' ? [[entry.siteId, entry.code]] : [])
    : day.snapshot.world.sites.map(site => [site.id, 'unsent']))
  return { ...settle(plan, day.snapshot, [], causes), metrics }
}

/**
 * Carry on with a plan after a setback and apply only what the setback itself causes.
 *
 * Vans keep their stops, order and loads. Nothing is reassigned, reloaded or shared again.
 * - Breakdown: the van stops where it is until it is repaired, or for the rest of the day.
 * - Delay: the van does the same work later.
 * - Road closure: the detour delays that stop and every later stop on the same van.
 * - More guests: loads stay the same, so the extra guests wait.
 * - Donation: no van is due to collect the new meals, so nobody receives them.
 *
 * A driver skips a stop that has closed, whose meals have expired, or that would overrun the shift.
 * A van reloads only once it is back at the depot.
 */
function carryOn(plan: Plan, previous: DayState, { snapshot }: DayState): Plan {
  const { world, effects, anchors } = snapshot
  const { now, depot } = world
  const { change } = effects.at(-1)!
  const causes = new Map<string, Unmet['code']>()
  if (change.type === 'surge') causes.set(change.siteId, 'unplanned')
  const carried = new Map<Trip, Trip>()

  for (const van of world.vans) {
    const stopped = 'vanId' in change && change.vanId === van.id
    const here = anchors[van.id]?.point ?? depot.point
    // Vans the setback does not touch keep their planned times.
    const free = stopped ? availableAt(van, effects, now) : 0
    let clock = free
    for (const [index, trip] of plan.trips.entries()) {
      if (trip.vanId !== van.id) continue
      const legs: Leg[] = []
      const stops: Stop[] = []
      const underway = !!previous.approved && trip.depart <= now
      let { start, loadAt, depart } = trip
      let point = depot.point
      let km = 0
      let due: number | undefined
      if (underway) {
        const planned = previous.approved!.plan.trips[index].stops
        const next = trip.stops.at(0)
        const last = next ? planned[planned.findIndex(stop => stop.id === next.id) - 1] : planned.at(-1)
        const leaves = last ? last.arrive + paceOf(world).service : trip.depart
        start = now
        point = here
        clock = Math.max(clock, leaves)
        // A van already driving there, or waiting outside, is only held up while it is stopped.
        if (next && leaves <= now) due = stopped ? Math.max(next.ready, now) + clock - now : next.ready
      } else {
        const moving = !!previous.approved && trip.start <= now
        const origin = moving && stopped ? here : trip.anchor
        start = Math.max(start, clock)
        km = distance(moving ? here : origin, depot.point)
        const length = distance(origin, depot.point)
        const atDepot = start + travelTime(length, world)
        if (length) legs.push({ from: origin, to: depot.point, depart: start, arrive: atDepot })
        loadAt = Math.max(loadAt, atDepot)
        depart = loadAt + p.loading
        clock = depart
      }
      for (const stop of trip.stops) {
        const site = world.sites.find(item => item.id === stop.siteId)!
        const length = distance(point, site.point)
        const ready = due ?? clock + travelTime(length, world) + closureDelay(effects, site.id, clock)
        const leaves = due === undefined ? clock : Math.max(clock, now)
        due = undefined
        const arrive = Math.max(ready, site.open[0])
        const back = travelTime(distance(site.point, depot.point), world)
        const portions = stop.portions.filter(portion =>
          world.stock.find(batch => batch.id === portion.batchId)!.useBy >= arrive)
        if (portions.length < stop.portions.length) causes.set(site.id, 'expiry')
        if (arrive > site.open[1] || arrive + paceOf(world).service + back > van.shift[1]) causes.set(site.id, free < dayEnd(world) ? 'window' : 'vehicle')
        else if (portions.length) {
          legs.push({ from: point, to: site.point, depart: leaves, arrive: ready })
          stops.push({ ...stop, ready, arrive, portions })
          km += length
          clock = arrive + paceOf(world).service
          point = site.point
        }
      }
      if (!stops.length && !underway) {
        // Nothing left worth loading. The van is still wherever it was, so the next load waits for it.
        clock = loadAt
        continue
      }
      const length = distance(point, depot.point)
      const returnAt = stops.length || stopped ? clock + travelTime(length, world) : Math.max(clock, trip.returnAt)
      legs.push({ from: point, to: depot.point, depart: Math.max(clock, start), arrive: returnAt })
      km += length
      clock = returnAt
      // A van that cannot get home today has no trip to show.
      if (returnAt <= 1440) {
        carried.set(trip, { ...trip, start, loadAt, depart, stops, legs, returnAt, km,
          cost: km * van.costPerKm + Math.max(0, returnAt - Math.max(start, now)) / 60 * van.costPerHour })
      }
    }
  }
  return settle(plan, snapshot, plan.trips.flatMap(trip => carried.get(trip) ?? []), causes)
}
