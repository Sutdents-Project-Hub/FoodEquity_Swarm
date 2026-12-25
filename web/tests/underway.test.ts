import { describe, expect, it } from 'vitest'
import { dispatch, exportSession, liveMetrics, restoreSession, snapshotAtCurrentPositions, startDay } from '../src/engine/coordinator'
import type { Command, DayState } from '../src/engine/coordinator'
import { forecastDay, step } from '../src/engine/forecast'
import type { Disruption, Options, Plan, Snapshot } from '../src/engine/model'
import { importSites } from '../src/engine/own-csv'
import { findStops, newSetup, newVan, ownWorld } from '../src/engine/own-day'
import type { Vehicle } from '../src/engine/own-day'
import { reviewPlan } from '../src/engine/review'
import { planRoutes } from '../src/engine/routing'
import { createWorld, neighbourhoods, random } from '../src/engine/world'
import { checkTotals, upcoming, waitingAt } from './support'

const equal: Options = { policy: 'equal', routing: 'swarm', welfareWeight: 2.4 }
function run(day: DayState, ...commands: Command[]) {
  for (const command of commands) {
    day = dispatch(day, command)
    expect(day.events.at(-1)!.type, JSON.stringify([command, day.events.at(-1)!.data])).not.toBe('action-rejected')
  }
  return day
}
function approve(day: DayState, options: Options = equal) {
  const planned = run(day, { type: 'plan', options })
  expect(planned.proposal, JSON.stringify(planned.events.slice(-2))).toBeDefined()
  return run(planned, { type: 'approve', taskId: planned.proposal!.taskId })
}
/** Drives to the next stop of any van and confirms it. */
function confirmNext(day: DayState, late = 0) {
  const [{ vanId, stop, meals }] = upcoming(day)
  const minutes = stop.arrive + late - day.snapshot.world.now
  return run(day, ...minutes > 0 ? [{ type: 'advance', minutes } as const] : [], { type: 'deliver', vanId, stopId: stop.id, meals })
}
/** Every stop that a van on the road still has to make. */
const onTheRoad = ({ underway }: Snapshot) => underway.flatMap(({ vanId, stops }) => stops.map(({ id, siteId, arrive, portions }) => ({ vanId, id, siteId, arrive, portions })))
const stopsOf = ({ trips }: Plan, vanId: string) => trips.filter(trip => trip.vanId === vanId).flatMap(trip => trip.stops)

const rows = 'name,neighbourhood,meals,opens,closes,low_income_percent'
function food(lines: string[], vans: (number | Partial<Vehicle>)[], batches: { meals: number; readyAt?: number; useBy?: number }[]) {
  const { setup, problems } = importSites([rows, ...lines].join('\n'), newSetup(), () => undefined)
  expect(problems).toEqual([])
  const day = { ...setup, vans: vans.map(van => ({ ...newVan(), ...typeof van === 'number' ? { capacity: van } : van })), food: batches.map(batch => ({ readyAt: 480, useBy: 840, ...batch })) }
  expect(findStops(day)).toEqual([])
  return startDay(ownWorld(day))
}

