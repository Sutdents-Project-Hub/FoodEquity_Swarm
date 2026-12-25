import { describe, expect, it } from 'vitest'
import { applyChange, comparePolicies, dispatch, evaluatePlan, nextStop, startDay } from '../src/engine/coordinator'
import type { Command, DayState } from '../src/engine/coordinator'
import { forecastDay } from '../src/engine/forecast'
import type { Effect, Options, Plan, Snapshot, World } from '../src/engine/model'
import { importSites } from '../src/engine/own-csv'
import { findStops, newSetup, newVan, ownWorld } from '../src/engine/own-day'
import type { Setup } from '../src/engine/own-day'
import { reviewPlan } from '../src/engine/review'
import { planRoutes } from '../src/engine/routing'
import { availableAt, createWorld, initialSnapshot, neighbourhoods, random } from '../src/engine/world'
import { checkTotals, openWorker } from './support'

const short = 'name,neighbourhood,meals'
const long = `${short},opens,closes,low_income_percent`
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
/** Who gets what, by name, so that two lists in another order can be compared. */
function drops({ trips }: Plan, world: World) {
  const name = (id: string) => world.sites.find(site => site.id === id)!.name
  return trips.map(trip => trip.stops.map(stop => `${name(stop.siteId)} ${mealsAt(stop)} at ${stop.arrive}`))
}
const free = ['central', 'swarm'] as const
const each = (day: DayState, check: (plan: Plan, label: string) => void) => {
  for (const routing of free) for (const { policy, plan, rejections } of comparePolicies(day, routing)) {
    expect(plan, `${routing}, ${policy}: ${JSON.stringify(rejections)}`).toBeDefined()
    check(plan!, `${routing}, ${policy}`)
  }
}

