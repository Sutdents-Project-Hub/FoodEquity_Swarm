import { z } from 'zod'
import {
  asReceipts, commandSchema, id, minute, optionsDefault, optionsSchema, outstanding, total, worldSchema, zero,
} from './model'
import type { Cargo, Demand, Disruption, Effect, Leg, Options, Plan, Point, Portion, Receipt, Snapshot, Stop, Trip, Unmet, World } from './model'
import { carryOn } from './carry-on'
import type { Road } from './carry-on'
import { dayEnd, paceOf } from './hours'
import { measure } from './metrics'
import { targetsFor } from './policy'
import { reviewPlan } from './review'
import type { Review, ReviewIssue } from './review'
import { planRoutes } from './routing'
import { createWorld, distance, initialSnapshot, inventory, travelTime } from './world'

export const agentSchema = z.enum(['Intake', 'Planning', 'Review', 'Oversight', 'Coordinator', 'Driver'])
export const statusSchema = z.enum(['ready', 'running', 'review', 'blocked', 'done'])
export const eventSchema = z.object({
  seq: z.int().min(1), at: minute, day: z.int().min(1), agent: agentSchema, taskId: id,
  type: z.enum([
    'disruption-applied', 'card-ready', 'planning-started', 'plan-proposed', 'review-rejected',
    'review-passed', 'approval-requested', 'dispatch-approved', 'dispatch-suspended',
    'action-rejected', 'time-advanced', 'receipt-recorded', 'day-closed', 'day-started', 'human-required',
  ]),
  status: statusSchema, data: z.record(z.string(), z.json()),
}).strict()
export const runSchema = z.object({ format: z.literal(1), seed: z.int().min(0).max(0xffff_ffff),
  events: z.array(eventSchema).max(45_000),
}).strict().superRefine(({ events }, context) => {
  if (events.some((event, index) => event.seq !== index + 1)) {
    context.addIssue({ code: 'custom', path: ['events'], message: 'Expected consecutive event numbers' })
  }
})
export const sessionSchema = z.object({
  format: z.literal(1), world: worldSchema, commands: z.array(commandSchema).max(20_000),
}).strict()

export type EngineEvent = z.infer<typeof eventSchema>
export type Command = z.input<typeof commandSchema>
export type Run = z.infer<typeof runSchema>
export type Session = z.input<typeof sessionSchema>
export type Oversight = { matched: boolean; changedStops: number; unmetMeals: number; notes: string[] }

type Proposal = { taskId: string; plan: Plan; review: Review; oversight: Oversight }
export type DayState = {
  initialWorld: World
  snapshot: Snapshot
  operations: number
  options: Options
  events: EngineEvent[]
  commands: Command[]
  reviewTrace?: { taskId: string; plans: Plan[] }
  proposal?: Proposal
  approved?: { taskId: string; plan: Plan }
  /** The rule and limit to keep when a setback or a late receipt suspends today's plan. */
  adopted?: Options
}

type Emit = (
  taskId: string, agent: EngineEvent['agent'], type: EngineEvent['type'],
  status: EngineEvent['status'], data?: EngineEvent['data'],
) => void

function withEvents(state: DayState, action: (copy: DayState, emit: Emit) => void) {
  const copy = { ...state, events: [...state.events] }
  action(copy, (taskId, agent, type, status, data = {}) => {
    const { now, day } = copy.snapshot.world
    copy.events.push({ seq: copy.events.length + 1, at: now, day, agent, taskId, type, status, data })
  })
  return copy
}

export function createDay(seed?: number, backup = false): DayState {
  return startDay(createWorld(seed, backup))
}

export function startDay(world: World): DayState {
  const snapshot = initialSnapshot(world)
  return withEvents({
    initialWorld: snapshot.world, snapshot, options: world.own?.rule ?? optionsDefault, operations: 0, events: [], commands: [],
  }, (_, emit) => emit(`day-${world.day}`, 'Coordinator', 'day-started', 'done', { seed: world.seed }))
}

