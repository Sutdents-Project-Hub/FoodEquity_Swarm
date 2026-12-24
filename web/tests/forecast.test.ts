import { describe, expect, it } from 'vitest'
import { createDay, dispatch, nextStop, reviewPlan } from '../src/engine'
import type { DayState, Disruption, Plan } from '../src/engine'
import { forecastDay, reviewOptions } from '../src/engine/forecast'
import { outstanding, total } from '../src/engine/model'
import { demoBudget } from '../src/engine/parameters'
import { random } from '../src/engine/world'

const waiting = (plan: Plan) => plan.unmet.reduce((sum, entry) => sum + entry.lowIncome + entry.other, 0)
const waitingAt = (plan: Plan, siteId: string) => {
  const entry = plan.unmet.find(item => item.siteId === siteId)
  return (entry?.lowIncome ?? 0) + (entry?.other ?? 0)
}
const carried = (trips: Plan['trips']) => trips.flatMap(trip => trip.stops).flatMap(stop => stop.portions)
  .reduce((sum, portion) => sum + portion.meals, 0)

function report(change: Disruption, day = createDay()) {
  const next = dispatch(day, { type: 'disrupt', change })
  expect(next.events.at(-1)?.type).toBe('disruption-applied')
  const { before, unchanged, current } = forecastDay(next, day)
  return { next, before: before!, unchanged: unchanged!, current: current! }
}

/** Everyone who asked is either served or still waiting, every meal is counted once, and no stop breaks its own limits. */
function checkCounts(plan: Plan, day: DayState) {
  const { world, receipts } = day.snapshot
  const { stock, onTime, late, discarded, undelivered, requested } = plan.metrics
  expect(onTime + late + discarded + undelivered).toBe(stock)
  expect(late).toBe(0)
  expect(onTime + waiting(plan)).toBe(requested)
  for (const site of world.sites) {
    const planned = carried(plan.trips.map(trip => ({ ...trip, stops: trip.stops.filter(stop => stop.siteId === site.id) })))
    expect(planned + waitingAt(plan, site.id)).toBe(total(outstanding(site, receipts)))
  }
  for (const trip of plan.trips) {
    const van = world.vans.find(item => item.id === trip.vanId)!
    expect(trip.returnAt).toBeLessThanOrEqual(van.shift[1])
    for (const stop of trip.stops) {
      const site = world.sites.find(item => item.id === stop.siteId)!
      expect(stop.arrive).toBeGreaterThanOrEqual(Math.max(site.open[0], world.now))
      expect(stop.arrive).toBeLessThanOrEqual(site.open[1])
      for (const portion of stop.portions) {
        expect(world.stock.find(batch => batch.id === portion.batchId)!.useBy).toBeGreaterThanOrEqual(stop.arrive)
      }
    }
  }
}

/** The carried-on plan may only lose stops or meals. Nothing moves to another van, and nothing is early unless a stop was skipped. */
function checkSubset(unchanged: Plan, before: Plan, day?: DayState) {
  const served = new Set(day?.snapshot.receipts.map(receipt => receipt.stopId))
  for (const trip of unchanged.trips) {
    const planned = before.trips.find(item => item.vanId === trip.vanId && item.loadAt <= trip.loadAt &&
      item.stops.some(stop => stop.id === trip.stops[0].id))!.stops.filter(stop => !served.has(stop.id))
    const order = trip.stops.map(stop => planned.findIndex(item => item.id === stop.id))
    expect(order.every((position, index) => position >= 0 && (!index || position > order[index - 1]))).toBe(true)
    trip.stops.forEach((stop, index) => {
      if (order[index] === index) expect(stop.arrive).toBeGreaterThanOrEqual(planned[index].arrive)
      for (const portion of stop.portions) expect(planned[order[index]].portions).toContainEqual(portion)
    })
  }
}