describe('routes for a food bank’s own day', () => {
  it('leaves with a later batch when the first one cannot arrive in time', () => {
    const day = open([short, 'A,Annex,100'], [{ meals: 10, readyAt: 480, useBy: 510 }, { meals: 100, readyAt: 515, useBy: 840 }])
    each(day, (plan, label) => {
      expect(drops(plan, day.snapshot.world), label).toEqual([['A 100 at 540']])
      expect(plan.trips[0].loadAt, label).toBe(515)
    })
    // The same holds when the later batch is for another site, and when a van has two loads.
    const two = open([long, 'A,Annex,40,08:00,08:40,0', 'B,Annex,60,08:00,14:00,0'], [{ meals: 40, readyAt: 480, useBy: 530 }, { meals: 60, readyAt: 600, useBy: 840 }])
    each(two, (plan, label) => expect(plan.metrics.onTime, label).toBe(100))
  })

  it('comes home between two sites when that brings more meals over the whole day', () => {
    for (const capacity of [60, 50]) {
      const day = open([long, 'A,Annex,100,08:00,14:00,0', 'B,Annex,100,13:30,14:00,0'], 100, [capacity])
      each(day, (plan, label) => {
        expect(plan.metrics.onTime, `${label}, ${capacity}`).toBe(100)
        expect(plan.trips.map(trip => trip.stops.map(mealsAt)), `${label}, ${capacity}`).toEqual([[50], [50]])
        // A could take more, but the food is gone. Nothing was wrong with its hours.
        expect(plan.unmet.map(entry => entry.code), `${label}, ${capacity}`).toEqual(['share', 'share'])
      })
    }
  })

  it('shares equally when every plan brings the same number of meals, whatever the order of the rows', () => {
    const rows = ['A,Annex,300,08:00,14:00,0', 'B,Annex,300,08:00,14:00,0']
    const [one, other] = [rows, rows.toReversed()].map(sites => open([long, ...sites], 600, [100]))
    each(one, (plan, label) => expect(drops(plan, one.snapshot.world).flat().map(text => text.slice(0, 5)), label).toEqual(['A 100', 'B 100']))
    for (const routing of free) {
      const [first, second] = [one, other].map(day => comparePolicies(day, routing).map(({ plan }) => drops(plan!, day.snapshot.world)))
      expect(second).toEqual(first)
    }
  })

  it('splits a site into two useful drops, and never leaves food behind for the sake of a tidy one', () => {
    const large = open([short, 'A,Annex,301'], 301)
    each(large, (plan, label) => expect(plan.trips.map(trip => trip.stops.map(mealsAt)), label).toEqual([[291], [10]]))
    // Nine meals are fewer than ten, but nine people can still eat them.
    const small = open([long, 'A,Annex,20,09:00,12:00,0', 'B,Annex,20,07:00,07:30,0'], 19, [10])
    each(small, (plan, label) => {
      expect(plan.metrics.onTime, label).toBe(19)
      expect(plan.trips.map(trip => trip.stops.map(mealsAt)), label).toEqual([[10], [9]])
      expect(plan.unmet.map(entry => [entry.siteId, entry.code]), label).toEqual([['place-1', 'supply'], ['place-2', 'window']])
    })
  })

  it('feeds a site from two batches when the first trip should leave food behind for another site', () => {
    // B can only use the first batch, so every meal A takes from it is one that B misses. A x and B 60 - x leaves A
    // 60 - x of the second batch, and the second trip has room for 60. The best is x = 30: 90 meals.
    const day = open([long, 'A,Annex,60,08:00,10:25,100', 'B,Annex,60,10:30,10:32,0'], [{ meals: 60, readyAt: 480, useBy: 840 }, { meals: 60, readyAt: 600, useBy: 625 }], [60])
    each(day, (plan, label) => {
      expect(drops(plan, day.snapshot.world), label).toEqual([['A 30 at 496'], ['A 30 at 616', 'B 30 at 630']])
      expect(plan.metrics.onTime, label).toBe(90)
    })
  })
})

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
      const next = proposal!.plan.trips.filter(trip => trip.vanId === van.id && !day.snapshot.underway.some(kept => kept.vanId === van.id && kept.loadAt === trip.loadAt))
      expect((left[van.id] ?? 0) + next.length).toBeLessThanOrEqual(2)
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

describe('a van that is repaired before its driver starts', () => {
  const rows = [long, 'A,Annex,100,08:00,09:00,0', 'B,Annex,100,08:00,09:00,0', 'C,Annex,0,08:00,09:00,0']
  const early = () => {
    const setup = list(rows, 200, [1, 200])
    return ownWorld({ ...setup, vans: [setup.vans[0], { ...setup.vans[1], out: 600 }] })
  }

  it('does not leave before the shift, and Review checks that by itself', () => {
    const day = run(startDay(early()),
      { type: 'disrupt', change: { type: 'breakdown', vanId: 'van-2' } },
      { type: 'disrupt', change: { type: 'breakdown', vanId: 'van-2', minutes: 20 } })
    each(day, (plan, label) => expect(plan.trips.map(trip => trip.vanId), label).toEqual(['van-1', 'van-1']))
    // The same route planned for a van whose shift does start at 8:00.
    const sooner = structuredClone(day.snapshot)
    sooner.world.vans[1].shift = [480, sooner.world.vans[1].shift[1]]
    const plan = planRoutes(sooner, { policy: 'equal', routing: 'swarm', welfareWeight: 2.4 })
    expect(plan.trips.find(trip => trip.vanId === 'van-2')!.loadAt).toBe(500)
    expect(reviewPlan(day.snapshot, plan).issues.filter(issue => issue.vanId === 'van-2').map(issue => issue.code)).toContain('availability')
  })

  it('comes back at the same time for the planner and for Review, whatever was reported', () => {
    const next = random(4)
    const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1))
    const [van] = ownWorld(list(rows, 200, [200])).vans
    const valid = planRoutes(initialSnapshot(early()), { policy: 'equal', routing: 'central', welfareWeight: 2.4 })
    for (let round = 0; round < 300; round++) {
      let at = 480
      const shift: [number, number] = [int(32, 48) * 15, 840]
      const effects = Array.from({ length: int(1, 5) }, (): Effect => {
        at += int(0, 40)
        const minutes = int(1, 60)
        return { at, change: next() < .35 ? { type: 'delay', vanId: van.id, minutes }
          : { type: 'breakdown', vanId: van.id, ...(next() < .5 ? { minutes } : {}) } }
      })
      const ready = availableAt({ ...van, shift }, effects, at)
      const label = JSON.stringify({ shift, effects })
      const late = effects.reduce((from, { at, change }) => change.type === 'delay' ? Math.max(from, at) + change.minutes : from, shift[0])
      expect(ready, label).toBeGreaterThanOrEqual(late)
      // A route that leaves at that minute passes, and one that leaves a minute sooner does not.
      const world = early()
      const snapshot = { ...initialSnapshot({ ...world, now: at, vans: world.vans.map(other => other.id === van.id ? { ...van, shift } : other) }), effects }
      const [trip] = valid.trips
      const tooEarly = (loadAt: number) => reviewPlan(snapshot, { ...valid, trips: [{ ...trip, vanId: van.id, start: loadAt, loadAt }] })
        .issues.some(issue => issue.code === 'availability')
      if (ready < 1440) {
        expect(tooEarly(ready), label).toBe(false)
        if (ready > at) expect(tooEarly(ready - 1), label).toBe(true)
      }
    }
  })
})

