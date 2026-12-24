import { describe, expect, it, vi } from 'vitest'
import type { Disruption } from '../src/engine'
import { parameters } from '../src/engine/parameters'
import { createWorld, random } from '../src/engine/world'
import { plateData, waitingDuring } from '../src/ui/plans'
import { accepted, checkTotals, confirm, openWorker, upcoming, waiting } from './support'
import type { Page } from './support'

vi.setConfig({ testTimeout: 30_000 })

const weighted = { policy: 'welfare', routing: 'swarm', welfareWeight: 2.4 } as const
const broken = (vanId: string, minutes?: number) => ({ type: 'disrupt', change: { type: 'breakdown', vanId, ...(minutes && { minutes }) } }) as const
const counts = ({ forecast: { before, unchanged, current } }: Page) => [before, unchanged, current].map(plan => plan && waiting(plan))

function approve(page: Page) {
  page.send({ type: 'approve', taskId: page.day.proposal!.taskId })
  expect(page.day.approved).toBeDefined()
}

/** Van 2 is out for the day and the plan that fits CAD 450 is on the road. */
async function dispatched() {
  const page = await openWorker()
  page.send(broken('van-2'))
  page.send({ type: 'plan', options: page.settings })
  approve(page)
  return page
}

describe('what Review may approve', () => {
  it('asks a person when no van can reach anyone, with or without a spending limit', async () => {
    const page = await openWorker()
    for (const vanId of ['van-2', 'van-1', 'van-3', 'van-4']) page.send(broken(vanId))
    for (const dailyBudget of [450, undefined]) {
      page.send({ type: 'plan', options: { ...weighted, dailyBudget } })
      expect(page.day.proposal).toBeUndefined()
      expect(page.day.events.at(-1)?.type).toBe('human-required')
    }
    page.send(broken('van-2', 30))
    page.send({ type: 'plan', options: weighted })
    expect(page.day.proposal!.plan.trips.length, 'a repair time puts the van back in service').toBeGreaterThan(0)
    expect(page.day.proposal!.plan.trips.every(trip => trip.start >= page.day.snapshot.world.now + 30)).toBe(true)
  })

  it.each(['every usable meal is out', 'everyone has a meal'])('still closes a round normally once %s', async reason => {
    const world = createWorld()
    const small = { ...world, sites: world.sites.map(site => ({ ...site, requests: { lowIncome: 2, other: 5 } })) }
    const page = await openWorker({ format: 1, world: reason === 'everyone has a meal' ? small : world, commands: [] })
    page.send({ type: 'plan', options: weighted })
    approve(page)
    while (upcoming(page.day).length) confirm(page, upcoming(page.day)[0])
    if (reason !== 'everyone has a meal') {
      // Four meals are left over, and every van has made its two trips. While the meals are still good, a person is asked.
      // Once they expire, the round is done.
      page.send({ type: 'plan', options: weighted })
      expect(page.forecast.blocked).toBe('trips')
      page.send({ type: 'advance', minutes: Math.max(...world.stock.map(batch => batch.useBy)) + 1 - page.day.snapshot.world.now })
    }
    page.send({ type: 'plan', options: weighted })
    expect(page.day.proposal!.plan.trips).toEqual([])
  })
})

describe('numbers after a reload', () => {
  it('compares with the last setback that was applied, not one that was refused', async () => {
    const page = await openWorker()
    page.send(broken('van-2'))
    page.send({ type: 'plan', options: page.settings })
    expect(counts(page)).toEqual([240, 960, 432])
    page.send({ type: 'disrupt', change: { type: 'donation', meals: 70, readyIn: 420, usableFor: 60 } })
    expect(accepted(page)).toBe(false)
    expect(counts(page)).toEqual([240, 960, 432])
    expect(counts(await page.reload())).toEqual([240, 960, 432])
  })
})

describe('a van that breaks down on its way back', () => {
  it('reloads only after the repair and the rest of the drive', async () => {
    const page = await openWorker()
    page.send({ type: 'plan', options: weighted })
    approve(page)
    const day = page.day.approved!.plan.trips.filter(trip => trip.vanId === 'van-1')
    const last = day[0].stops.at(-1)!
    const at = last.arrive + 3
    while (upcoming(page.day)[0].stop.arrive <= at) confirm(page, upcoming(page.day)[0])
    if (page.day.snapshot.world.now < at) page.send({ type: 'advance', minutes: at - page.day.snapshot.world.now })
    page.send(broken('van-1', 60))
    const { unchanged, before } = page.forecast
    const drive = day[0].returnAt - last.arrive - parameters.service
    const home = Math.max(at + 60, last.arrive + parameters.service) + drive
    const reload = unchanged!.trips.find(trip => trip.vanId === 'van-1' && trip.stops.length)
    if (reload) expect(reload.loadAt).toBeGreaterThanOrEqual(home)
    expect(before!.metrics.onTime).toBe(1910)
    expect(unchanged!.metrics.onTime).toBeLessThanOrEqual(1845)
    checkTotals(unchanged!)
  })

  it('holds for all four vans', async () => {
    const plan = await openWorker()
    plan.send({ type: 'plan', options: weighted })
    approve(plan)
    for (const { id } of plan.day.snapshot.world.vans) {
      const [first, second] = plan.day.approved!.plan.trips.filter(trip => trip.vanId === id)
      if (!second) continue
      const at = first.stops.at(-1)!.arrive + 5
      const page = await plan.reload()
      while (upcoming(page.day)[0]?.stop.arrive <= at) confirm(page, upcoming(page.day)[0])
      if (page.day.snapshot.world.now < at) page.send({ type: 'advance', minutes: at - page.day.snapshot.world.now })
      page.send(broken(id, 30))
      const reload = page.forecast.unchanged!.trips.find(trip => trip.vanId === id && trip.stops.length)
      // It was already driving home, so half an hour's stop makes it half an hour late.
      if (reload) expect(reload.loadAt).toBeGreaterThanOrEqual(first.returnAt + 30 - 1)
    }
  })
})

