import { expect, it } from 'vitest'
import { dispatch, liveMetrics, startDay } from '../src/engine/coordinator'
import type { Command, DayState } from '../src/engine/coordinator'
import { forecastDay, step } from '../src/engine/forecast'
import type { Disruption, Options, Plan, Point } from '../src/engine/model'
import { findStops, newPlace, newSetup, newVan, ownWorld } from '../src/engine/own-day'
import { neighbourhoods, random } from '../src/engine/world'
import { Ledger } from './ledger'
import { upcoming } from './support'

/** More rounds: ROUNDS=1000 SEED=5000 pnpm vitest run tests/ledger.test.ts. Few seeds meet every past mistake within 25 rounds. This one does. */
const [rounds, seed] = [Number(process.env.ROUNDS ?? 25), Number(process.env.SEED ?? 76)]

function run(day: DayState, command: Command) {
  const next = dispatch(day, command)
  expect(next.events.at(-1)!.type, JSON.stringify([command, next.events.at(-1)!.data])).not.toBe('action-rejected')
  return next
}

it('knows where every meal and every van is, whatever is reported', () => {
  let [reports, skipped, chained] = [0, 0, 0]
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
    // Every other day has one batch, not enough for everyone, so what a van brings back is worth a trip by another van.
    if (round % 2) {
      setup.food = [{ meals: 10 * int(6, 20), readyAt: 480, useBy: 840 }]
      setup.vans = [480, 480 + 15 * int(0, 4)].map(out => ({ ...newVan(), capacity: 20 * int(6, 12), out }))
    }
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
        if (trip && trip.returnAt < 1440) expect(home.van(van.id).backAt, `${label} ${van.id} is back`).toBe(trip.returnAt)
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
        // Mostly the drop that is due next. Another van can also be first to confirm, and then an earlier drop is late.
        const { vanId, stop, meals } = int(0, 5) ? upcoming(day)[0] : pick(upcoming(day))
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
      const { world, effects } = day.snapshot
      const broken = (known: boolean) => world.vans.filter(({ id }) => {
        const last = effects.findLast(({ change }) => change.type === 'breakdown' && change.vanId === id)?.change
        return last?.type === 'breakdown' && (known || last.minutes === undefined)
      }).map(({ id }) => id)
      const [out, waiting] = [broken(true), broken(false)]
      // Often the time a repair takes is known a little later, and it can be short.
      const mended = waiting.length && int(0, 1) ? pick(waiting) : undefined
      const due = upcoming(day).at(0)?.stop.arrive ?? Infinity
      // Time can also pass without anyone confirming the drops that are due, above all when a van counts on meals that another one still has.
      const counts = ledger.vans.some(({ queue: [trip] }) => trip?.stops.flatMap(stop => stop.portions).some(({ batchId, meals }) => meals > ledger.depot[batchId]))
      const skips = !mended && !int(0, counts ? 1 : 3)
      const at = mended ? Math.min(world.now + int(0, 5), due < world.now ? 790 : due, 790) : skips ? Math.min(world.now + int(10, 70), 790) : Math.min(world.now + int(0, 25), due < world.now ? 790 : due, 790)
      if (at < world.now) break
      ledger.advance(at)
      const later = at > world.now ? run(day, { type: 'advance', minutes: at - world.now }) : day
      for (const { vanId, stop } of upcoming(later)) {
        if (dispatch(later, { type: 'deliver', vanId, stopId: stop.id, meals: 0 }).events.at(-1)!.type === 'action-rejected') continue
        const { outside, stops } = ledger.van(vanId)
        expect(outside !== undefined && stops[0].id === stop.id, `${label} ${vanId} confirms ${stop.siteId} at ${at} and is not there`).toBe(true)
      }
      skipped += Number(at > due)
      const change: Disruption = mended ? { type: 'breakdown', vanId: mended, minutes: int(1, 12) } : pick<Disruption>([
        { type: 'delay', vanId: pick(world.vans).id, minutes: int(5, 80) }, { type: 'delay', vanId: pick(world.vans).id, minutes: int(5, 80) },
        { type: 'breakdown', vanId: pick(world.vans).id }, { type: 'breakdown', vanId: pick(out.length ? out : world.vans.map(({ id }) => id)), minutes: int(5, 60) },
        // A van can break down in the middle of a drop.
        ...ledger.vans.filter(({ serving }) => serving > at).map(({ id }) => ({ type: 'breakdown', vanId: id }) as const),
        { type: 'surge', siteId: pick(world.sites).id, added: 10 * int(1, 10) }, { type: 'closure', siteId: pick(world.sites).id, minutes: int(5, 90) },
        { type: 'donation', meals: 10 * int(1, 12), readyIn: int(0, 40), usableFor: int(40, 200) },
      ])
      label = `${label || `round ${round}`}, ${at} ${JSON.stringify(change)}`
      const timeline = step({ day }, { type: 'disrupt', change, at })
      expect(timeline.day.events.at(-1)!.type, label).toBe('disruption-applied')
      day = timeline.day
      ledger.report(day.snapshot, change)
      reports++
      agrees(label)
      const { unchanged } = forecastDay(timeline)
      holdsUp(unchanged!, `${label} without a new plan`)
      // More can happen before anyone approves a new plan.
      if (left > 1 && !int(0, 2)) { label += ' not planned'; chained++; continue }
      const { underway, planned } = day.snapshot
      const carried = ledger.ahead({ ...unchanged!, trips: [...underway, ...planned!.trips] })
      if (!approve(label, carried.delivered)) break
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
  expect(Math.min(skipped, chained)).toBeGreaterThan(rounds / 8)
}, 600_000)

const away = (a: Point, b: Point) => Math.hypot((a[0] - b[0]) * .72, a[1] - b[1])
