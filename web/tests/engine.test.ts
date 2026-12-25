import { describe, expect, it } from 'vitest'
import { exhaustive, smallWorld } from '../scripts/exhaustive'
import {
  comparePolicies, createDay, dispatch, exportRun, exportSession, liveMetrics, nextStop, remainingDemand, runSchema,
  restoreSession, vanPositions,
} from '../src/engine'
import { applyChange, evaluatePlan } from '../src/engine/coordinator'
import { total } from '../src/engine/model'
import type { Disruption, Options, Plan } from '../src/engine/model'
import { parameters } from '../src/engine/parameters'
import { reviewPlan } from '../src/engine/review'
import { availableAt, createWorld, initialSnapshot, random } from '../src/engine/world'

const options: Options = { policy: 'equal', routing: 'swarm', welfareWeight: 2.4 }

function setupPlan() {
  return dispatch(createDay(), { type: 'plan', options })
}

describe('coordinator and driving', () => {
  it('approves only reviewed plans and keeps partial receipts across rollover and replay', () => {
    const initial = createDay()
    const denied = dispatch(initial, { type: 'approve', taskId: 'plan-0' })
    expect(denied.events.at(-1)?.type).toBe('action-rejected')
    expect(denied.approved).toBeUndefined()
    const planned = dispatch(denied, { type: 'plan', options })
    const taskId = planned.proposal!.taskId
    const approved = dispatch(planned, { type: 'approve', taskId })
    const first = approved.approved!.plan.trips.flatMap(trip => trip.stops.map(stop => ({
      ...stop, vanId: trip.vanId,
    }))).sort((a, b) => a.arrive - b.arrive)[0]
    const early = dispatch(approved, { type: 'deliver', stopId: first.id, vanId: first.vanId, meals: 1 })
    expect(early.events.at(-1)?.type).toBe('action-rejected')
    const halfway = dispatch(early, { type: 'advance', minutes: first.arrive - early.snapshot.world.now - 1 })
    expect(vanPositions(halfway)).not.toEqual(vanPositions(approved))
    const arrived = dispatch(halfway, { type: 'advance', minutes: first.arrive - halfway.snapshot.world.now })
    const tooMany = dispatch(arrived, { type: 'deliver', stopId: first.id, vanId: first.vanId, meals: 100_000 })
    expect(tooMany.events.at(-1)?.type).toBe('action-rejected')
    const served = dispatch(tooMany, { type: 'deliver', stopId: first.id, vanId: first.vanId, meals: 9 })
    expect(liveMetrics(served).onTime).toBe(9)
    expect(served.events.at(-1)?.data.meals).toBe(9)
    expect(nextStop(served, first.vanId)?.id).not.toBe(first.id)
    const duplicate = dispatch(served, { type: 'deliver', stopId: first.id, vanId: first.vanId, meals: 9 })
    expect(duplicate.events.at(-1)?.type).toBe('action-rejected')
    expect(liveMetrics(duplicate).onTime).toBe(9)
    const extra = dispatch(duplicate, { type: 'disrupt', change: { type: 'donation', meals: 99, readyIn: 0, usableFor: 12 } })
    expect(extra.approved).toBeUndefined()
    expect(extra.snapshot.receipts).toHaveLength(1)
    const closed = dispatch(extra, { type: 'advance', minutes: parameters.end - extra.snapshot.world.now })
    const waiting = remainingDemand(closed)
    const next = dispatch(closed, { type: 'next-day' })
    expect(next.snapshot.world.day).toBe(2)
    expect(next.snapshot.world.sites.map(site => site.carriedOver)).toEqual(
      next.snapshot.world.sites.map(site => waiting[site.id]))
    expect(next.snapshot.receipts).toEqual([])
    expect(restoreSession(exportSession(next))).toEqual(next)
  })

  it('uses current traffic from the first attempt and rejects stale approvals', () => {
    const disrupted = dispatch(createDay(), { type: 'disrupt', change: { type: 'closure', siteId: 'site-3', minutes: 230 } })
    const planned = dispatch(disrupted, { type: 'plan', options })
    expect(planned.events.map(event => event.type)).not.toContain('review-rejected')
    expect(planned.proposal?.review.ok).toBe(true)
    const advanced = dispatch(planned, { type: 'advance', minutes: 1 })
    const denied = dispatch(advanced, { type: 'approve', taskId: planned.proposal!.taskId })
    expect(denied.events.at(-1)?.type).toBe('action-rejected')
    expect(denied.approved).toBeUndefined()
  })

  it('stacks disruptions and rejects unknown targets without suspending the current trip', () => {
    const planned = setupPlan()
    const approved = dispatch(planned, { type: 'approve', taskId: planned.proposal!.taskId })
    const invalid = dispatch(approved, { type: 'disrupt', change: { type: 'surge', siteId: 'site-88', added: 42 } })
    expect(invalid.approved).toEqual(approved.approved)
    const original = invalid.snapshot.world.sites[0]
    const first = dispatch(invalid, { type: 'disrupt', change: { type: 'surge', siteId: original.id, added: 20 } })
    const second = dispatch(first, { type: 'disrupt', change: { type: 'surge', siteId: original.id, added: 15 } })
    const third = dispatch(second, { type: 'disrupt', change: { type: 'delay', vanId: 'van-2', minutes: 70 } })
    const last = dispatch(third, { type: 'disrupt', change: { type: 'breakdown', vanId: 'van-2', minutes: 100 } })
    expect(last.snapshot.effects).toHaveLength(4)
    expect(total(last.snapshot.world.sites[0].requests) - total(original.requests)).toBe(35)
    const plan = dispatch(last, { type: 'plan', options }).proposal!.plan
    const van = plan.trips.find(trip => trip.vanId === 'van-2')
    if (van) expect(van.start).toBeGreaterThanOrEqual(650)
  })

  it('keeps cargo unavailable during a live breakdown and preserves travel cost on replan', () => {
    const prepared = setupPlan()
    const approved = dispatch(prepared, { type: 'approve', taskId: prepared.proposal!.taskId })
    const trip = approved.approved!.plan.trips.find(trip => trip.vanId === 'van-2')!
    const onRoad = dispatch(approved, { type: 'advance', minutes: trip.depart + 4 - approved.snapshot.world.now })
    expect(liveMetrics(onRoad).cost).toBeGreaterThan(0)
    const broken = dispatch(onRoad, { type: 'disrupt', change: { type: 'breakdown', vanId: 'van-2', minutes: 140 } })
    const stranded = broken.snapshot.holds.filter(hold => hold.vanId === 'van-2')
    expect(stranded.length).toBeGreaterThan(0)
    expect(stranded.every(hold => hold.until > broken.snapshot.world.now + 140)).toBe(true)
    expect(liveMetrics(broken).cost).toBeCloseTo(liveMetrics(onRoad).cost)
    const delayed = dispatch(broken, { type: 'disrupt', change: { type: 'delay', vanId: 'van-2', minutes: 30 } })
    expect(delayed.snapshot.holds.find(hold => hold.vanId === 'van-2')!.until)
      .toBeGreaterThan(stranded[0].until)
    const replanned = dispatch(delayed, { type: 'plan', options })
    expect(replanned.proposal?.review.ok).toBe(true)
    expect(replanned.proposal?.plan.metrics.cost).toBeGreaterThanOrEqual(liveMetrics(delayed).cost)
  })

  it('loses fixed-route coverage when a van is out and recovers some of it through replanning', () => {
    const normal = createDay()
    const broken = dispatch(normal, { type: 'disrupt', change: { type: 'breakdown', vanId: 'van-2' } })
    const baseline = comparePolicies(normal, 'fixed')
    const fixed = comparePolicies(broken, 'fixed')
    const central = comparePolicies(broken, 'central')
    const swarm = comparePolicies(broken, 'swarm')
    baseline.forEach(({ plan }, index) => {
      expect(plan!.metrics.coverage).toBeGreaterThan(0.8)
      expect(plan!.metrics.coverage).toBeLessThan(0.9)
      expect(fixed[index].plan!.metrics.onTime).toBeLessThan(plan!.metrics.onTime)
      expect(central[index].plan!.metrics.onTime).toBeGreaterThan(fixed[index].plan!.metrics.onTime)
      expect(swarm[index].plan!.metrics.onTime).toBeGreaterThan(fixed[index].plan!.metrics.onTime)
      expect(swarm[index].plan!.trips.every(trip => trip.vanId !== 'van-2')).toBe(true)
      expect(new Set(plan!.trips.map(trip => trip.vanId)).size).toBeLessThan(plan!.trips.length)
    })
  })

  it('retries under the bank budget and escalates after three attempts if the budget prevents service', () => {
    const run = (dailyBudget: number) => dispatch(createDay(), { type: 'plan', options: { ...options, dailyBudget } })
    const ample = run(1200)
    expect(ample.events.filter(event => event.type === 'planning-started')).toHaveLength(1)
    expect(ample.proposal!.review.cost).toBeGreaterThan(600)
    const limited = run(600)
    const rejected = limited.events.find(event => event.type === 'review-rejected')!
    expect(rejected.data.overBy).toBeCloseTo(ample.proposal!.review.cost - 600)
    expect(limited.events.filter(event => event.type === 'planning-started')[1].data.ceiling).toBe(600)
    expect(limited.proposal!.review.cost).toBeLessThanOrEqual(600)
    expect(limited.proposal!.review.onTime).toBeGreaterThan(0)
    expect(limited.proposal!.review.onTime).toBeLessThan(ample.proposal!.review.onTime)
    const blocked = run(0)
    expect(blocked.events.filter(event => event.type === 'review-rejected')).toHaveLength(3)
    expect(blocked.events.at(-1)?.type).toBe('human-required')
    expect(blocked.proposal).toBeUndefined()
  })

  it('strands loaded food on a day-long breakdown until it is counted as waste', () => {
    const planned = setupPlan()
    const approved = dispatch(planned, { type: 'approve', taskId: planned.proposal!.taskId })
    const trip = approved.approved!.plan.trips.find(item => item.vanId === 'van-2')!
    const clock = trip.depart + 3
    const onRoad = dispatch(approved, { type: 'advance', minutes: clock - approved.snapshot.world.now })
    const broken = dispatch(onRoad, { type: 'disrupt', change: { type: 'breakdown', vanId: 'van-2' } })
    expect(runSchema.safeParse(exportRun(broken)).success).toBe(true)
    const held = broken.snapshot.holds.filter(hold => hold.vanId === 'van-2')
    expect(held.length).toBeGreaterThan(0)
    expect(held.every(hold => hold.until >= parameters.end)).toBe(true)
    const plan = dispatch(broken, { type: 'plan', options }).proposal!.plan
    expect(plan.metrics.discarded).toBeGreaterThanOrEqual(held.reduce((sum, hold) => sum + hold.meals, 0))
  })

  it('drives and confirms both loads from one approval without recounting either load', () => {
    const planned = setupPlan()
    let day = dispatch(planned, { type: 'approve', taskId: planned.proposal!.taskId })
    const route = day.approved!.plan
    const secondIndex = route.trips.findIndex((trip, index) =>
      route.trips.slice(0, index).some(previous => previous.vanId === trip.vanId))
    expect(secondIndex).toBeGreaterThan(0)
    const overlapping = structuredClone(route)
    const second = overlapping.trips[secondIndex]
    const first = overlapping.trips.find(trip => trip.vanId === second.vanId)!
    second.start = first.returnAt - 1
    expect(reviewPlan(day.snapshot, overlapping).issues.map(issue => issue.code)).toContain('availability')
    const stops = route.trips.flatMap(trip => trip.stops.map(stop => ({ ...stop, vanId: trip.vanId })))
      .sort((a, b) => a.arrive - b.arrive)
    for (const stop of stops) {
      const gap = stop.arrive - day.snapshot.world.now
      if (gap > 0) day = dispatch(day, { type: 'advance', minutes: gap })
      day = dispatch(day, {
        type: 'deliver', vanId: stop.vanId, stopId: stop.id,
        meals: stop.portions.reduce((sum, portion) => sum + portion.meals, 0),
      })
      expect(day.events.at(-1)?.type).toBe('receipt-recorded')
    }
    expect(liveMetrics(day).onTime).toBe(route.metrics.onTime)
    expect(day.snapshot.receipts).toHaveLength(stops.length)
  })

  it('gives returning requests a tie-breaking advantage when meals are scarce', () => {
    const world = createWorld()
    const first = world.sites[0]
    const last = world.sites.at(-1)!
    const scarce = { ...world, stock: [{ id: 'tiny', meals: 1, readyAt: 480, useBy: 820 }] }
    const initial = evaluatePlan(initialSnapshot(scarce), options).proposal!.plan
    expect(total(initial.targets[first.id])).toBe(1)
    const nextWorld = { ...scarce, sites: scarce.sites.map(site =>
      site.id === last.id ? { ...site, carriedOver: { lowIncome: 3, other: 8 } } : site) }
    const next = evaluatePlan(initialSnapshot(nextWorld), options).proposal!.plan
    expect(total(next.targets[last.id])).toBe(1)
  })
})