export function checkOversight(snapshot: Snapshot, plan: Plan): Oversight {
  const attempted = plan.targets
  const spent = new Map<string, number>()
  for (const receipt of snapshot.receipts) for (const portion of receipt.portions) {
    spent.set(portion.batchId, (spent.get(portion.batchId) ?? 0) + portion.meals)
  }
  const stock = snapshot.world.stock.reduce((sum, batch) => {
    if (batch.useBy < snapshot.world.now) return sum
    const stranded = snapshot.holds.filter(hold => hold.batchId === batch.id && hold.until > batch.useBy)
      .reduce((count, hold) => count + hold.meals, 0)
    return sum + batch.meals - (spent.get(batch.id) ?? 0) - stranded
  }, 0)
  const expected = targetsFor(snapshot, stock, plan.options)
  const matched = snapshot.world.sites.every(({ id }) =>
    expected[id].lowIncome === attempted[id]?.lowIncome && expected[id].other === attempted[id]?.other)
  const unmetMeals = plan.unmet.reduce((sum, entry) => sum + total(entry), 0)
  const notes = [
    matched ? 'Targets match the selected sharing rule and current supply.' : 'Targets differ from the selected sharing rule.',
    `${unmetMeals} outstanding requests would carry forward if no further deliveries are made.`,
  ]
  return { matched, changedStops: plan.metrics.stopsChanged, unmetMeals, notes }
}

/**
 * Under the same rule, a new plan never brings fewer meals than carrying on with the approved one. The search can miss
 * that plan, for example when a van is already being loaded for a site that closes soon.
 */
function keepMeals(snapshot: Snapshot, plan: Plan, ceiling = Infinity): Plan {
  const { world, receipts, underway, planned } = snapshot
  const { policy, routing } = plan.options
  if (planned?.options.policy !== policy || (routing === 'fixed' && planned.options.routing !== routing)) return plan
  const trips = [...underway, ...planned.trips]
  const metrics = measure(snapshot, trips, dayEnd(world))
  if (metrics.onTime <= plan.metrics.onTime || metrics.cost > ceiling + 1e-8) return plan
  const coming = [...receipts, ...asReceipts(trips)]
  const unmet = world.sites.flatMap<Unmet>(site => {
    const left = outstanding(site, coming)
    if (!total(left)) return []
    const known = plan.unmet.find(entry => entry.siteId === site.id)
    const requested = total(outstanding(site, receipts))
    return [{ siteId: site.id, ...left, code: known?.code ?? 'share', reason: known?.reason ?? 'The approved routes brought the other meals to other sites.', details: {
      requested, planned: requested - total(left), target: total(plan.targets[site.id]),
      availableMeals: inventory(snapshot).reduce((sum, lot) => sum + lot.meals, 0), opensAt: site.open[0], closesAt: site.open[1], dailyBudget: plan.options.dailyBudget,
    } }]
  })
  const carried = { ...plan, trips, unmet, metrics, trades: 0 }
  return reviewPlan(snapshot, carried).issues.every(issue => issue.code === 'budget') ? carried : plan
}