describe('a van on the road when something changes', () => {
  const small = () => food(['A,Annex,100,08:00,12:00,0', 'B,Annex,100,08:00,12:00,100', 'North Hall,Annex,0,08:00,12:00,100'], [100], [{ meals: 200 }])
  const surge = { type: 'disrupt', at: 524, change: { type: 'surge', siteId: 'place-3', added: 5 } } as const

  it('keeps its last drop when guests turn up somewhere else', () => {
    const before = confirmNext(approve(small()))
    const [, second] = before.approved!.plan.trips
    expect([second.depart, second.stops[0].arrive]).toEqual([522, 533])
    const timeline = step({ day: before }, surge)
    const { unchanged, current } = forecastDay(timeline)
    expect([unchanged, current].map(plan => plan!.metrics.onTime)).toEqual([200, 200])
    const replanned = approve(timeline.day)
    const { plan } = replanned.approved!
    expect(plan.trips.map(trip => trip.stops.map(({ siteId, arrive, portions }) => [siteId, arrive, portions]))).toEqual([[[second.stops[0].siteId, 533, second.stops[0].portions]]])
    expect([plan.metrics.onTime, waitingAt(plan, 'place-3')]).toEqual([200, 5])
    // The whole trip still costs the same, and no van has a third load.
    expect(plan.metrics.cost).toBeCloseTo(before.approved!.plan.metrics.cost, 3)
    expect(replanned.snapshot.departed).toEqual({ 'van-1': 2 })
    const finished = confirmNext(replanned)
    expect(finished.snapshot.receipts.map(receipt => [receipt.at, receipt.siteId])).toEqual([[496, 'place-1'], [533, 'place-2']])
  })

  it('is checked by Review, which does not accept a plan that takes its stops away', () => {
    const { snapshot } = run(confirmNext(approve(small())), surge)
    const { proposal } = run(run(confirmNext(approve(small())), surge), { type: 'plan', options: equal })
    const codes = (plan: Plan) => reviewPlan(snapshot, plan).issues.map(issue => issue.code)
    expect(codes(proposal!.plan)).toEqual([])
    expect(codes({ ...proposal!.plan, trips: [] })).toContain('underway')
    const altered = structuredClone(proposal!.plan)
    altered.trips[0].stops[0].portions[0].meals -= 1
    expect(codes(altered)).toContain('underway')
    // A made-up road is not taken from the snapshot either: Review drives it again.
    const quick = structuredClone({ snapshot, plan: proposal!.plan })
    for (const trip of [quick.snapshot.underway[0], quick.plan.trips[0]]) { trip.legs[0].arrive -= 3; trip.stops[0].ready -= 3; trip.stops[0].arrive -= 3 }
    expect(reviewPlan(quick.snapshot, quick.plan).issues.map(issue => issue.code)).toContain('arrival')
  })

  it('loses its stops only when it cannot go on, and arrives later when it is held up', () => {
    const day = confirmNext(approve(small()))
    const plan = (change: Disruption) => approve(run(day, { type: 'disrupt', at: 524, change })).approved!.plan
    expect(stopsOf(plan({ type: 'delay', vanId: 'van-1', minutes: 20 }), 'van-1').map(stop => stop.arrive)).toEqual([553])
    expect(stopsOf(plan({ type: 'breakdown', vanId: 'van-1', minutes: 45 }), 'van-1').map(stop => stop.arrive)).toEqual([578])
    // The van had left before the road closed.
    expect(stopsOf(plan({ type: 'closure', siteId: 'place-2', minutes: 60 }), 'van-1').map(stop => stop.arrive)).toEqual([533])
    for (const change of [{ type: 'breakdown', vanId: 'van-1' }, { type: 'delay', vanId: 'van-1', minutes: 400 }] as const) {
      const stopped = run(day, { type: 'disrupt', at: 524, change })
      expect(stopped.snapshot.underway).toEqual([])
      expect(stopped.snapshot.holds.map(hold => hold.meals)).toEqual([100])
      expect(run(stopped, { type: 'plan', options: equal }).proposal!.plan.trips).toEqual([])
    }
  })

  it('gets food from the road no second time, also when a limit is already spent', () => {
    const day = run(confirmNext(approve(food(['A,Annex,100,08:00,12:00,0', 'B,Annex,100,08:00,12:00,100', 'C,Annex,100,08:00,12:00,0'], [100, 100], [{ meals: 300 }]))), { type: 'advance', minutes: 1 })
    const left = day.snapshot.world.now
    const changed = run(day, { type: 'disrupt', change: { type: 'surge', siteId: 'place-1', added: 40 } })
    const kept = onTheRoad(changed.snapshot)
    expect(kept.length).toBeGreaterThan(0)
    for (const dailyBudget of [undefined, 30, 1]) {
      const { plan, review } = run(changed, { type: 'plan', options: { ...equal, dailyBudget } }).proposal!
      expect(review.issues).toEqual([])
      checkTotals(plan)
      expect(onTheRoad({ ...changed.snapshot, underway: plan.trips.filter(trip => trip.depart <= left) })).toEqual(kept)
      if (dailyBudget === 1) expect(plan.trips.filter(trip => trip.depart > left)).toEqual([])
    }
  })
})

/** Drives to the next stop of a van and hands over that many meals. */
function hand(day: DayState, vanId: string, meals: number) {
  const { stop } = upcoming(day).find(next => next.vanId === vanId)!
  const minutes = stop.arrive - day.snapshot.world.now
  return run(day, ...minutes > 0 ? [{ type: 'advance', minutes } as const] : [], { type: 'deliver', vanId, stopId: stop.id, meals })
}