describe('determinism, quality and invariants', () => {
  it('compares real distinct policies and swarm exchanges', () => {
    const state = createDay()
    const comparison = comparePolicies(state, 'swarm')
    expect(comparison).toEqual(comparePolicies(state, 'swarm'))
    const plans = comparison.map(result => result.plan!)
    expect(new Set(plans.map(plan => plan.metrics.lowIncomeOnTime)).size).toBe(3)
    expect(plans[0].metrics.onTime).toBeLessThan(plans[0].metrics.requested)
    expect(plans[0].bids).toBeGreaterThan(0)
    expect(plans[0].trades).toBeGreaterThan(0)
    expect(plans[0].unmet.every(site => site.reason.length > 10)).toBe(true)
    expect(plans.every(plan => plan.operations <= parameters.routingBudget)).toBe(true)
  })

  it('independently catches forged totals, capacity, batch and minutes', () => {
    const state = setupPlan()
    const good = state.proposal!.plan
    const forged = structuredClone(good)
    forged.trips[0].stops[0].portions[0].meals = 3000
    forged.trips[0].stops[0].portions[0].batchId = 'batch-1'
    forged.trips[0].stops[0].arrive = 700
    forged.metrics.cost = 0
    const verdict = reviewPlan(state.snapshot, forged)
    expect(verdict.ok).toBe(false)
    for (const code of ['arrival', 'expiry', 'stock', 'capacity', 'cost', 'summary']) {
      expect(verdict.issues.map(issue => issue.code)).toContain(code)
    }
    expect(reviewPlan(state.snapshot, { ...good, trips: 'bad' }).issues[0].code).toBe('schema')
  })

  it.each([0, 90, 180, 270])('preserves physical limits on 90 disrupted days at offset %i', offset => {
    for (let index = offset; index < offset + 90; index++) {
      const seed = 315878 + 9 * index
      const rng = random(seed)
      const now = 480 + Math.floor(rng() * 130)
      let snapshot = initialSnapshot({ ...createWorld(seed, index % 3 === 0), now })
      const siteId = `site-${1 + Math.floor(rng() * 24)}`
      const vanId = `van-${1 + Math.floor(rng() * 4)}`
      const changes: Disruption[] = [
        { type: 'delay', vanId, minutes: 20 + Math.floor(rng() * 90) },
        { type: 'breakdown', vanId, minutes: 40 + Math.floor(rng() * 140) },
        { type: 'surge', siteId, added: 50 },
        { type: 'closure', siteId, minutes: 180 },
        { type: 'donation', meals: 175, readyIn: 20, usableFor: 90 },
      ]
      snapshot = applyChange(snapshot, changes[index % 5])
      if (rng() > 0.5) snapshot = applyChange(snapshot, changes[(index + 1) % 5])
      const routing = (['fixed', 'central', 'swarm'] as const)[index % 3]
      const policy = (['equal', 'low-income', 'welfare'] as const)[Math.floor(index / 3) % 3]
      const result = evaluatePlan(snapshot, { policy, routing })
      expect(result.proposal, `Seed ${seed}: ${JSON.stringify(result.rejections)}`).toBeDefined()
      checkHardLimits(result.proposal!.plan, snapshot)
    }
  }, 25_000)

  it('stays at or below the independently enumerated maximum', () => {
    for (const [seed, size] of [[71, 3], [91, 5], [117, 7]]) {
      const world = smallWorld(seed, size)
      const optimum = exhaustive(world)
      expect(optimum.meals).toBeGreaterThan(0)
      for (const routing of ['fixed', 'central', 'swarm'] as const) {
        const plan = evaluatePlan(initialSnapshot(world), { ...options, routing }).proposal!.plan
        expect(plan.metrics.onTime).toBeLessThanOrEqual(optimum.meals)
        if (plan.metrics.onTime === optimum.meals) expect(plan.metrics.cost + 1e-7).toBeGreaterThanOrEqual(optimum.cost)
      }
    }
  })
})