function coordinate(snapshot: Snapshot, options: Options, taskId: string, emit: Emit) {
  const rejections: ReviewIssue[][] = []
  const plans: Plan[] = []
  let proposal: Proposal | undefined
  emit(taskId, 'Coordinator', 'card-ready', 'ready', { policy: options.policy, routing: options.routing })
  for (let attempt = 1; attempt <= 3; attempt++) {
    const ceiling = attempt === 1 ? undefined : options.dailyBudget
    emit(taskId, 'Planning', 'planning-started', 'running', { attempt, ceiling: ceiling ?? null })
    const plan = keepMeals(snapshot, planRoutes(snapshot, options, ceiling, attempt === 3), ceiling)
    plans.push(plan)
    emit(taskId, 'Planning', 'plan-proposed', 'review', {
      attempt, onTime: plan.metrics.onTime, operations: plan.operations, bids: plan.bids, trades: plan.trades,
    })
    const review = reviewPlan(snapshot, plan)
    if (!review.ok) {
      rejections.push(review.issues)
      emit(taskId, 'Review', 'review-rejected', 'ready', { attempt, issues: review.issues.map(issue => issue.message),
        codes: [...new Set(review.issues.map(issue => issue.code))], cost: review.cost,
        overBy: review.issues.find(issue => issue.code === 'budget')?.overBy ?? null })
      continue
    }
    emit(taskId, 'Review', 'review-passed', 'review', { attempt, onTime: review.onTime, cost: review.cost })
    const oversight = checkOversight(snapshot, plan)
    if (oversight.matched) {
      proposal = { taskId, plan, review, oversight }
      emit(taskId, 'Oversight', 'approval-requested', 'blocked', {
        notes: oversight.notes, unmetMeals: oversight.unmetMeals, stopsChanged: oversight.changedStops,
      })
    } else emit(taskId, 'Oversight', 'human-required', 'blocked', { notes: oversight.notes })
    break
  }
  if (rejections.length === 3) {
    emit(taskId, 'Coordinator', 'human-required', 'blocked', { message: 'Three reviews failed. A coordinator must intervene.' })
  }
  return { proposal, rejections, plans }
}

export function evaluatePlan(snapshot: Snapshot, options: z.input<typeof optionsSchema>) {
  return coordinate(snapshot, optionsSchema.parse(options), 'evaluation', () => {})
}

export function comparePolicies(state: DayState, routing = state.options.routing, welfareWeight = state.options.welfareWeight, dailyBudget = state.options.dailyBudget) {
  const snapshot = snapshotAtCurrentPositions(state)
  return (['equal', 'low-income', 'welfare'] as const).map(policy => {
    const { proposal, rejections } = evaluatePlan(snapshot, { policy, routing, welfareWeight, dailyBudget })
    return { policy, plan: proposal?.plan, review: proposal?.review, rejections }
  })
}

/**
 * Approved trips that cannot load what they were going to, because another van still has it. That van has not confirmed all
 * its drops, so it is not on its way back. Trips are looked at in the order they load.
 */
export function lacking(state: DayState): Trip[] {
  const { approved, snapshot } = state
  if (!approved) return []
  const { world, underway, homeward, receipts, holds } = snapshot
  const earlier = [...homeward, ...approved.plan.trips.filter(trip => underway.some(sameTrip(trip)))]
  const planned = approved.plan.trips.filter(trip => !earlier.includes(trip)).sort((a, b) => a.loadAt - b.loadAt)
  const given = receipts.filter(receipt => receipt.taskId === approved.taskId)
  const count = (cargo: { batchId: string; meals: number }[], batchId: string) => cargo.reduce((sum, item) => sum + (item.batchId === batchId ? item.meals : 0), 0)
  return planned.filter(trip => {
    const short = trip.stops.flatMap(stop => stop.portions).some(({ batchId }, _, load) => {
      const taken = earlier.reduce((sum, other) => {
        const out = other.returnAt > trip.loadAt || pendingOn(state, other).length > 0
        const spare = underway.some(sameTrip(other)) || homeward.includes(other) ? holds.filter(({ vanId }) => vanId === other.vanId) : []
        return sum + count(out ? [...spare, ...other.stops.flatMap(stop => stop.portions)]
          : given.flatMap(receipt => other.stops.some(stop => stop.id === receipt.stopId) ? receipt.portions : []), batchId)
      }, count(receipts.flatMap(receipt => given.includes(receipt) ? [] : receipt.portions), batchId))
      return count(load, batchId) > world.stock.find(batch => batch.id === batchId)!.meals - taken
    })
    if (!short) earlier.push(trip)
    return short
  })
}