describe('a driver who hands over fewer meals than planned', () => {
  it('counts the shortfall once, before the next setback', async () => {
    const page = await dispatched()
    const [first] = upcoming(page.day)
    expect(first.meals).toBe(108)
    confirm(page, first, 98)
    const { current } = page.forecast
    expect([current!.metrics.onTime, waiting(current!), current!.metrics.discarded]).toEqual([1395, 755, 519])
    page.send({ type: 'disrupt', change: { type: 'surge', siteId: 'site-3', added: 65 } })
    const { before, unchanged } = page.forecast
    expect([before, unchanged].map(plan => waiting(plan!))).toEqual([755, 820])
    expect([before, unchanged].map(plan => plan!.metrics.discarded)).toEqual([519, 519])
  })
})

describe('after the day closes', () => {
  it('reports what drivers confirmed and offers no more drops', async () => {
    const page = await dispatched()
    confirm(page, upcoming(page.day)[0], 98)
    page.send({ type: 'advance', minutes: parameters.end - page.day.snapshot.world.now })
    const { current, before, unchanged, stage, handovers } = page.forecast
    expect(stage).toBe('closed')
    expect([current!.metrics.onTime, waiting(current!)]).toEqual([98, 2052])
    expect([before, unchanged]).toEqual([undefined, undefined])
    expect(Object.values(handovers).every(drop => drop.blocked === 'day' && drop.meals === 0)).toBe(true)
    const requested = current!.metrics.requested
    page.send({ type: 'next-day' })
    expect(page.day.snapshot.world.sites.reduce((sum, site) => sum + site.carriedOver.lowIncome + site.carriedOver.other, 0)).toBe(requested - 98)
  })
})

describe('when nothing passed review', () => {
  it.each([['a morning', false], ['a setback', true]])('claims no improvement on %s', async (_, setback) => {
    const page = await openWorker()
    if (setback) page.send(broken('van-2'))
    page.send({ type: 'plan', options: { ...weighted, dailyBudget: 0 } })
    expect(page.forecast.stage).toBe('returned')
    expect(page.forecast.blocked).toBe('limit')
    expect(page.forecast.current).toBeUndefined()
    expect(page.forecast.unchanged && waiting(page.forecast.unchanged)).toBe(setback ? 960 : undefined)
  })

  it('keeps the approved plan in force when a later review is returned', async () => {
    const page = await dispatched()
    const { taskId } = page.day.approved!
    page.send({ type: 'plan', options: { policy: 'equal', routing: 'swarm', dailyBudget: 0 } })
    expect(page.day.approved!.taskId).toBe(taskId)
    expect(page.day.reviewTrace!.taskId).not.toBe(taskId)
    expect(page.forecast.stage).toBe('approved')
    expect(waiting(page.forecast.current!)).toBe(745)
    // A setback now interrupts the approved plan, so replanning starts from its rule and limit, not the refused ones.
    page.send({ type: 'disrupt', change: { type: 'delay', vanId: 'van-1', minutes: 20 } })
    expect(page.settings).toMatchObject({ policy: 'welfare', dailyBudget: 450 })
  })
})

describe('a limit a person raised', () => {
  it('still applies after the next setback', async () => {
    const page = await openWorker()
    page.send(broken('van-2'))
    page.send({ type: 'plan', options: { ...page.settings, dailyBudget: 625.45 } })
    approve(page)
    page.send({ type: 'disrupt', change: { type: 'surge', siteId: 'site-3', added: 65 } })
    expect(page.settings.dailyBudget).toBe(625.45)
  })
})

describe('a late confirmation', () => {
  it('asks for a new plan instead of comparing with the morning', async () => {
    const page = await dispatched()
    const [early, later] = upcoming(page.day).filter((item, index, all) => !index || item === all.at(-1))
    confirm(page, later)
    page.send({ type: 'deliver', vanId: early.vanId, stopId: early.stop.id, meals: early.meals })
    expect(accepted(page)).toBe(true)
    expect(page.day.approved).toBeUndefined()
    expect(page.forecast.stage).toBe('lapsed')
    expect(page.settings).toMatchObject({ policy: 'welfare', dailyBudget: 450 })
    checkTotals(page.forecast.current!)
  })
})