function checkHardLimits(plan: Plan, snapshot: ReturnType<typeof initialSnapshot>) {
  const { world } = snapshot
  const { onTime, late, discarded, undelivered, stock } = plan.metrics
  expect(stock).toBe(onTime + late + discarded + undelivered)
  expect(late).toBe(0)
  expect(stock).toBe(world.stock.reduce((sum, batch) => sum + batch.meals, 0))
  const assigned = new Map<string, number>()
  for (const trip of plan.trips) {
    const van = world.vans.find(van => van.id === trip.vanId)!
    expect(trip.start).toBeGreaterThanOrEqual(Math.max(van.shift[0], world.now))
    expect(trip.returnAt).toBeLessThanOrEqual(van.shift[1])
    let loaded = 0
    for (const stop of trip.stops) {
      const site = world.sites.find(site => site.id === stop.siteId)!
      expect(stop.arrive).toBeGreaterThanOrEqual(site.open[0])
      expect(stop.arrive).toBeLessThanOrEqual(site.open[1])
      for (const portion of stop.portions) {
        const batch = world.stock.find(batch => batch.id === portion.batchId)!
        expect(stop.arrive).toBeLessThanOrEqual(batch.useBy)
        expect(trip.loadAt).toBeGreaterThanOrEqual(batch.readyAt)
        loaded += portion.meals
        assigned.set(batch.id, (assigned.get(batch.id) ?? 0) + portion.meals)
      }
    }
    expect(loaded).toBeLessThanOrEqual(van.capacity)
  }
  expect([...assigned.values()].reduce((sum, value) => sum + value, 0)).toBe(onTime)
  for (const [batch, quantity] of assigned) expect(quantity).toBeLessThanOrEqual(world.stock.find(item => item.id === batch)!.meals)
}