describe('what is on board, and the way home', () => {
  it('comes back with the van, all at the same time, before another van can load it', () => {
    // Van 1 has 200 meals and hands over 20 at the first stop. Van 2 starts at 9:00.
    let day = approve(food(['A,Annex,100,08:00,09:00,0', 'B,Annex,100,08:00,09:00,0', 'North Hall,Annex,0,08:00,09:55,0'], [200, { capacity: 200, out: 540 }], [{ meals: 200 }]))
    day = hand(day, 'van-1', 20)
    day = approve(run(day, { type: 'disrupt', change: { type: 'surge', siteId: 'place-3', added: 100 } }))
    expect(day.approved!.plan.metrics.onTime).toBe(200)
    const timeline = step({ day }, { type: 'disrupt', at: 499, change: { type: 'delay', vanId: 'van-1', minutes: 75 } })
    const { snapshot } = timeline.day
    // It can move on at 9:34 and is 11 minutes away.
    expect(snapshot.holds).toEqual([{ vanId: 'van-1', batchId: 'batch-1', meals: 180, until: 585 }])
    expect(forecastDay(timeline).unchanged!.metrics.onTime).toBe(20)
    expect(run(timeline.day, { type: 'plan', options: equal }).proposal).toBeUndefined()

    // Review knows it without the planner: here the food seems to be back as soon as the van can move, or right away.
    for (const until of [574, 499]) {
      const early: Snapshot = { ...snapshot, holds: [{ ...snapshot.holds[0], until }] }
      const plan = planRoutes({ ...early, homeward: early.homeward.map(trip => ({ ...trip, returnAt: until })) }, equal)
      expect(plan.trips.map(trip => trip.vanId)).toEqual(['van-2'])
      expect(reviewPlan(early, plan).issues.map(issue => issue.code)).toContain('cargo')
      const rushed = { ...early, homeward: early.homeward.map(trip => ({ ...trip, returnAt: until })) }
      expect(reviewPlan(rushed, plan).issues.map(issue => issue.code)).toEqual(expect.arrayContaining(['return', 'cargo']))
    }
  })

  it('pays for the last stop and the way home once, also when no other trip follows', () => {
    const limited: Options = { ...equal, dailyBudget: 43 }
    const start = approve(food(['A,Annex,100,08:00,12:00,0', 'B,Annex,0,08:00,12:00,0'], [100], [{ meals: 200 }]), limited)
    const one = start.approved!.plan.metrics.cost
    const day = run(hand(start, 'van-1', 100), { type: 'disrupt', change: { type: 'surge', siteId: 'place-2', added: 100 } })
    // Two trips of 37 minutes on the same road cost twice as much, which is over the limit.
    expect(run(day, { type: 'plan', options: limited }).proposal).toBeUndefined()
    expect(run(day, { type: 'plan', options: { ...limited, dailyBudget: 47 } }).proposal!.plan.metrics).toMatchObject({ onTime: 200, cost: expect.closeTo(2 * one, 2) })
    expect(one).toBeCloseTo(23.31, 2)

    const given = run(hand(approve(food(['A,Annex,100,08:00,12:00,0'], [100], [{ meals: 100 }])), 'van-1', 100), { type: 'disrupt', change: { type: 'donation', meals: 30, readyIn: 0, usableFor: 180 } })
    const finished = approve(given)
    expect(finished.approved!.plan).toMatchObject({ trips: [], metrics: { cost: expect.closeTo(one, 2) } })
    expect(liveMetrics(run(finished, { type: 'advance', minutes: 21 })).cost).toBeCloseTo(one, 2)
  })

  it('does not count on food that is stuck on a van, with or without a new plan', () => {
    let day = hand(approve(food(['A,Annex,100,08:00,12:00,0'], [{ capacity: 100, back: 520 }, { capacity: 100, out: 510 }], [{ meals: 100 }])), 'van-1', 0)
    day = approve(run(day, { type: 'disrupt', change: { type: 'surge', siteId: 'place-1', added: 5 } }))
    expect(day.approved!.plan.trips.map(({ vanId, loadAt, stops }) => [vanId, loadAt, stops[0].arrive])).toEqual([['van-2', 517, 533]])
    const timeline = step({ day }, { type: 'disrupt', at: 498, change: { type: 'breakdown', vanId: 'van-1' } })
    const { unchanged, current } = forecastDay(timeline)
    expect([unchanged, current].map(plan => [plan!.metrics.onTime, waitingAt(plan!, 'place-1')])).toEqual([[0, 105], [0, 105]])
    expect(reviewPlan(timeline.day.snapshot, unchanged).issues.map(issue => issue.code)).not.toContain('cargo')
    // Once it is repaired, the food comes back and the other van takes it out.
    const repaired = approve(run(timeline.day, { type: 'disrupt', at: 500, change: { type: 'breakdown', vanId: 'van-1', minutes: 20 } }))
    expect(repaired.approved!.plan.trips.map(({ vanId, loadAt, stops }) => [vanId, loadAt, stops[0].arrive])).toEqual([['van-2', 531, 547]])
  })

  it('takes the time a drop needs, also when the van breaks down there and a short repair is known later', () => {
    // With all meals handed over, or with 80 of them still on board.
    for (const [stock, given] of [[100, 20], [200, 100]]) {
      const start = approve(food(['A,Annex,100,08:00,08:20,0', 'B,Annex,0,08:00,08:50,0'], [100, { capacity: 100, out: 570 }], [{ meals: stock }]))
      const day = run(hand(start, 'van-1', given), { type: 'disrupt', at: 497, change: { type: 'breakdown', vanId: 'van-1' } },
        { type: 'disrupt', at: 498, change: { type: 'breakdown', vanId: 'van-1', minutes: 2 } }, { type: 'disrupt', at: 499, change: { type: 'surge', siteId: 'place-2', added: 80 } })
      const { snapshot } = day
      // It arrived at 8:16, so it can leave at 8:26 and is back at 8:37. B closes before it could be there.
      expect(snapshot.homeward.map(({ returnAt }) => returnAt)).toEqual([517])
      expect(run(day, { type: 'plan', options: equal }).proposal).toBeUndefined()

      const early: Snapshot = { ...snapshot, holds: snapshot.holds.map(hold => ({ ...hold, until: 511 })),
        homeward: snapshot.homeward.map(trip => ({ ...trip, returnAt: 511, legs: trip.legs.map(leg => ({ ...leg, depart: 500, arrive: 511 })) })), anchors: { 'van-1': { ...snapshot.anchors['van-1'], until: 511 } } }
      const plan = planRoutes(early, equal)
      expect(plan.trips.map(({ vanId, loadAt }) => [vanId, loadAt])).toEqual([['van-1', 511]])
      expect(reviewPlan(early, plan).issues.map(issue => issue.code)).toEqual(expect.arrayContaining(['return', 'availability', ...given < 100 ? ['cargo'] : []]))
    }
  })

  it('counts a road closure also between two sites at the same point', () => {
    const start = () => approve(food(['A,Annex,100,08:00,08:20,0', 'B,Annex,100,08:00,12:00,0'], [200], [{ meals: 200 }]))
    const arrivals = (day: DayState) => day.snapshot.underway.flatMap(trip => trip.stops.map(({ siteId, arrive }) => [siteId, arrive]))
    const closed = (at: number, minutes: number) => ({ type: 'disrupt', at, change: { type: 'closure', siteId: 'place-2', minutes } }) as const
    // The van leaves A at 8:26. The road to B stays closed until 9:17, so the detour takes the full 25 minutes.
    expect(arrivals(run(confirmNext(start()), closed(497, 60)))).toEqual([['place-2', 531]])
    // The road opens at 8:27. A van that leaves at 8:26 loses a minute, and one that hands over 3 minutes late loses none.
    const short = run(start(), closed(495, 12))
    expect(arrivals(short)).toEqual([['place-1', 496], ['place-2', 507]])
    expect(arrivals(hand(run(approve(short), { type: 'advance', minutes: 4 }), 'van-1', 100))).toEqual([['place-2', 509]])
    // A van that already waits outside B takes no detour.
    const outside = run(confirmNext(start()), { type: 'disrupt', at: 510, change: { type: 'delay', vanId: 'van-1', minutes: 20 } })
    expect(arrivals(outside)).toEqual([['place-2', 530]])
    expect(arrivals(run(outside, closed(512, 60)))).toEqual([['place-2', 530]])
  })

  describe('that another van was going to load', () => {
    // Van 1 hands over 20 of 100 meals at B and still has to go to A. Van 2 is to take the other 80 to C.
    const start = () => approve(run(hand(approve(food(['A,Annex,100,08:00,09:00,0', 'B,Annex,100,08:00,08:25,0', 'C,Annex,0,08:00,10:00,0'],
      [{ capacity: 200, back: 530 }, { capacity: 200, out: 520 }], [{ meals: 200 }])), 'van-1', 20), { type: 'disrupt', change: { type: 'surge', siteId: 'place-3', added: 80 } }))
    const blocked = (day: DayState) => forecastDay({ day }).handovers['van-2'].blocked

    it('stays on the first van until its drops are confirmed', () => {
      const day = start()
      expect(day.approved!.plan.trips.map(({ vanId, loadAt, stops }) => [vanId, loadAt, stops[0].siteId, stops[0].arrive])).toEqual([['van-1', 480, 'place-1', 506], ['van-2', 527, 'place-3', 543]])
      expect(blocked(day)).toBe('order')
      expect(forecastDay({ day }).current!.metrics.onTime).toBe(200)

      const waited = run(day, { type: 'advance', minutes: 543 - 496 })
      const { receipts, holds, underway, homeward, planned } = snapshotAtCurrentPositions(waited)
      const meals = [...receipts, ...underway.flatMap(trip => trip.stops)].flatMap(item => item.portions).concat(holds as never).reduce((sum, item) => sum + item.meals, 0)
      expect([meals, homeward.map(trip => trip.vanId), planned!.trips.map(trip => trip.vanId)]).toEqual([200, ['van-1'], []])
      const { stop } = upcoming(waited).find(({ vanId }) => vanId === 'van-2')!
      expect(dispatch(waited, { type: 'deliver', vanId: 'van-2', stopId: stop.id, meals: 80 }).events.at(-1)!.type).toBe('action-rejected')
      expect(blocked(waited)).toBe('load')
      expect(waitingAt(forecastDay({ day: waited }).current!, 'place-3')).toBe(80)

      // With the drop at A confirmed on time, everything goes as planned.
      const confirmed = hand(day, 'van-1', 100)
      expect(blocked(confirmed)).toBeUndefined()
      expect(hand(confirmed, 'van-2', 80).snapshot.receipts.map(({ siteId, at }) => [siteId, at])).toEqual([['place-2', 496], ['place-1', 506], ['place-3', 543]])
    })

    it('can be planned again for when that van is back', () => {
      const timeline = step({ day: start() }, { type: 'disrupt', at: 534, change: { type: 'donation', meals: 10, readyIn: 0, usableFor: 180 } })
      expect(forecastDay(timeline).unchanged!.metrics.onTime).toBe(20)
      const { plan } = approve(timeline.day).approved!
      expect(plan.trips.map(({ vanId, loadAt, stops }) => [vanId, loadAt, stops[0].siteId, stops[0].arrive])).toEqual([['van-2', 545, 'place-3', 561]])
      expect(plan.metrics.onTime).toBe(100)
    })
  })
})