describe('playing a plan back', () => {
  /** What the headline shows at each arrival, and once the run has ended. */
  function playback(page: Page) {
    const { unchanged, current } = page.forecast
    const plan = current ?? unchanged!
    const [plates, start] = [plateData(page.day, plan), plateData(page.day)]
    const total = (minute?: number) => waitingDuring(plates, start, plan, minute).reduce((sum, count) => sum + count, 0)
    const { now } = page.day.snapshot.world
    const arrivals = plan.trips.flatMap(trip => trip.stops).map(stop => Math.max(now, stop.arrive)).sort((a, b) => a - b)
    return { frames: [now, ...arrivals].map(total), final: total(), end: waiting(plan) }
  }
  const settled = ({ frames, final, end }: ReturnType<typeof playback>) => {
    expect(final).toBe(end)
    expect(frames.at(-1), 'the last arrival already shows the final number').toBe(final)
    expect(frames, 'nobody starts waiting again').toEqual([...frames].sort((a, b) => b - a))
  }

  it('reaches the final number at the last arrival', async () => {
    settled(playback(await openWorker()))
    settled(playback(await dispatched()))
  })

  it('counts vans that arrived but have not confirmed', async () => {
    const page = await openWorker()
    page.send({ type: 'plan', options: weighted })
    approve(page)
    // Van 4 confirms its third drop at 10:26, after other vans should have reached their first ones.
    for (let drop = 0; drop < 3; drop++) confirm(page, upcoming(page.day).find(({ vanId }) => vanId === 'van-4')!)
    const { now } = page.day.snapshot.world
    expect(upcoming(page.day).some(({ stop }) => stop.arrive < now)).toBe(true)
    settled(playback(page))
  })
})

it('counts people and meals once in every state, and shows the same numbers after a reload', async () => {
  for (let walk = 0; walk < 12; walk++) {
    const rng = random(7300 + walk)
    const pick = (size: number) => Math.floor(rng() * size)
    let page = await openWorker()
    const trail: string[] = []
    for (let step = 0; step < 16; step++) {
      const { day } = page
      const { now } = day.snapshot.world
      const next = upcoming(day)
      const roll = rng()
      if (now >= parameters.end) {
        trail.push('next-day')
        page.send({ type: 'next-day' })
      } else if (day.proposal && roll < .6) {
        trail.push('approve')
        page.send({ type: 'approve', taskId: day.proposal.taskId })
      } else if (next.length && roll < .72) {
        const stop = next[rng() < .75 ? 0 : pick(next.length)]
        const handed = Math.floor(stop.meals * [1, 1, .5, 0][pick(4)])
        trail.push(`deliver ${stop.vanId} ${handed}/${stop.meals}`)
        confirm(page, stop, handed)
      } else if (roll < .8) {
        const changes: Disruption[] = [
          { type: 'breakdown', vanId: `van-${1 + pick(4)}` }, { type: 'breakdown', vanId: `van-${1 + pick(4)}`, minutes: 10 + pick(90) },
          { type: 'delay', vanId: `van-${1 + pick(4)}`, minutes: 5 + pick(90) }, { type: 'surge', siteId: `site-${1 + pick(24)}`, added: 5 + pick(80) },
          { type: 'closure', siteId: `site-${1 + pick(24)}`, minutes: 30 + pick(200) }, { type: 'donation', meals: 20 + pick(150), readyIn: pick(90), usableFor: 60 + pick(300) },
          { type: 'donation', meals: 40, readyIn: 480, usableFor: 30 }, { type: 'surge', siteId: 'site-99', added: 4 },
        ]
        const change = changes[pick(changes.length)]
        trail.push(JSON.stringify(change))
        page.send({ type: 'disrupt', change })
      } else if (roll < .96) {
        const options = { policy: (['equal', 'low-income', 'welfare'] as const)[pick(3)], routing: (['swarm', 'central'] as const)[pick(2)],
          dailyBudget: [undefined, 450, 700, 0][pick(4)] }
        trail.push(JSON.stringify(options))
        page.send({ type: 'plan', options })
      } else {
        const minutes = rng() < .5 ? 7 : parameters.end - now
        trail.push(`advance ${minutes}`)
        page.send({ type: 'advance', minutes })
      }
      const label = `walk ${walk}: ${trail.join(' → ')}`
      for (const [name, plan] of Object.entries({ before: page.forecast.before, unchanged: page.forecast.unchanged, current: page.forecast.current })) {
        if (plan) checkTotals(plan, `${label} · ${name}`)
      }
      if (step % 5 === 4) {
        const again = await page.reload()
        expect(again.forecast, label).toEqual(page.forecast)
        expect(again.settings, label).toEqual(page.settings)
        page = again
      }
    }
  }
}, 120_000)
