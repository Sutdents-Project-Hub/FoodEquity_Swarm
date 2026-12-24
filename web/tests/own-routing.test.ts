import { describe, expect, it } from 'vitest'
import { applyChange, comparePolicies, dispatch, evaluatePlan, nextStop, startDay } from '../src/engine/coordinator'
import type { Command, DayState } from '../src/engine/coordinator'
import { forecastDay } from '../src/engine/forecast'
import type { Options } from '../src/engine/model'
import { importSites } from '../src/engine/own-csv'
import { newSetup, newVan, ownWorld } from '../src/engine/own-day'
import type { Setup } from '../src/engine/own-day'
import { reviewPlan } from '../src/engine/review'
import { planRoutes } from '../src/engine/routing'
import { createWorld, initialSnapshot } from '../src/engine/world'
import { openWorker } from './support'

const short = 'name,neighbourhood,meals'
type Food = { meals: number; readyAt: number; useBy: number }[]

/** A day typed the way a food bank types it: a list of sites, food and the size of each van. */
function list(rows: string[], food: number | Food, capacities = [300]): Setup {
  const { setup, problems } = importSites(rows.join('\n'), newSetup(), () => undefined)
  expect(problems).toEqual([])
  return { ...setup, vans: capacities.map(capacity => ({ ...newVan(), capacity })), food: typeof food === 'number' ? [{ meals: food, readyAt: 480, useBy: 840 }] : food }
}
const open = (...of: Parameters<typeof list>) => startDay(ownWorld(list(...of)))
const run = (day: DayState, ...commands: Command[]) => commands.reduce(dispatch, day)
const mealsAt = (stop: { portions: { meals: number }[] }) => stop.portions.reduce((sum, portion) => sum + portion.meals, 0)

describe('two loads a day for each van, whatever plan they belong to', () => {
  const options: Options = { policy: 'equal', routing: 'swarm', welfareWeight: 2.4 }
  const approve = (day: DayState) => {
    const planned = run(day, { type: 'plan', options })
    return planned.proposal ? run(planned, { type: 'approve', taskId: planned.proposal.taskId }) : planned
  }
  const confirm = (day: DayState) => {
    const stop = nextStop(day, 'van-1')!
    return run(day, { type: 'advance', minutes: stop.arrive - day.snapshot.world.now }, { type: 'deliver', vanId: 'van-1', stopId: stop.id, meals: mealsAt(stop) })
  }

  it('plans no third trip after a setback, and Review counts for itself', () => {
    let day = confirm(confirm(approve(open([short, '東站,Annex,900'], 900))))
    expect(day.snapshot.receipts.map(receipt => [receipt.at, receipt.portions.reduce((sum, portion) => sum + portion.meals, 0)])).toEqual([[540, 300], [577, 300]])
    day = run(day, { type: 'disrupt', change: { type: 'surge', siteId: 'place-1', added: 20 } })
    expect(day.snapshot.departed).toEqual({ 'van-1': 2 })
    const planned = run(day, { type: 'plan', options })
    expect(planned.proposal).toBeUndefined()
    expect(planned.reviewTrace!.plans.flatMap(plan => plan.unmet.map(entry => entry.code))).toEqual(['trips', 'trips', 'trips'])
    expect(forecastDay({ day: planned }).blocked).toBe('trips')
    // A plan made as if the van had loads left is turned down by Review alone.
    const forgotten = planRoutes({ ...day.snapshot, departed: {} }, options)
    expect(forgotten.trips).toHaveLength(1)
    expect(reviewPlan(day.snapshot, forgotten).issues.map(issue => issue.code)).toContain('van')
    // Tomorrow every van starts again.
    expect(run(day, { type: 'advance', minutes: 1440 }, { type: 'next-day' }).snapshot.departed).toEqual({})
  })

  it('keeps the second load for a replan when only the first one has left', () => {
    let day = confirm(approve(open([short, '東站,Annex,900'], 900)))
    day = approve(run(day, { type: 'disrupt', change: { type: 'surge', siteId: 'place-1', added: 20 } }))
    expect(day.snapshot.departed).toEqual({ 'van-1': 1 })
    expect(day.approved!.plan.trips).toHaveLength(1)
    // A load that has not left the depot yet is not used up.
    const waiting = run(approve(open([short, '東站,Annex,900'], 900)), { type: 'disrupt', change: { type: 'surge', siteId: 'place-1', added: 20 } })
    expect(waiting.snapshot.departed).toEqual({})
    expect(approve(waiting).approved!.plan.trips).toHaveLength(2)
  })

  it('counts loads on the simulated day too', () => {
    let day = startDay(createWorld())
    day = run(day, { type: 'plan', options })
    day = run(day, { type: 'approve', taskId: day.proposal!.taskId }, { type: 'advance', minutes: 40 }, { type: 'disrupt', change: { type: 'delay', vanId: 'van-1', minutes: 20 } })
    const left = Object.fromEntries(Object.entries(day.snapshot.departed))
    expect(Object.values(left).some(Boolean)).toBe(true)
    const { proposal } = evaluatePlan(day.snapshot, options)
    for (const van of day.snapshot.world.vans) {
      expect((left[van.id] ?? 0) + proposal!.plan.trips.filter(trip => trip.vanId === van.id).length).toBeLessThanOrEqual(2)
    }
  })
})