type Random = ReturnType<typeof draw>
function draw(seed: number) {
  const next = random(seed)
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1))
  return { next, int, pick: <T,>(values: readonly T[]) => values[int(0, values.length - 1)] }
}
/** Two food bank's own days for every simulated one, with any rule and routing, and a limit every other time. */
function randomDay(round: number, { next, int, pick }: Random) {
  const time = (at: number) => `${String(Math.floor(at / 60)).padStart(2, '0')}:${String(at % 60).padStart(2, '0')}`
  const options: Options = { ...equal, policy: pick(['equal', 'low-income', 'welfare']), routing: pick(['swarm', 'swarm', 'central', 'fixed']) }
  const day = round % 3 === 2 ? startDay(createWorld(8000 + round, next() < .3)) : food(Array.from({ length: int(3, 9) }, (_, index) => {
    const opens = int(16, 22) * 30
    return `Site ${index},${pick(neighbourhoods).name},${index && !int(0, 9) ? 0 : int(10, 120)},${time(opens)},${time(Math.min(840, opens + int(2, 10) * 30))},${int(0, 4) * 25}`
  }), Array.from({ length: int(1, 3) }, () => int(3, 12) * 20), Array.from({ length: int(1, 3) }, (_, index) => ({ meals: int(40, 300), readyAt: index ? 480 + int(0, 5) * 20 : 480, useBy: int(20, 28) * 30 })))
  if (round % 2) {
    const { proposal } = run(day, { type: 'plan', options })
    options.dailyBudget = Math.ceil((proposal?.plan.metrics.cost ?? 0) * pick([.6, .8, 1]))
  }
  return { day, options }
}
const handed = ({ snapshot }: DayState) => snapshot.receipts.flatMap(receipt => receipt.portions).reduce((sum, portion) => sum + portion.meals, 0)
/** Whatever was approved last also happens: every drop can be confirmed on time, and no van takes a third load. */
function finish(day: DayState, label: string) {
  const expected = day.approved?.plan.metrics.onTime
  while (day.approved && upcoming(day).length) day = confirmNext(day)
  if (expected !== undefined) expect(handed(day), label).toBe(expected)
  for (const loads of Object.values(day.snapshot.departed)) expect(loads, label).toBeLessThanOrEqual(2)
  return day
}
/** Plans again with the same rule. `approved` is what the plan in force would still bring, and a new one brings no less within its limit. */
function replan(day: DayState, options: Options, approved: Plan | undefined, label: string) {
  const reviewed = run(day, { type: 'plan', options })
  const affordable = approved && (options.dailyBudget === undefined || approved.metrics.cost <= options.dailyBudget)
  if (!reviewed.proposal) {
    if (affordable) expect(approved.metrics.onTime, label + JSON.stringify(reviewed.events.slice(-2))).toBe(handed(day))
    return undefined
  }
  const { plan, taskId } = reviewed.proposal
  expect(reviewPlan(day.snapshot, plan).issues, label).toEqual([])
  checkTotals(plan, label)
  if (affordable) expect(plan.metrics.onTime, label).toBeGreaterThanOrEqual(approved.metrics.onTime)
  return { plan, day: run(reviewed, { type: 'approve', taskId }) }
}

