import { expect, it } from 'vitest'
import { dispatch, liveMetrics, startDay } from '../src/engine/coordinator'
import type { Command, DayState } from '../src/engine/coordinator'
import { forecastDay, step } from '../src/engine/forecast'
import type { Disruption, Options, Plan, Point } from '../src/engine/model'
import { findStops, newPlace, newSetup, newVan, ownWorld } from '../src/engine/own-day'
import { neighbourhoods, random } from '../src/engine/world'
import { Ledger } from './ledger'
import { upcoming } from './support'

/** More rounds: ROUNDS=1000 SEED=5000 pnpm vitest run tests/ledger.test.ts */
const [rounds, seed] = [Number(process.env.ROUNDS ?? 25), Number(process.env.SEED ?? 1)]

function run(day: DayState, command: Command) {
  const next = dispatch(day, command)
  expect(next.events.at(-1)!.type, JSON.stringify([command, next.events.at(-1)!.data])).not.toBe('action-rejected')
  return next
}

it('knows where every meal and every van is, whatever is reported', () => {
  let reports = 0
  for (let round = seed; round < seed + rounds; round++) {
    const next = random(round * 7919)
    const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1))
    const pick = <T,>(values: readonly T[]) => values[int(0, values.length - 1)]
    const setup = newSetup()
    const near = [...neighbourhoods].sort((a, b) => away(a.point, setup.depot) - away(b.point, setup.depot)).slice(0, 60)
    for (let count = int(2, 6); count; count--) {
      const { id, point } = pick(near)
      const opens = 480 + 15 * int(0, 12)
      setup.sites.push({ ...newPlace(setup, id, point), name: `Site ${count}`, meals: 10 * int(0, 12), opens, closes: Math.min(840, opens + 15 * int(3, 24)), lowIncome: 25 * int(0, 4) })
    }
    setup.vans = Array.from({ length: int(1, 3) }, (_, index) => ({ ...newVan(), capacity: 20 * int(3, 12), out: index ? 480 + 15 * int(0, 6) : 480 }))
    setup.food = Array.from({ length: int(1, 3) }, (_, index) => {
      const readyAt = index ? 480 + 15 * int(0, 8) : 480
      return { meals: 10 * int(4, 25), readyAt, useBy: Math.min(840, readyAt + 15 * int(3, 24)) }
    })
    if (findStops(setup).length) continue
    const options: Options = { policy: pick(['equal', 'low-income', 'welfare']), routing: pick(['swarm', 'central', 'fixed']), welfareWeight: 2.4 }
    let day = startDay(ownWorld(setup))
    const ledger = new Ledger(day.snapshot.world)

    /** The plan does what it says: it can be driven and loaded, brings that many meals and costs that much. */
    function holdsUp(plan: Plan, label: string) {
      const end = ledger.ahead(plan)
      expect(end.faults, label).toEqual([])
      expect(end.delivered, label).toBe(plan.metrics.onTime)
      expect(Math.abs(end.cost - plan.metrics.cost), `${label} cost ${end.cost}, not ${plan.metrics.cost}`).toBeLessThan(.02 * (1 + end.turned))
    }
    /** Each batch is at the depot, on a van or delivered, and the van's whole load comes back at one time. */
    function agrees(label: string) {
      const { world, underway, homeward, holds } = day.snapshot
      const home = ledger.ahead()
      for (const van of ledger.vans) {
        const trip = [...underway, ...homeward].find(({ vanId }) => vanId === van.id)
        const mine = holds.filter(({ vanId }) => vanId === van.id)
        const aboard = new Map<string, number>()
        for (const { batchId, meals } of [...mine, ...trip?.stops.flatMap(stop => stop.portions) ?? []]) aboard.set(batchId, (aboard.get(batchId) ?? 0) + meals)
        const seen = van.gone ? Object.entries(van.aboard).filter(([, meals]) => meals) : []
        expect(Object.fromEntries(aboard), `${label} ${van.id}`).toEqual(Object.fromEntries(seen))
        expect(!!trip, `${label} ${van.id} is out`).toBe(van.gone)
        for (const { until } of mine) expect(until, `${label} ${van.id}`).toBe(trip!.returnAt)
      }
      for (const { id, meals } of world.stock) {
        const out = ledger.vans.reduce((sum, van) => sum + (van.aboard[id] ?? 0), 0)
        const given = day.snapshot.receipts.flatMap(receipt => receipt.portions).reduce((sum, portion) => sum + (portion.batchId === id ? portion.meals : 0), 0)
        expect(ledger.depot[id] + out + given, `${label} ${id}`).toBe(meals)
      }
      expect(home.faults, label).toEqual([])
    }
    function approve(label: string, atLeast = 0) {
      day = run(day, { type: 'plan', options })
      const plan = day.proposal?.plan
      expect(plan?.metrics.onTime ?? ledger.delivered, label).toBeGreaterThanOrEqual(atLeast)
      if (!plan) return false
      holdsUp(plan, label)
      day = run(day, { type: 'approve', taskId: day.proposal!.taskId })
      ledger.follow(plan)
      return true
    }
    if (!approve(`round ${round}`)) continue

    let label = ''
    for (let left = int(3, 6); left; left--) {
      for (let drops = int(0, 2); drops && upcoming(day).length; drops--) {
        const [{ vanId, stop, meals }] = upcoming(day)
        const wait = stop.arrive - day.snapshot.world.now + (int(0, 5) ? 0 : int(1, 15))
        if (wait > 0) day = run(day, { type: 'advance', minutes: wait })
        ledger.advance(day.snapshot.world.now)
        const next = dispatch(day, { type: 'deliver', vanId, stopId: stop.id, meals: pick([meals, meals, 0, int(0, meals)]) })
        // Too late to hand anything over. The van waits there for the next plan.
        if (next.events.at(-1)!.type === 'action-rejected') break
        day = next
        ledger.hand(vanId, day.snapshot.receipts.at(-1)!.portions)
        if (day.approved) continue
        label ||= `round ${round}`
        label += `, ${vanId} late at ${day.snapshot.world.now}`
        ledger.report(day.snapshot)
        agrees(label)
        if (!approve(label)) break
      }
      if (!day.approved) break
      const { world, effects } = day.snapshot
      const due = upcoming(day).at(0)?.stop.arrive ?? Infinity
      const at = Math.min(world.now + int(0, 25), due < world.now ? 800 : due, 800)
      if (at < world.now) break
      const out = world.vans.filter(({ id }) => effects.findLast(({ change }) => 'vanId' in change && change.type === 'breakdown' && change.vanId === id)?.change).map(({ id }) => id)
      const change = pick<Disruption>([
        { type: 'delay', vanId: pick(world.vans).id, minutes: int(5, 80) }, { type: 'delay', vanId: pick(world.vans).id, minutes: int(5, 80) },
        { type: 'breakdown', vanId: pick(world.vans).id }, { type: 'breakdown', vanId: pick(out.length ? out : world.vans.map(({ id }) => id)), minutes: int(5, 60) },
        { type: 'surge', siteId: pick(world.sites).id, added: 10 * int(1, 10) }, { type: 'closure', siteId: pick(world.sites).id, minutes: int(5, 90) },
        { type: 'donation', meals: 10 * int(1, 12), readyIn: int(0, 40), usableFor: int(40, 200) },
      ])
      label = `${label || `round ${round}`}, ${at} ${JSON.stringify(change)}`
      const timeline = step({ day }, { type: 'disrupt', change, at })
      expect(timeline.day.events.at(-1)!.type, label).toBe('disruption-applied')
      day = timeline.day
      ledger.advance(at)
      ledger.report(day.snapshot, change)
      reports++
      agrees(label)
      const { unchanged } = forecastDay(timeline)
      holdsUp(unchanged!, `${label} without a new plan`)
      if (!approve(label, unchanged!.metrics.onTime)) break
    }
    if (!day.approved || upcoming(day).some(({ stop }) => stop.arrive < day.snapshot.world.now)) continue
    // The day is driven to the end, and costs what the vans really did.
    while (upcoming(day).length) {
      const [{ vanId, stop, meals }] = upcoming(day)
      if (stop.arrive > day.snapshot.world.now) day = run(day, { type: 'advance', minutes: stop.arrive - day.snapshot.world.now })
      ledger.advance(day.snapshot.world.now)
      day = run(day, { type: 'deliver', vanId, stopId: stop.id, meals })
      ledger.hand(vanId, day.snapshot.receipts.at(-1)!.portions)
    }
    day = run(day, { type: 'advance', minutes: 480 })
    ledger.advance(1440)
    expect(ledger.faults, label).toEqual([])
    expect(Math.abs(ledger.cost - liveMetrics(day).cost), `${label} at the end`).toBeLessThan(.02 * (1 + ledger.turned))
  }
  expect(reports).toBeGreaterThan(rounds)
}, 600_000)

const away = (a: Point, b: Point) => Math.hypot((a[0] - b[0]) * .72, a[1] - b[1])