describe('replanning after multiple disruptions', () => {
  const settings: Options = { policy: 'welfare', routing: 'swarm', welfareWeight: 2.4 }

  function approve(day: ReturnType<typeof createDay>) {
    const draft = dispatch(day, { type: 'plan', options: settings })
    expect(draft.proposal).toBeDefined()
    return dispatch(draft, { type: 'approve', taskId: draft.proposal!.taskId })
  }

  function strand(seed: number) {
    const day = approve(createDay(seed))
    const route = day.approved!.plan.trips.find(trip => trip.vanId === 'van-2')!
    const onRoad = dispatch(day, { type: 'advance', minutes: route.depart + 5 - day.snapshot.world.now })
    return dispatch(onRoad, { type: 'disrupt', change: { type: 'delay', vanId: 'van-2', minutes: 30 } })
  }

  /** Meals on a van by batch: for stops it still makes, and what it brings back. */
  function aboard({ snapshot }: ReturnType<typeof createDay>, vanId: string) {
    const meals = new Map<string, number>()
    const count = (batchId: string, amount: number) => meals.set(batchId, (meals.get(batchId) ?? 0) + amount)
    for (const hold of snapshot.holds) if (hold.vanId === vanId) count(hold.batchId, hold.meals)
    for (const trip of snapshot.underway) if (trip.vanId === vanId) {
      for (const { batchId, meals } of trip.stops.flatMap(stop => stop.portions)) count(batchId, meals)
    }
    return meals
  }
  const sum = (meals: Map<string, number>) => [...meals.values()].reduce((sum, amount) => sum + amount, 0)

  it('keeps all 360 meals aboard across approval and a second, all-day failure', () => {
    const delayed = strand(1)
    expect(sum(aboard(delayed, 'van-2'))).toBe(360)
    // The delayed van goes on with its route half an hour later.
    const route = approve(createDay(1)).approved!.plan.trips.find(trip => trip.vanId === 'van-2')!
    expect(delayed.snapshot.underway.find(trip => trip.vanId === 'van-2')!.stops[0]).toMatchObject({ siteId: route.stops[0].siteId, ready: route.stops[0].ready + 30 })
    const resumed = dispatch(approve(delayed), { type: 'advance', minutes: 5 })
    const stopped = dispatch(resumed, { type: 'disrupt', change: { type: 'breakdown', vanId: 'van-2' } })
    expect(stopped.snapshot.underway.some(trip => trip.vanId === 'van-2')).toBe(false)
    const kept = stopped.snapshot.holds.filter(hold => hold.vanId === 'van-2')
    expect(kept.reduce((sum, hold) => sum + hold.meals, 0)).toBe(360)
    expect(kept.every(hold => hold.until >= parameters.end)).toBe(true)
  })

  it('conserves meals and respects physical return time across shuffled outages and approvals', () => {
    for (let seed = 1; seed <= 10; seed++) {
      const rng = random(seed)
      let day = strand(seed)
      const original = aboard(day, 'van-2')
      expect(sum(original)).toBeGreaterThan(0)
      const events: Disruption[] = [
        { type: 'breakdown', vanId: 'van-2', minutes: 25 },
        { type: 'delay', vanId: 'van-2', minutes: 12 },
        { type: 'breakdown', vanId: 'van-2' },
      ]
      for (const { change } of events.map(change => ({ change, key: rng() })).sort((a, b) => a.key - b.key)) {
        if (rng() < .75) day = approve(day)
        day = dispatch(day, { type: 'advance', minutes: 1 + Math.floor(rng() * 3) })
        day = dispatch(day, { type: 'disrupt', change })
        // Nobody confirmed a drop, so every meal is still on the van, and it cannot be back before it can drive again.
        expect(aboard(day, 'van-2')).toEqual(original)
        const { world, holds, effects, underway } = day.snapshot
        const back = Math.max(...holds.filter(hold => hold.vanId === 'van-2').map(hold => hold.until),
          ...underway.filter(trip => trip.vanId === 'van-2').map(trip => trip.returnAt))
        expect(back).toBeGreaterThan(availableAt(world.vans[1], effects, world.now))
        const projected = dispatch(day, { type: 'plan', options: settings }).proposal!.plan
        const m = projected.metrics
        expect(m.onTime + m.late + m.discarded + m.undelivered).toBe(m.stock)
        for (const batch of world.stock) {
          const reroutedEarly = projected.trips.filter(trip => trip.vanId !== 'van-2' && trip.loadAt < back).flatMap(trip => trip.stops)
            .flatMap(stop => stop.portions).filter(portion => portion.batchId === batch.id).reduce((sum, portion) => sum + portion.meals, 0)
          expect(reroutedEarly + (original.get(batch.id) ?? 0)).toBeLessThanOrEqual(batch.meals)
        }
      }
    }
  }, 45_000)
})

it('independently rejects altered public review metrics and explanation details', () => {
  const day = setupPlan()
  const plan = day.proposal!.plan
  for (const key of ['lowestTenCoverage', 'costPerOnTimeMeal', 'stopsChanged'] as const) {
    const altered = structuredClone(plan)
    altered.metrics[key] = 999
    expect(reviewPlan(day.snapshot, altered).issues.map(issue => issue.code)).toContain('summary')
  }
  for (const key of Object.keys(plan.unmet[0].details) as (keyof typeof plan.unmet[0]['details'])[]) {
    const altered = structuredClone(plan)
    altered.unmet[0].details[key] = (plan.unmet[0].details[key] ?? 0) + 1
    expect(reviewPlan(day.snapshot, altered).issues.map(issue => issue.code)).toContain('unmet-details')
  }
})
