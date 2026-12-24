import { z } from 'zod'
import {
  commandSchema, id, minute, optionsDefault, optionsSchema, outstanding, total, worldSchema, zero,
} from './model'
import type { Demand, Disruption, Effect, Options, Plan, Point, Portion, Receipt, Snapshot, Stop, World } from './model'
import { dayEnd, paceOf } from './hours'
import { measure } from './metrics'
import { allocate } from './policy'
import { reviewPlan } from './review'
import type { Review, ReviewIssue } from './review'
import { planRoutes } from './routing'
import { availableAt, createWorld, distance, initialSnapshot, travelTime } from './world'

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
  const needs = Object.fromEntries(snapshot.world.sites.map(site => [site.id, outstanding(site, snapshot.receipts)]))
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
  const expected = allocate(snapshot.world.sites, needs, stock, plan.options)
  const matched = snapshot.world.sites.every(({ id }) =>
    expected[id].lowIncome === attempted[id]?.lowIncome && expected[id].other === attempted[id]?.other)
  const unmetMeals = plan.unmet.reduce((sum, entry) => sum + total(entry), 0)
  const notes = [
    matched ? 'Targets match the selected sharing rule and current supply.' : 'Targets differ from the selected sharing rule.',
    `${unmetMeals} outstanding requests would carry forward if no further deliveries are made.`,
  ]
  return { matched, changedStops: plan.metrics.stopsChanged, unmetMeals, notes }
}