describe('a spending limit', () => {
  const affordable = (snapshot: Snapshot, dailyBudget: number, policy: Options['policy'] = 'equal') => free.map(routing => {
    const { proposal, rejections } = evaluatePlan(snapshot, { policy, routing, welfareWeight: 2.4, dailyBudget })
    const plan = proposal?.plan
    if (plan) expect(plan.metrics.cost).toBeLessThanOrEqual(dailyBudget + 1e-8)
    return { onTime: plan?.metrics.onTime ?? 0, label: `$${dailyBudget} ${JSON.stringify(rejections.map(issues => issues.map(issue => issue.code)))}` }
  })

  it('leaves the van fleet a route when only one of two fits', () => {
    const day = open([long, 'A,Annex,100,08:00,12:00,0', 'B,Annex,100,08:00,12:00,100', 'North Hall,Annex,0,08:00,12:00,100'], 200, [100, 100])
    for (const budget of [25, 40, 47]) for (const { onTime, label } of affordable(day.snapshot, budget)) expect(onTime, label).toBe(budget < 46 ? 100 : 200)
  })

  it('never stops the van fleet from planning anything when central planning finds a route', () => {
    const next = random(25)
    const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1))
    const days = Array.from({ length: 12 }, (_, round) => round % 4 === 3 ? initialSnapshot(createWorld(20261000 + round)) : open([long, ...Array.from({ length: int(2, 7) }, (_, index) => {
      const opens = int(16, 22) * 30
      const time = (at: number) => `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`
      return `Site ${index},${neighbourhoods[int(0, neighbourhoods.length - 1)].name},${int(10, 120)},${time(opens)},${time(opens + int(2, 8) * 30)},${int(0, 4) * 25}`
    })], int(50, 400), Array.from({ length: int(1, 3) }, () => int(2, 10) * 20)).snapshot)
    let limited = 0
    for (const [round, snapshot] of days.entries()) {
      const { cost, onTime: most } = planRoutes(snapshot, { policy: 'equal', routing: 'central', welfareWeight: 2.4 }).metrics
      for (const share of [.25, .5, .75]) {
        const [central, swarm] = affordable(snapshot, Math.round(cost * share), 'equal')
        if (central.onTime) expect(swarm.onTime, `day ${round}, ${swarm.label}`).toBeGreaterThan(0)
        if (central.onTime && central.onTime < most) limited++
      }
    }
    expect(limited).toBeGreaterThan(10)
  }, 30_000)
})

