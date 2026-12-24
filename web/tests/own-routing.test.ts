import { describe, expect, it } from 'vitest'
import { dispatch } from '../src/engine/coordinator'
import type { Command } from '../src/engine/coordinator'
import { importSites } from '../src/engine/own-csv'
import { newSetup, newVan, ownWorld } from '../src/engine/own-day'
import type { Setup } from '../src/engine/own-day'
import { openWorker } from './support'

const short = 'name,neighbourhood,meals'
type Food = { meals: number; readyAt: number; useBy: number }[]

/** A day typed the way a food bank types it: a list of sites, food and the size of each van. */
function list(rows: string[], food: number | Food, capacities = [300]): Setup {
  const { setup, problems } = importSites(rows.join('\n'), newSetup(), () => undefined)
  expect(problems).toEqual([])
  return { ...setup, vans: capacities.map(capacity => ({ ...newVan(), capacity })), food: typeof food === 'number' ? [{ meals: food, readyAt: 480, useBy: 840 }] : food }
}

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