/** The trips that vans are making: those of the approved plan or, while it is suspended, the ones that had already left. */
function onRoad(state: DayState) {
  const { approved, snapshot } = state
  const waiting = lacking(state)
  // A van that waits for its meals stays at the depot.
  return [...snapshot.homeward, ...approved?.plan.trips.map(trip => waiting.includes(trip) ? { ...trip, legs: [] } : trip) ?? snapshot.underway]
}
/** The stops of a trip that nobody confirmed yet. */
const pendingOn = ({ approved, snapshot }: DayState, trip: Trip) => trip.stops.filter(stop =>
  !snapshot.receipts.some(receipt => receipt.taskId === approved?.taskId && receipt.stopId === stop.id))
/** The time to work with for a van. One that waits for a confirmation is still at that stop. */
const clockOf = (state: DayState, vanId: string, now = state.snapshot.world.now) => Math.min(now,
  onRoad(state).flatMap(trip => trip.vanId === vanId ? pendingOn(state, trip) : []).at(0)?.arrive ?? Infinity)

function tripPosition(state: DayState, vanId: string): Point {
  const { world, anchors } = state.snapshot
  const ordered = onRoad(state).filter(candidate => candidate.vanId === vanId)
  const positionTime = clockOf(state, vanId)
  const trip = ordered.findLast(candidate => candidate.start <= positionTime) ?? ordered[0]
  if (!trip) return anchors[vanId]?.point ?? world.depot.point
  const now = Math.min(world.now, pendingOn(state, trip).at(0)?.arrive ?? world.now)
  let position = trip.anchor
  for (const leg of trip.legs) {
    const done = driven(leg, now)
    if (!done) return position
    position = done === 1 ? leg.to : [leg.from[0] + done * (leg.to[0] - leg.from[0]), leg.from[1] + done * (leg.to[1] - leg.from[1])]
    if (done < 1) return position
  }
  return position
}

/**
 * How much of a leg is behind a van. It is taken to be a second further, because the rest of the leg measures a few
 * metres longer on its own. Otherwise the time left could round up to a minute more than planned.
 */
const driven = ({ depart, arrive }: Leg, now: number) => now <= depart ? 0 : now >= arrive ? 1 : Math.min(1, (now - depart + .02) / (arrive - depart))

export function vanPositions(state: DayState) {
  return state.snapshot.world.vans.map(van => ({ vanId: van.id, point: tripPosition(state, van.id) }))
}

/** What the trips so far cost: the road behind each van, and the time since it started. */
function accruedTripCost(state: DayState) {
  const { world } = state.snapshot
  // When the day is over, a van that is still out has to come home all the same.
  const now = world.now >= dayEnd(world) ? 1440 : world.now
  return onRoad(state).reduce((cost, trip) => {
    const van = world.vans.find(van => van.id === trip.vanId)!
    const drivingClock = clockOf(state, van.id, now)
    // A van that is out for the day costs nothing more.
    if (drivingClock < trip.start || trip.returnAt >= 1440) return cost
    const length = trip.legs.reduce((sum, leg) => sum + distance(leg.from, leg.to) * driven(leg, drivingClock), 0)
    const servedUntil = pendingOn(state, trip).length ? van.shift[1] : trip.returnAt
    const elapsed = Math.max(0, Math.min(now, servedUntil) - trip.start)
    return cost + length * van.costPerKm + elapsed * van.costPerHour / 60
  }, 0)
}

const sameTrip = (trip: Trip) => (other: Trip) => other.vanId === trip.vanId && other.loadAt === trip.loadAt