describe('random days and reports while vans are on the road', () => {
  const rounds = 45

  it('leave a van’s stops and meals as they are when the report is about something else, and never bring fewer meals', () => {
    let kept = 0
    for (let round = 0; round < rounds; round++) {
      const rng = draw(7000 + round)
      const { int, pick } = rng
      const { day: start, options } = randomDay(round, rng)
      const first = run(start, { type: 'plan', options })
      if (!first.proposal?.plan.trips.length) continue
      let day = run(first, { type: 'approve', taskId: first.proposal.taskId })
      for (let reports = int(1, 3); reports > 0; reports--) {
        for (let drops = int(0, 3); drops > 0 && upcoming(day).length; drops--) day = confirmNext(day)
        // Some time later, but before the next drop is due: until then every van does what it was going to do.
        const minutes = Math.min(int(0, 60), (upcoming(day).at(0)?.stop.arrive ?? 0) - day.snapshot.world.now)
        if (minutes > 0) day = run(day, { type: 'advance', minutes })
        const { world } = day.snapshot
        const ahead = snapshotAtCurrentPositions(day)
        const busy = new Set(ahead.underway.map(trip => trip.vanId))
        const planned = new Set([...ahead.underway, ...ahead.planned!.trips].flatMap(trip => trip.stops.map(stop => stop.siteId)))
        const [idle, elsewhere] = [world.vans.filter(van => !busy.has(van.id)), world.sites.filter(site => !planned.has(site.id))]
        const change = pick<Disruption>([
          { type: 'surge', siteId: pick(world.sites).id, added: int(1, 80) },
          { type: 'donation', meals: int(10, 200), readyIn: int(0, 40), usableFor: int(30, 200) },
          ...elsewhere.length ? [{ type: 'closure', siteId: pick(elsewhere).id, minutes: int(10, 200) } as const] : [],
          ...idle.length ? [{ type: 'delay', vanId: pick(idle).id, minutes: int(5, 90) } as const, { type: 'breakdown', vanId: pick(idle).id } as const] : [],
        ])
        const label = `round ${round}, ${reports} to go, ${JSON.stringify({ options, change })}`
        const before = onTheRoad(ahead)
        const timeline = step({ day }, { type: 'disrupt', change })
        expect(timeline.day.events.at(-1)!.type, label).toBe('disruption-applied')
        expect(onTheRoad(timeline.day.snapshot), label).toEqual(before)
        const { unchanged, current } = forecastDay(timeline)
        // An idle van that is held up can lose the stops it was going to make. Nothing else changes for anyone.
        if (!('vanId' in change)) expect(unchanged!.metrics.onTime, label).toBe(day.approved!.plan.metrics.onTime)
        expect(current!.metrics.onTime, label).toBeGreaterThanOrEqual(unchanged!.metrics.onTime)
        const next = replan(timeline.day, options, unchanged, label)
        if (!next) break
        if (!('vanId' in change)) expect(next.plan.metrics.onTime, label).toBeGreaterThanOrEqual(day.approved!.plan.metrics.onTime)
        for (const vanId of busy) {
          const mine = before.filter(stop => stop.vanId === vanId)
          expect(stopsOf(next.plan, vanId).slice(0, mine.length).map(({ id, siteId, arrive, portions }) => ({ vanId, id, siteId, arrive, portions })), label).toEqual(mine)
          kept += mine.length
        }
        day = next.day
      }
      day = finish(day, `round ${round}`)
      if (round % 10 === 0) expect(restoreSession(JSON.parse(JSON.stringify(exportSession(day)))).snapshot).toEqual(day.snapshot)
    }
    expect(kept).toBeGreaterThan(rounds / 2)
  }, 60_000)

  it('stay within every limit whatever happens, also with drops that were confirmed late or not at all', () => {
    for (let round = 0; round < rounds; round++) {
      const rng = draw(507_000 + round)
      const { int, pick } = rng
      const { day: start, options } = randomDay(round, rng)
      const first = run(start, { type: 'plan', options })
      if (!first.proposal?.plan.trips.length) continue
      let day = run(first, { type: 'approve', taskId: first.proposal.taskId })
      for (let reports = int(1, 4); reports > 0; reports--) {
        const { world } = day.snapshot
        if (day.approved && !int(0, 2) && upcoming(day).length) {
          const [{ stop, vanId, meals }] = upcoming(day)
          const late = dispatch(run(day, { type: 'advance', minutes: Math.max(1, stop.arrive + int(1, 25) - world.now) }), { type: 'deliver', vanId, stopId: stop.id, meals: int(0, 3) ? meals : 0 })
          day = late
        } else {
          for (let drops = int(0, 2); drops > 0 && upcoming(day).length; drops--) day = confirmNext(day)
          if (int(0, 1)) day = run(day, { type: 'advance', minutes: int(1, 40) })
        }
        if (day.snapshot.world.now >= 800) break
        const change = pick<Disruption>([
          { type: 'surge', siteId: pick(world.sites).id, added: int(1, 80) }, { type: 'donation', meals: int(10, 200), readyIn: 0, usableFor: int(30, 200) },
          { type: 'closure', siteId: pick(world.sites).id, minutes: int(10, 200) }, { type: 'delay', vanId: pick(world.vans).id, minutes: int(5, 90) },
          { type: 'breakdown', vanId: pick(world.vans).id, minutes: int(5, 90) }, { type: 'breakdown', vanId: pick(world.vans).id },
        ])
        const label = `round ${round}, ${reports} to go, ${JSON.stringify({ options, change })}`
        const timeline = step({ day }, { type: 'disrupt', change })
        expect(timeline.day.events.at(-1)!.type, label).toBe('disruption-applied')
        const { unchanged, current } = forecastDay(timeline)
        const approved = day.approved && unchanged
        if (approved) expect(current!.metrics.onTime, label).toBeGreaterThanOrEqual(approved.metrics.onTime)
        day = timeline.day
        // Time can pass before anyone plans again. The vans on the road drive on.
        if (!int(0, 3)) { day = run(day, { type: 'advance', minutes: int(1, 15) }); continue }
        const next = replan(day, options, approved, label)
        if (!next) break
        day = next.day
      }
      finish(day, `round ${round}`)
    }
  }, 60_000)
})