describe('a report that does not fit the day', () => {
  const plan = { type: 'plan', options: { policy: 'equal', routing: 'swarm', welfareWeight: 2.4 } } as const

  it('changes nothing at all: not the clock, not the routes, and not after a reload', async () => {
    const page = await openWorker({ format: 1, world: ownWorld(list([short, 'A,Annex,301'], 301)), commands: [] })
    page.send(plan)
    page.send({ type: 'approve', taskId: page.day.proposal!.taskId })
    const before = structuredClone({ snapshot: page.day.snapshot, approved: page.day.approved, forecast: page.forecast })
    const unchanged = (state: typeof page, label: string) => {
      expect(state.day.events.at(-1)!.type, label).toBe('action-rejected')
      expect(state.day.events.some(event => event.type === 'time-advanced'), label).toBe(false)
      expect({ snapshot: state.day.snapshot, approved: state.day.approved, forecast: state.forecast }, label).toEqual(before)
      expect(state.forecast.current!.metrics.onTime, label).toBe(301)
    }
    // At 13:45, meals ready in 30 minutes arrive after the vans are back.
    page.send({ type: 'disrupt', change: { type: 'donation', meals: 50, readyIn: 30, usableFor: 120 }, at: 825 })
    unchanged(page, 'too late for the donation')
    for (const at of [0, 479, 840, 1440]) {
      page.send({ type: 'disrupt', change: { type: 'delay', vanId: 'van-1', minutes: 10 }, at })
      unchanged(page, `at ${at}`)
    }
    unchanged(await page.reload(), 'after a reload')
  })

  it('moves the clock and applies the change together when it does fit', async () => {
    const change = { type: 'donation', meals: 50, readyIn: 30, usableFor: 120 } as const
    const report = async (...commands: Command[]) => {
      const page = await openWorker({ format: 1, world: ownWorld(list([short, 'A,Annex,301'], 301)), commands: [] })
      page.send(plan)
      page.send({ type: 'approve', taskId: page.day.proposal!.taskId })
      for (const command of commands) page.send(command)
      return page
    }
    const apart = await report({ type: 'advance', minutes: 50 }, { type: 'disrupt', change })
    const together = await report({ type: 'disrupt', change, at: 530 })
    expect(together.day.snapshot.world.now).toBe(530)
    expect(together.day.events.slice(-3).map(event => event.type)).toEqual(['time-advanced', 'dispatch-suspended', 'disruption-applied'])
    // The same day, and the same plan to compare with, as moving the clock by hand first.
    expect(together.day.snapshot).toEqual(apart.day.snapshot)
    expect(together.forecast).toEqual(apart.forecast)
    expect((await together.reload()).forecast).toEqual(together.forecast)
  })
})

describe('low-income requests on an own day', () => {
  const percent = 'name,neighbourhood,meals,low_income_percent'

  it('counts extra guests with the share a person typed, also where nobody was expected', () => {
    const surge = (added: number) => ({ type: 'surge', siteId: 'place-1', added }) as const
    const day = open([percent, '東站,Annex,0,100', '北站,Annex,20,0'], 20)
    const { sites } = applyChange(day.snapshot, surge(20)).world
    expect(sites.map(site => site.requests)).toEqual([{ lowIncome: 20, other: 0 }, { lowIncome: 0, other: 20 }])
    const [equal, first] = comparePolicies(run(day, { type: 'disrupt', change: surge(20) }))
    expect([equal, first].map(({ plan }) => plan!.metrics.lowIncomeCoverage)).toEqual([.5, 1])
    expect(first.plan!.trips.flatMap(trip => trip.stops).map(stop => [stop.siteId, mealsAt(stop)])).toEqual([['place-1', 20]])
    // Rounding is settled over all guests, so many small reports add up to the same share as one large one.
    const base = open([percent, 'A,Annex,3,14.4'], 20).snapshot
    const once = applyChange(base, surge(47)).world.sites[0].requests
    const often = Array.from({ length: 47 }, () => surge(1)).reduce(applyChange, base).world.sites[0].requests
    expect(once).toEqual({ lowIncome: 7, other: 43 })
    expect(often).toEqual(once)
    for (const share of [0, 100]) {
      const [site] = applyChange(open([percent, `A,Annex,7,${share}`], 20).snapshot, surge(5)).world.sites
      expect(site.requests).toEqual(share ? { lowIncome: 12, other: 0 } : { lowIncome: 0, other: 12 })
    }
  })

  it('leaves the simulated day as recorded', () => {
    const snapshot = initialSnapshot(createWorld())
    const [site] = snapshot.world.sites
    const { requests } = applyChange(snapshot, { type: 'surge', siteId: site.id, added: 30 }).world.sites[0]
    expect(requests.lowIncome - site.requests.lowIncome).toBe(Math.round(30 * site.requests.lowIncome / (site.requests.lowIncome + site.requests.other)))
  })
})