/** Where the day's trips stand: which vans are out, where they are, what is on board, and which trips have not left. */
export function roadOf(state: DayState, late?: Receipt): Omit<Road, 'effects'> {
  const { approved, snapshot } = state
  const { world, underway, homeward } = snapshot
  const receipts = late ? [...snapshot.receipts, late] : snapshot.receipts
  const pending = (trip: Trip): Trip => ({ ...trip, stops: pendingOn(state, trip).filter(stop => stop.id !== late?.stopId) })
  const waiting = lacking(state)
  const [left, planned] = approved
    ? [true, false].map(gone => approved.plan.trips.filter(trip => (trip.depart <= clockOf(state, trip.vanId) && !waiting.includes(trip)) === gone))
    : [underway, snapshot.planned?.trips ?? []]
  const out = [...homeward, ...left].filter(trip => trip.returnAt > clockOf(state, trip.vanId))
  const spare: Cargo[] = snapshot.holds.filter(({ vanId }) => out.some(trip => trip.vanId === vanId && [...underway, ...homeward].some(sameTrip(trip))))
  // A driver who handed over less than planned still has the rest.
  for (const { vanId, stops } of out) for (const stop of stops) {
    const receipt = approved && receipts.find(receipt => receipt.taskId === approved.taskId && receipt.stopId === stop.id)
    if (receipt) for (const { batchId, group, meals } of stop.portions) {
      const given = receipt.portions.find(portion => portion.batchId === batchId && portion.group === group)?.meals ?? 0
      if (given < meals) spare.push({ vanId, batchId, meals: meals - given })
    }
  }
  return {
    world, receipts, before: snapshot.effects, spare, out: out.map(pending), planned: planned.map(pending),
    at: Object.fromEntries(vanPositions(state).map(({ vanId, point }) => [vanId, point])),
    leaves: late && { vanId: late.vanId, at: late.at + paceOf(world).service },
  }
}

/**
 * The day as it is now, for a new plan. A van that has left stays on its trip, with the stops that it can still make, and
 * then comes home with what is left on board. Only trips that start at the depot can be planned again.
 */
export function snapshotAtCurrentPositions(state: DayState, effects: Effect[] = state.snapshot.effects, late?: Receipt): Snapshot {
  const { approved, snapshot } = state
  const { depot } = snapshot.world
  const road = roadOf(state, late)
  const { underway, homeward, holds, planned } = carryOn({ ...road, effects })
  const options = approved?.plan.options ?? snapshot.planned?.options
  const departed = { ...snapshot.departed }
  if (approved) for (const trip of approved.plan.trips) {
    if (road.planned.some(sameTrip(trip)) || snapshot.underway.some(sameTrip(trip))) continue
    departed[trip.vanId] = (departed[trip.vanId] ?? 0) + 1
  }
  const waiting = [...road.out, ...road.planned]
  return {
    ...snapshot, receipts: road.receipts, underway, homeward, holds, departed, planned: options && { options, trips: planned },
    anchors: Object.fromEntries([...underway, ...homeward].map(trip => [trip.vanId, { point: depot.point, until: trip.returnAt }])),
    baseline: approved ? Object.fromEntries(waiting.flatMap(trip =>
      trip.stops.map((stop, order) => [stop.siteId, { vanId: trip.vanId, order }]))) : snapshot.baseline,
    accruedCost: snapshot.accruedCost + accruedTripCost(state),
  }
}

function suspend(state: DayState, emit: Emit, reason: string, snapshot: Snapshot) {
  if (state.approved) emit(state.approved.taskId, 'Coordinator', 'dispatch-suspended', 'blocked', { reason })
  state.snapshot = snapshot
  state.approved = undefined
}

function invalid(state: DayState, emit: Emit, message: string) {
  emit(`action-${state.operations}`, 'Coordinator', 'action-rejected', 'blocked', { message })
}