describe('what the vans traded', () => {
  const options: Options = { policy: 'equal', routing: 'swarm', welfareWeight: 2.4 }

  it('counts only sites that ended up on another van', () => {
    const alone = open([long, 'A,Annex,100,08:00,14:00,0', 'B,Annex,100,08:00,14:00,100', 'C,Annex,0,08:00,14:00,0'],
      [{ meals: 100, readyAt: 480, useBy: 510 }, { meals: 100, readyAt: 600, useBy: 780 }], [100])
    const plan = planRoutes(alone.snapshot, options)
    expect([plan.bids > 0, plan.trades]).toEqual([true, 0])
    const next = random(9)
    let traded = 0
    for (let round = 0; round < 8; round++) {
      const rows = Array.from({ length: 9 }, (_, index) => `Site ${index},${neighbourhoods[Math.floor(next() * neighbourhoods.length)].name},${20 + Math.floor(next() * 80)}`)
      const plan = planRoutes(open([short, ...rows], 500, [120, 120, 200]).snapshot, options)
      expect(plan.trades).toBeLessThanOrEqual(new Set(plan.trips.flatMap(trip => trip.stops.map(stop => stop.siteId))).size)
      if (plan.trades) traded++
      expect(planRoutes(open([short, ...rows], 500, [120]).snapshot, options).trades).toBe(0)
    }
    expect(traded).toBeGreaterThan(0)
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

describe('random own days', () => {
  it('keep every limit, use up what can be delivered, and do not depend on the order of the lists', () => {
    const next = random(20261225)
    const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1))
    const pick = <T,>(values: T[]) => values[int(0, values.length - 1)]
    for (let round = 0; round < 15; round++) {
      const setup = newSetup()
      for (let index = int(1, 12); index > 0; index--) {
        const { id, point } = pick(neighbourhoods)
        const opens = int(24, 48) * 15
        setup.sites.push({ id: `place-${setup.sites.length + 1}`, name: `${pick([...'ABCDEF'])}${index}`, neighbourhoodId: id, point, meals: int(1, 150), opens, closes: opens + int(2, 16) * 15, lowIncome: pick([0, 20, 50, 100]) })
      }
      setup.vans = Array.from({ length: int(1, 3) }, () => ({ ...newVan(), capacity: pick([10, 40, 100, 300]), out: pick([420, 480, 540]), back: pick([780, 840, 960]) }))
      setup.food = Array.from({ length: int(1, 4) }, () => { const readyAt = pick([420, 480, 510, 600]); return { meals: int(5, 300), readyAt, useBy: readyAt + pick([45, 90, 240, 400]) } })
      expect(findStops(setup)).toEqual([])
      const mixed = { ...setup, sites: setup.sites.toReversed().map((site, index) => ({ ...site, id: `place-${index + 1}` })), food: setup.food.toReversed() }
      const [world, turned] = [setup, mixed].map(value => ownWorld(value))
      for (const policy of ['equal', 'low-income', 'welfare'] as const) for (const routing of ['fixed', 'central', 'swarm'] as const) {
        const label = `round ${round}, ${policy}, ${routing}`
        const snapshot = initialSnapshot(world)
        const plan = planRoutes(snapshot, { policy, routing, welfareWeight: 2.4 })
        const { issues } = reviewPlan(snapshot, plan)
        expect(issues.filter(issue => issue.code !== 'no-service'), label).toEqual([])
        checkTotals(plan, label)
        for (const van of world.vans) expect(plan.trips.filter(trip => trip.vanId === van.id).length, label).toBeLessThanOrEqual(2)
        expect(drops(planRoutes(initialSnapshot(turned), { policy, routing, welfareWeight: 2.4 }), turned), label).toEqual(drops(plan, world))
      }
    }
  }, 60_000)
})
