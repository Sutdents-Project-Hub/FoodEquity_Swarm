import type { DayState, Plan } from '../engine'
import { parameters } from '../engine/parameters'
import type { PlateData } from './Map'

export function plateData(state: DayState, plan?: Plan): PlateData[] {
  const { world, receipts } = state.snapshot
  return world.sites.map(site => {
    const delivered = receipts.filter(receipt => receipt.siteId === site.id)
      .flatMap(receipt => receipt.portions).reduce((sum, portion) => sum + portion.meals, 0)
    const requested = site.requests.lowIncome + site.requests.other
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
    return { site, requested, waiting: plan ? (unmet?.lowIncome ?? 0) + (unmet?.other ?? 0) + extraWaiting : Math.max(0, requested - delivered),
      lowWaiting: plan ? (unmet?.lowIncome ?? 0) + extraLow : undefined }
  })
}

export const dayEnd = parameters.end

export function nextStop(state: DayState, vanId: string) {
  return state.approved?.plan.trips.filter(trip => trip.vanId === vanId).flatMap(trip => trip.stops).find(stop =>
    !state.snapshot.receipts.some(receipt => receipt.taskId === state.approved?.taskId && receipt.stopId === stop.id))
}

export function nextVan(state: DayState) {
  return state.snapshot.world.vans.map(van => ({ id: van.id, stop: nextStop(state, van.id) }))
    .filter(entry => entry.stop).sort((a, b) => a.stop!.arrive - b.stop!.arrive)[0]?.id ?? 'van-1'
}