export function applyChange(snapshot: Snapshot, input: Disruption): Snapshot {
  const change = commandSchema.parse({ type: 'disrupt', change: input })
  if (change.type !== 'disrupt') throw new Error('Expected a disruption.')
  const value = change.change
  const { world, effects } = snapshot
  if (world.now >= dayEnd(world)) throw new Error('This day is closed.')
  if ('vanId' in value && !world.vans.some(van => van.id === value.vanId)) throw new Error(`Unknown van: ${value.vanId}.`)
  if ('siteId' in value && !world.sites.some(site => site.id === value.siteId)) throw new Error(`Unknown site: ${value.siteId}.`)
  let { sites, stock } = world
  if (value.type === 'surge') {
    sites = sites.map(site => {
      if (site.id !== value.siteId) return site
      const original = site.requests
      const all = total(original) + value.added
      // A typed share holds for everyone who comes, even at a site that expected nobody.
      const low = site.lowIncomePercent === undefined ? Math.round(value.added * original.lowIncome / Math.max(1, total(original)))
        : Math.min(value.added, Math.max(0, Math.round(all * site.lowIncomePercent / 100) - original.lowIncome))
      return {
        ...site, requests: { lowIncome: original.lowIncome + low, other: original.other + value.added - low },
      }
    })
  }
  if (value.type === 'donation') {
    const readyAt = world.now + value.readyIn
    const useBy = Math.min(1440, readyAt + value.usableFor)
    if (readyAt >= dayEnd(world)) throw new Error('The donation is not ready during this day.')
    stock = [...stock, { id: `donation-${world.day}-${effects.length + 1}`, meals: value.meals, readyAt, useBy }]
  }
  return { ...snapshot, world: worldSchema.parse({ ...world, sites, stock }), effects: [...effects, { change: value, at: world.now }] }
}

export function nextStop(state: DayState, vanId: string): Stop | undefined {
  return state.approved?.plan.trips.flatMap(trip => trip.vanId === vanId ? pendingOn(state, trip) : []).at(0)
}

/** `order` waits for the drops of the van that brings these meals back. With `load` that van is too late, and a new plan is needed. */
export type Handover = { portions: Portion[]; blocked?: 'day' | 'site' | 'shift' | 'expiry' | 'order' | 'load' }

/** The meals a driver can still hand over at a stop, and what stands in the way when there are none. */
export function handover(state: DayState, vanId: string, stop: Stop): Handover {
  const { world } = state.snapshot
  const at = Math.max(world.now, stop.arrive)
  const site = world.sites.find(site => site.id === stop.siteId)!
  const van = world.vans.find(van => van.id === vanId)!
  const back = paceOf(world).service + travelTime(distance(site.point, world.depot.point), world)
  if (world.now >= dayEnd(world)) return { portions: [], blocked: 'day' }
  if (at > site.open[1]) return { portions: [], blocked: 'site' }
  if (at + back > van.shift[1]) return { portions: [], blocked: 'shift' }
  const waiting = lacking(state).find(trip => trip.stops.some(({ id }) => id === stop.id))
  if (waiting) return { portions: [], blocked: world.now < waiting.loadAt ? 'order' : 'load' }
  const portions = stop.portions.filter(portion => world.stock.some(batch => batch.id === portion.batchId && batch.useBy >= at))
  // A driver can still confirm zero meals and move on.
  return portions.length ? { portions } : { portions, blocked: 'expiry' }
}

