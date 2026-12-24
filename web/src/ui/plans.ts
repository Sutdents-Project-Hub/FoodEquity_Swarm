import type { DayState, Plan } from '../engine'
import { outstanding, total } from '../engine/demand'
import { parameters } from '../engine/parameters'
import type { PlateData } from './Map'

export function plateData(state: DayState, plan?: Plan): PlateData[] {
  const { world, receipts } = state.snapshot
  return world.sites.map(site => {
    const requested = total(outstanding(site, []))
    const remaining = outstanding(site, receipts)
    const unmet = plan?.unmet.find(entry => entry.siteId === site.id)
    const approved = state.approved
    const confirmed = approved && approved.plan === plan
      ? receipts.filter(receipt => receipt.taskId === approved.taskId && receipt.siteId === site.id)
      : []
    const completed = new Set(confirmed.map(receipt => receipt.stopId))
    const expected = plan?.trips.flatMap(trip => trip.stops).filter(stop => completed.has(stop.id)).flatMap(stop => stop.portions) ?? []
    const actual = confirmed.flatMap(receipt => receipt.portions)
    const meals = (portions: typeof actual) => portions.reduce((sum, portion) => sum + portion.meals, 0)
    const extraWaiting = meals(expected) - meals(actual)
    const extraLow = meals(expected.filter(portion => portion.group === 'lowIncome')) - meals(actual.filter(portion => portion.group === 'lowIncome'))
    return { site, requested, waiting: plan ? (unmet?.lowIncome ?? 0) + (unmet?.other ?? 0) + extraWaiting : total(remaining),
      lowWaiting: plan ? (unmet?.lowIncome ?? 0) + extraLow : remaining.lowIncome }
  })
}

/** People waiting at each site partway through a played-back plan, in the same order as `plates`. */
export function waitingDuring(plates: PlateData[], start: PlateData[], plan: Plan | undefined, now: number, minute?: number) {
  if (minute === undefined) return plates.map(item => item.waiting)
  const arrived = new Map<string, number>()
  for (const stop of plan?.trips.flatMap(trip => trip.stops) ?? []) {
    if (stop.arrive <= now || stop.arrive > minute) continue
    arrived.set(stop.siteId, (arrived.get(stop.siteId) ?? 0) + stop.portions.reduce((sum, portion) => sum + portion.meals, 0))
  }
  return plates.map((item, index) => Math.max(item.waiting, start[index].waiting - (arrived.get(item.site.id) ?? 0)))
}

export const lastReturn = (plan: Plan | undefined, now: number) =>
  Math.max(now, ...plan?.trips.map(trip => trip.returnAt) ?? [])

export const dayEnd = parameters.end

export function nextStop(state: DayState, vanId: string) {
  return state.approved?.plan.trips.filter(trip => trip.vanId === vanId).flatMap(trip => trip.stops).find(stop =>
    !state.snapshot.receipts.some(receipt => receipt.taskId === state.approved?.taskId && receipt.stopId === stop.id))
}

export function nextVan(state: DayState) {
  return state.snapshot.world.vans.map(van => ({ id: van.id, stop: nextStop(state, van.id) }))
    .filter(entry => entry.stop).sort((a, b) => a.stop!.arrive - b.stop!.arrive)[0]?.id ?? 'van-1'
}
