import { expect, vi } from 'vitest'
import type { Command, DayState, Plan } from '../src/engine'
import { nextStop } from '../src/engine'
import type { WorkerRequest, WorkerResponse } from '../src/engine/worker'

export const waiting = (plan: Plan) => plan.unmet.reduce((sum, entry) => sum + entry.lowIncome + entry.other, 0)
export const waitingAt = (plan: Plan, siteId: string) => {
  const entry = plan.unmet.find(item => item.siteId === siteId)
  return (entry?.lowIncome ?? 0) + (entry?.other ?? 0)
}
export const mealsIn = (trips: Plan['trips']) => trips.flatMap(trip => trip.stops).flatMap(stop => stop.portions)
  .reduce((sum, portion) => sum + portion.meals, 0)

/** True of every plan on every screen: each person is served or waiting, and each meal is counted once. */
export function checkTotals(plan: Plan, label = '') {
  const { stock, onTime, late, discarded, undelivered, requested } = plan.metrics
  expect(late, label).toBe(0)
  expect(onTime + waiting(plan), `${label} people`).toBe(requested)
  expect(onTime + discarded + undelivered, `${label} meals`).toBe(stock)
  expect(plan.unmet.every(entry => entry.lowIncome >= 0 && entry.other >= 0), `${label} nobody is served twice`).toBe(true)
}

type StateReply = Extract<WorkerResponse, { type: 'state' }>

/** The worker the page talks to, driven with the same messages. */
export async function openWorker(session?: unknown) {
  vi.resetModules()
  let handle: ((event: { data: unknown }) => void) | undefined
  const replies: WorkerResponse[] = []
  vi.stubGlobal('self', {
    addEventListener: (_type: string, listener: typeof handle) => { handle = listener },
    postMessage: (message: WorkerResponse) => { replies.push(structuredClone(message)) },
  })
  await import('../src/engine/worker')
  const post = (message: WorkerRequest) => {
    handle!({ data: structuredClone(message) })
    return replies.pop()!
  }
  let reply = post({ type: 'initialize', session }) as StateReply
  return {
    get day() { return reply.state },
    get forecast() { return reply.forecast },
    get settings() { return reply.settings },
    send(command: Command) {
      reply = post({ type: 'command', command }) as StateReply
      return reply
    },
    compare: (options: Extract<WorkerRequest, { type: 'compare' }>['options']) => post({ type: 'compare', options }),
    /** Closes the page and opens the saved day again. */
    reload: () => openWorker(JSON.parse(JSON.stringify({ format: 1, world: reply.state.initialWorld, commands: reply.state.commands }))),
  }
}
export type Page = Awaited<ReturnType<typeof openWorker>>

export const accepted = (page: Page) => page.day.events.at(-1)!.type !== 'action-rejected'

/** Each van's next unconfirmed stop, earliest first. */
export function upcoming(day: DayState) {
  return day.snapshot.world.vans.flatMap(van => {
    const stop = nextStop(day, van.id)
    return stop ? [{ vanId: van.id, stop, meals: stop.portions.reduce((sum, portion) => sum + portion.meals, 0) }] : []
  }).sort((a, b) => a.stop.arrive - b.stop.arrive)
}

/** What the Drive screen does: run the clock to the arrival, then record what was handed over. */
export function confirm(page: Page, { vanId, stop, meals }: ReturnType<typeof upcoming>[number], handed = meals) {
  const wait = stop.arrive - page.day.snapshot.world.now
  if (wait > 0) page.send({ type: 'advance', minutes: wait })
  page.send({ type: 'deliver', vanId, stopId: stop.id, meals: handed })
}