export function dispatch(state: DayState, input: unknown): DayState {
  const result = commandSchema.safeParse(input)
  if (!result.success) {
    return withEvents(state, (copy, emit) => {
      emit(`invalid-${copy.events.length + 1}`, 'Coordinator', 'action-rejected', 'blocked', {
        message: result.error.issues.map(issue => issue.message).join('; '),
      })
    })
  }
  const command = result.data
  const { own, now } = state.snapshot.world
  if (command.type === 'next-day' && own && now >= own.hours[1]) return nextOwnDay(state)
  return withEvents(state, (copy, emit) => {
    copy.commands = [...copy.commands, command]
    copy.operations++
    const { snapshot } = copy
    const { world } = snapshot
    if (command.type === 'disrupt') {
      try {
        // The clock and the change go in together. A report that does not fit leaves the day exactly as it was.
        const at = command.at ?? world.now
        if (at < world.now) throw new Error('A report cannot be earlier than the clock.')
        const clocked = { ...copy, snapshot: { ...snapshot, world: { ...world, now: at } } }
        const changed = applyChange(clocked.snapshot, command.change)
        const positioned = snapshotAtCurrentPositions(clocked, changed.effects)
        // Replanning starts from the rule on the road or under review. A limit counts once a person approved it.
        if (!copy.approved && copy.proposal) {
          copy.adopted = { ...copy.proposal.plan.options, dailyBudget: copy.adopted?.dailyBudget }
        }
        if (at > world.now) {
          copy.snapshot = clocked.snapshot
          emit(`clock-${world.day}`, 'Coordinator', 'time-advanced', 'done', { from: world.now, to: at })
        }
        suspend(copy, emit, 'A disruption changed the operating conditions.', {
          ...positioned, world: changed.world, effects: changed.effects,
        })
        copy.proposal = undefined
        copy.reviewTrace = undefined
        const change = command.change.type === 'breakdown' && command.change.minutes === undefined
          ? { type: command.change.type, vanId: command.change.vanId }
          : command.change
        emit(`intake-${copy.operations}`, 'Intake', 'disruption-applied', 'done', { change })
      } catch (error) {
        invalid(copy, emit, error instanceof Error ? error.message : 'Disruption rejected.')
      }
    } else if (command.type === 'plan') {
      if (world.now >= dayEnd(world)) return invalid(copy, emit, 'Start the next day before planning.')
      copy.options = command.options
      const working = snapshotAtCurrentPositions(copy)
      const taskId = `plan-${copy.operations}`
      const { proposal, plans } = coordinate(working, copy.options, taskId, emit)
      copy.reviewTrace = { taskId, plans }
      copy.proposal = proposal
    } else if (command.type === 'approve') {
      if (copy.proposal?.taskId !== command.taskId) return invalid(copy, emit, 'Select a current reviewed proposal.')
      const reviewed = copy.proposal
      const current = snapshotAtCurrentPositions(copy)
      const review = reviewPlan(current, reviewed.plan)
      if (!review.ok) {
        copy.proposal = undefined
        return invalid(copy, emit, 'The proposal is stale. Request a new plan.')
      }
      suspend(copy, emit, 'The coordinator approved a revised plan.', current)
      copy.approved = { taskId: reviewed.taskId, plan: reviewed.plan }
      copy.adopted = reviewed.plan.options
      copy.proposal = undefined
      emit(reviewed.taskId, 'Coordinator', 'dispatch-approved', 'done', { by: 'human', onTime: review.onTime })
    } else if (command.type === 'advance') {
      if (world.now >= dayEnd(world)) return invalid(copy, emit, 'The day is already closed.')
      const now = Math.min(dayEnd(world), world.now + command.minutes)
      copy.snapshot = { ...snapshot, world: { ...world, now } }
      copy.proposal = undefined
      emit(`clock-${world.day}`, 'Coordinator', 'time-advanced', 'done', { from: world.now, to: now })
    } else if (command.type === 'deliver') {
      const stop = nextStop(copy, command.vanId)
      if (!copy.approved || !stop || stop.id !== command.stopId) {
        return invalid(copy, emit, 'Only the next stop on an approved trip can be confirmed.')
      }
      const site = world.sites.find(site => site.id === stop.siteId)!
      const { portions: available, blocked } = handover(copy, command.vanId, stop)
      if (world.now < stop.arrive || (blocked && blocked !== 'expiry')) {
        return invalid(copy, emit, blocked === 'load' || blocked === 'order' ? 'These meals are still on another van, which has drops to confirm.'
          : 'Delivery confirmation is outside the arrival, site, or driver window.')
      }
      if (command.meals > available.reduce((sum, portion) => sum + portion.meals, 0)) {
        return invalid(copy, emit, 'The confirmation exceeds the reserved, unexpired meals.')
      }
      let left = command.meals
      const portions = available.flatMap(portion => {
        const meals = Math.min(left, portion.meals)
        left -= meals
        return meals ? [{ ...portion, meals }] : []
      })
      const receipt: Receipt = {
        taskId: copy.approved.taskId, stopId: stop.id, siteId: site.id, vanId: command.vanId, at: world.now, portions,
      }
      const lateConfirmation = world.now > stop.arrive
      copy.snapshot = lateConfirmation ? snapshotAtCurrentPositions(copy, snapshot.effects, receipt) :
        { ...snapshot, receipts: [...snapshot.receipts, receipt] }
      copy.proposal = undefined
      emit(receipt.taskId, 'Driver', 'receipt-recorded', 'done', {
        stopId: stop.id, vanId: command.vanId, siteId: site.id, meals: command.meals,
        planned: stop.portions.reduce((sum, portion) => sum + portion.meals, 0),
      })
      if (lateConfirmation) {
        copy.approved = undefined
        copy.reviewTrace = undefined
        emit(receipt.taskId, 'Coordinator', 'dispatch-suspended', 'blocked', { reason: 'A late receipt changed the remaining itinerary.' })
      }
    } else {
      if (world.now < dayEnd(world)) return invalid(copy, emit, 'Advance to the end of the day before rolling over.')
      const carry = remainingDemand(copy)
      emit(`day-${world.day}`, 'Oversight', 'day-closed', 'done', { carriedOver: carry, totals: liveMetrics(copy) })
      copy.snapshot = initialSnapshot(createWorld(world.seed, world.backup, world.day + 1, carry))
      copy.proposal = undefined
      copy.approved = undefined
      copy.reviewTrace = undefined
      copy.options = copy.adopted ?? copy.options
      copy.adopted = undefined
      emit(`day-${copy.snapshot.world.day}`, 'Coordinator', 'day-started', 'done', {
        carriedOverMeals: Object.values(carry).reduce((sum, entry) => sum + total(entry), 0),
      })
    }
  })
}