describe('carrying on with the earlier plan', () => {
  it('loses only Van 2’s stops when it breaks down, and replanning wins most of them back', () => {
    const { next, before, unchanged, current } = report({ type: 'breakdown', vanId: 'van-2' })
    const lost = before.trips.filter(trip => trip.vanId === 'van-2')
    expect(unchanged.trips).toEqual(before.trips.filter(trip => trip.vanId !== 'van-2'))
    expect(waiting(unchanged)).toBe(waiting(before) + carried(lost))
    const affected = next.snapshot.world.sites.filter(site => waitingAt(unchanged, site.id) !== waitingAt(before, site.id))
    expect(affected.map(site => site.id).sort()).toEqual([...new Set(lost.flatMap(trip => trip.stops.map(stop => stop.siteId)))].sort())
    expect(affected.every(site => unchanged.unmet.find(entry => entry.siteId === site.id)?.code === 'vehicle')).toBe(true)
    // The headline numbers in the README, video and share card.
    expect([waiting(before), waiting(unchanged), waiting(current), affected.length]).toEqual([240, 960, 432, 10])
    expect(reviewPlan(next.snapshot, unchanged).ok).toBe(true)
    checkCounts(unchanged, next)
  })

  it.each([
    { type: 'delay', vanId: 'van-3', minutes: 90 }, { type: 'breakdown', vanId: 'van-2', minutes: 40 },
  ] as const)('moves only the affected van later for a $type of $minutes minutes', change => {
    const { next, before, unchanged } = report(change)
    const others = (plan: Plan) => plan.trips.filter(trip => trip.vanId !== change.vanId)
    const starts = (plan: Plan) => plan.trips.find(trip => trip.vanId === change.vanId)!.start
    expect(others(unchanged)).toEqual(others(before))
    expect(starts(unchanged)).toBe(starts(before) + change.minutes)
    expect(waiting(unchanged)).toBe(waiting(before) + carried(before.trips) - carried(unchanged.trips))
    expect(unchanged.unmet.filter(entry => waitingAt(before, entry.siteId) < total(entry)).every(entry =>
      entry.code === 'window' || entry.code === 'expiry')).toBe(true)
    // Review recalculates travel, hours, cost and counts with separate code.
    expect(reviewPlan(next.snapshot, unchanged).issues).toEqual([])
    checkSubset(unchanged, before)
    checkCounts(unchanged, next)
  })

  it('adds the detour to that stop and later stops on the same van when a road closes', () => {
    const change = { type: 'closure', siteId: 'site-16', minutes: 180 } as const
    const { next, before, unchanged } = report(change)
    const visits = (plan: Plan, vanId: string) => plan.trips.filter(trip => trip.vanId === vanId)
    for (const { id } of next.snapshot.world.vans) {
      const visited = visits(before, id).some(trip => trip.stops.some(stop => stop.siteId === change.siteId))
      if (visited) expect(visits(unchanged, id)).not.toEqual(visits(before, id))
      else expect(visits(unchanged, id)).toEqual(visits(before, id))
    }
    expect(reviewPlan(next.snapshot, unchanged).issues).toEqual([])
    checkSubset(unchanged, before)
    checkCounts(unchanged, next)
  })

  it('leaves every extra guest waiting, because loads stay the same', () => {
    const { next, before, unchanged } = report({ type: 'surge', siteId: 'site-3', added: 65 })
    expect(unchanged.trips).toEqual(before.trips)
    expect(waiting(unchanged)).toBe(waiting(before) + 65)
    expect(waitingAt(unchanged, 'site-3')).toBe(waitingAt(before, 'site-3') + 65)
    expect(unchanged.unmet.find(entry => entry.siteId === 'site-3')?.code).toBe('unplanned')
    checkCounts(unchanged, next)
  })

  it('leaves donated meals uncollected, so nobody is better or worse off', () => {
    const { next, before, unchanged } = report({ type: 'donation', meals: 150, readyIn: 50, usableFor: 170 })
    expect(unchanged.trips).toEqual(before.trips)
    expect(waiting(unchanged)).toBe(waiting(before))
    expect(unchanged.metrics.discarded).toBe(before.metrics.discarded + 150)
    checkCounts(unchanged, next)
  })

  it('counts people and meals once for random setbacks before and during a delivery round', () => {
    for (let index = 0; index < 60; index++) {
      const rng = random(9100 + index)
      const pick = (size: number) => 1 + Math.floor(rng() * size)
      let day = createDay(4000 + index * 7)
      day = dispatch(day, { type: 'plan', options: { policy: (['equal', 'low-income', 'welfare'] as const)[index % 3], routing: 'swarm' } })
      if (index % 4) {
        day = dispatch(day, { type: 'approve', taskId: day.proposal!.taskId })
        for (let step = 0; step < pick(9); step++) {
          const stop = day.snapshot.world.vans.flatMap(van => nextStop(day, van.id) ?? [])
            .sort((a, b) => a.arrive - b.arrive)[0]
          const vanId = day.approved!.plan.trips.find(trip => trip.stops.includes(stop))!.vanId
          if (stop.arrive > day.snapshot.world.now) day = dispatch(day, { type: 'advance', minutes: stop.arrive - day.snapshot.world.now })
          const planned = stop.portions.reduce((sum, portion) => sum + portion.meals, 0)
          day = dispatch(day, { type: 'deliver', vanId, stopId: stop.id, meals: step % 3 ? planned : Math.floor(planned / 2) })
          expect(day.events.at(-1)?.type).toBe('receipt-recorded')
        }
        if (rng() < .6) day = dispatch(day, { type: 'advance', minutes: pick(12) })
      }
      const change = ([
        { type: 'breakdown', vanId: `van-${pick(4)}` }, { type: 'breakdown', vanId: `van-${pick(4)}`, minutes: 10 + pick(120) },
        { type: 'delay', vanId: `van-${pick(4)}`, minutes: pick(120) }, { type: 'closure', siteId: `site-${pick(24)}`, minutes: 40 + pick(200) },
        { type: 'surge', siteId: `site-${pick(24)}`, added: pick(80) }, { type: 'donation', meals: 40 + pick(150), readyIn: 5, usableFor: 90 },
      ] as Disruption[])[index % 6]
      const { next, before, unchanged } = report(change, day)
      checkCounts(unchanged, next)
      checkSubset(unchanged, before, day.approved && day)
    }
  }, 45_000)
})

describe('one plan across screens', () => {
  it('shows Today’s replanned routes as the first draft in Review', () => {
    const { next, current } = report({ type: 'breakdown', vanId: 'van-2' })
    const reviewed = dispatch(next, { type: 'plan', options: reviewOptions(next) })
    expect(reviewed.options.dailyBudget).toBe(demoBudget)
    expect(reviewed.reviewTrace!.plans[0].trips).toEqual(current.trips)
    expect(forecastDay(reviewed).current).toBe(reviewed.reviewTrace!.plans[0])
    expect(reviewed.events.some(event => event.type === 'review-rejected')).toBe(true)
    expect(reviewed.proposal!.plan.metrics.cost).toBeLessThanOrEqual(demoBudget)
  })

  it('keeps the chosen rule after another setback', () => {
    const chosen = dispatch(createDay(), { type: 'plan', options: { policy: 'low-income', routing: 'central', dailyBudget: 900 } })
    const { next, current } = report({ type: 'delay', vanId: 'van-1', minutes: 45 }, chosen)
    expect(current.options).toMatchObject({ policy: 'low-income', routing: 'central' })
    expect(current.options.dailyBudget).toBeUndefined()
    expect(reviewOptions(next)).toMatchObject({ policy: 'low-income', routing: 'central', dailyBudget: demoBudget })
  })
})