function coordinate(snapshot: Snapshot, options: Options, taskId: string, emit: Emit) {
  const rejections: ReviewIssue[][] = []
  const plans: Plan[] = []
  let proposal: Proposal | undefined
  emit(taskId, 'Coordinator', 'card-ready', 'ready', { policy: options.policy, routing: options.routing })
  for (let attempt = 1; attempt <= 3; attempt++) {
    const ceiling = attempt === 1 ? undefined : options.dailyBudget
    emit(taskId, 'Planning', 'planning-started', 'running', { attempt, ceiling: ceiling ?? null })
    const plan = planRoutes(snapshot, options, ceiling, attempt === 3)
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

function tripPosition(state: DayState, vanId: string): Point {
  const { world, anchors, receipts } = state.snapshot
  const ordered = state.approved?.plan.trips.filter(candidate => candidate.vanId === vanId) ?? []
  const positionTime = Math.min(world.now, nextStop(state, vanId)?.arrive ?? world.now)
  const trip = ordered.findLast(candidate => candidate.start <= positionTime) ?? ordered[0]
  if (!trip) return anchors[vanId]?.point ?? world.depot.point
  const pending = trip.stops.find(stop => !receipts.some(receipt =>
    receipt.taskId === state.approved?.taskId && receipt.stopId === stop.id))
  const now = Math.min(world.now, pending?.arrive ?? world.now)
  let position = trip.anchor
  for (const leg of trip.legs) {
    if (now < leg.depart) return position
    if (now >= leg.arrive) {
      position = leg.to
      continue
    }
    const fraction = (now - leg.depart) / (leg.arrive - leg.depart)
    return [leg.from[0] + fraction * (leg.to[0] - leg.from[0]), leg.from[1] + fraction * (leg.to[1] - leg.from[1])]
  }
  return position
}

export function vanPositions(state: DayState) {
  return state.snapshot.world.vans.map(van => ({ vanId: van.id, point: tripPosition(state, van.id) }))
}

function accruedTripCost(state: DayState) {
  const { world } = state.snapshot
  return (state.approved?.plan.trips ?? []).reduce((cost, trip) => {
    const van = world.vans.find(van => van.id === trip.vanId)!
    const pending = nextStop(state, van.id)
    const drivingClock = Math.min(world.now, pending?.arrive ?? world.now)
    if (drivingClock < trip.start) return cost
    const length = trip.legs.reduce((sum, leg) => {
      if (drivingClock < leg.depart) return sum
      const fraction = leg.arrive <= drivingClock ? 1 : (drivingClock - leg.depart) / (leg.arrive - leg.depart)
      return sum + distance(leg.from, leg.to) * fraction
    }, 0)
    const servedUntil = pending && trip.stops.some(stop => stop.id === pending.id) ? van.shift[1] : trip.returnAt
    const elapsed = Math.max(0, Math.min(world.now, servedUntil) - trip.start)
    return cost + length * van.costPerKm + elapsed * van.costPerHour / 60
  }, 0)
}

function extendCargoHolds(state: DayState, effects: Effect[]) {
  const { world } = state.snapshot
  return state.snapshot.holds.filter(hold => hold.until > world.now).map(hold => {
    const van = world.vans.find(van => van.id === hold.vanId)!
    const point = state.snapshot.anchors[hold.vanId]?.point ?? world.depot.point
    const current = availableAt(van, state.snapshot.effects, world.now)
    const revised = availableAt(van, effects, world.now)
    if (revised === current) return hold
    const home = revised + travelTime(distance(point, world.depot.point), world)
    // A repair time reported for a van that was out for the day brings its cargo back sooner.
    return { ...hold, until: revised > current ? Math.max(hold.until, home) : home }
  })
}

function snapshotAtCurrentPositions(state: DayState, effects: Effect[] = state.snapshot.effects, extraReceipt?: Receipt): Snapshot {
  const { world } = state.snapshot
  const holds = extendCargoHolds(state, effects)
  if (!state.approved) return { ...state.snapshot, holds }
  const receipts = extraReceipt ? [...state.snapshot.receipts, extraReceipt] : state.snapshot.receipts
  const anchors = Object.fromEntries(vanPositions(state).map(({ vanId, point }) => {
    const last = receipts.findLast(receipt => receipt.vanId === vanId)
    return [vanId, { point, until: Math.max(world.now, (last?.at ?? 0) + paceOf(world).service) }]
  }))
  const baseline = Object.fromEntries(state.approved.plan.trips.flatMap(trip =>
    trip.stops.map((stop, order) => [stop.siteId, { vanId: trip.vanId, order }])))
  const departed = { ...state.snapshot.departed }
  for (const trip of state.approved.plan.trips) {
    const effectiveClock = Math.min(world.now, nextStop(state, trip.vanId)?.arrive ?? world.now)
    if (trip.depart > effectiveClock) continue
    departed[trip.vanId] = (departed[trip.vanId] ?? 0) + 1
    if (trip.returnAt <= effectiveClock) continue
    const van = world.vans.find(van => van.id === trip.vanId)!
    const anchor = anchors[trip.vanId]
    const homeDistance = distance(anchor.point, world.depot.point)
    const returnAt = homeDistance === 0 ? world.now :
      availableAt(van, effects, anchor.until) + travelTime(homeDistance, world)
    if (returnAt <= world.now) continue
    const cargo = new Map<string, number>()
    for (const stop of trip.stops) for (const portion of stop.portions) {
      cargo.set(portion.batchId, (cargo.get(portion.batchId) ?? 0) + portion.meals)
    }
    for (const receipt of receipts) {
      if (receipt.taskId !== state.approved.taskId || !trip.stops.some(stop => stop.id === receipt.stopId)) continue
      for (const portion of receipt.portions) cargo.set(portion.batchId, (cargo.get(portion.batchId) ?? 0) - portion.meals)
    }
    for (const [batchId, meals] of cargo) if (meals > 0) holds.push({ batchId, vanId: van.id, meals, until: returnAt })
  }
  return { ...state.snapshot, anchors, baseline, receipts, holds, departed, accruedCost: state.snapshot.accruedCost + accruedTripCost(state) }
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
  return state.approved?.plan.trips.filter(trip => trip.vanId === vanId).flatMap(trip => trip.stops).find(stop =>
    !state.snapshot.receipts.some(receipt => receipt.taskId === state.approved?.taskId && receipt.stopId === stop.id))
}

export type Handover = { portions: Portion[]; blocked?: 'day' | 'site' | 'shift' | 'expiry' }

/** The meals a driver can still hand over at a stop, and what stands in the way when there are none. */
export function handover({ world }: Snapshot, vanId: string, stop: Stop): Handover {
  const at = Math.max(world.now, stop.arrive)
  const site = world.sites.find(site => site.id === stop.siteId)!
  const van = world.vans.find(van => van.id === vanId)!
  const back = paceOf(world).service + travelTime(distance(site.point, world.depot.point), world)
  if (world.now >= dayEnd(world)) return { portions: [], blocked: 'day' }
  if (at > site.open[1]) return { portions: [], blocked: 'site' }
  if (at + back > van.shift[1]) return { portions: [], blocked: 'shift' }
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
      const { portions: available, blocked } = handover(snapshot, command.vanId, stop)
      if (world.now < stop.arrive || (blocked && blocked !== 'expiry')) {
        return invalid(copy, emit, 'Delivery confirmation is outside the arrival, site, or driver window.')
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
        copy.snapshot = { ...copy.snapshot, anchors: {
          ...copy.snapshot.anchors, [command.vanId]: { point: site.point, until: world.now + paceOf(world).service },
        } }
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
  const snapshot = { ...state.snapshot, accruedCost: state.snapshot.accruedCost + accruedTripCost(state) }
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