/**
 * A food bank's next day has the same sites, vans and food, plus the requests still open.
 * It starts a new saved day, so opening the app stays quick after weeks of use.
 */
function nextOwnDay(state: DayState): DayState {
  const { initialWorld, adopted, options, commands } = state
  const { rule, ...own } = initialWorld.own!
  const kept = adopted ?? (commands.some(command => command.type === 'plan') ? options : rule)
  const carry = remainingDemand(state)
  return startDay({
    ...initialWorld, day: initialWorld.day + 1,
    sites: initialWorld.sites.map(site => ({ ...site, carriedOver: carry[site.id] })),
    own: { ...own, ...(kept ? { rule: { policy: kept.policy, routing: kept.routing, welfareWeight: kept.welfareWeight } } : {}) },
  })
}

export function remainingDemand(state: DayState): Record<string, Demand> {
  return Object.fromEntries(state.snapshot.world.sites.map(site => [site.id, outstanding(site, state.snapshot.receipts)]))
}

export function liveMetrics(state: DayState) {
  const snapshot = { ...state.snapshot, homeward: [], accruedCost: state.snapshot.accruedCost + accruedTripCost(state) }
  return measure(snapshot, [], snapshot.world.now)
}

export function exportRun(state: DayState): Run {
  return { format: 1, seed: state.initialWorld.seed, events: state.events }
}

export function exportSession(state: DayState): Session {
  return { format: 1, world: state.initialWorld, commands: state.commands }
}

export function restoreSession(input: unknown): DayState {
  const session = sessionSchema.parse(input)
  return session.commands.reduce<DayState>(dispatch, startDay(session.world))
}

export function deliveredBySite(state: DayState) {
  const counts = state.snapshot.world.sites.map(site => [site.id, zero()] as const)
  const bySite = new Map<string, Demand>(counts)
  for (const receipt of state.snapshot.receipts) for (const portion of receipt.portions) {
    bySite.get(receipt.siteId)![portion.group] += portion.meals
  }
  return Object.fromEntries(bySite)
}
