import type { DayState, Plan } from '../engine'
import { outstanding, total } from '../engine/demand'
import { parameters } from '../engine/parameters'
import type { Forecast } from '../engine/worker'
import type { PlateData } from './Map'

/** People waiting per site: once `plan` has run, or from today's receipts alone. */
export function plateData(state: DayState, plan?: Plan): PlateData[] {
  const { world, receipts } = state.snapshot
  return world.sites.map(site => {
    const unmet = plan ? plan.unmet.find(entry => entry.siteId === site.id) ?? { lowIncome: 0, other: 0 } : outstanding(site, receipts)
    return { site, requested: total(outstanding(site, [])), waiting: unmet.lowIncome + unmet.other, lowWaiting: unmet.lowIncome }
  })
}

/**
 * People waiting at each site partway through a played-back plan, in the same order as `plates`.
 * A plan lists only unconfirmed stops, so a van that arrived earlier without confirming counts from the first frame.
 */
export function waitingDuring(plates: PlateData[], start: PlateData[], plan: Plan | undefined, minute?: number) {
  if (minute === undefined) return plates.map(item => item.waiting)
  const arrived = new Map<string, number>()
  for (const stop of plan?.trips.flatMap(trip => trip.stops) ?? []) {
    if (stop.arrive > minute) continue
    arrived.set(stop.siteId, (arrived.get(stop.siteId) ?? 0) + stop.portions.reduce((sum, portion) => sum + portion.meals, 0))
  }
  return plates.map((item, index) => start[index].waiting - (arrived.get(item.site.id) ?? 0))
}

export const lastReturn = (plan: Plan | undefined, now: number) =>
  Math.max(now, ...plan?.trips.map(trip => trip.returnAt) ?? [])

export const dayEnd = parameters.end

export function nextStop(state: DayState, vanId: string) {
  return state.approved?.plan.trips.filter(trip => trip.vanId === vanId).flatMap(trip => trip.stops).find(stop =>
    !state.snapshot.receipts.some(receipt => receipt.taskId === state.approved?.taskId && receipt.stopId === stop.id))
}

/** The van due next, skipping any whose next drop can no longer be confirmed. */
export function nextVan(state: DayState, { handovers }: Forecast) {
  const due = state.snapshot.world.vans.flatMap(van => {
    const stop = nextStop(state, van.id)
    return stop ? [{ id: van.id, arrive: stop.arrive, held: isHeld(handovers[van.id]) }] : []
  }).sort((a, b) => Number(a.held) - Number(b.held) || a.arrive - b.arrive)
  return due[0]?.id ?? 'van-1'
}

/** The van waits at a stop it can no longer confirm, so its remaining stops need a new plan. */
export const isHeld = (drop?: Forecast['handovers'][string]) => drop?.blocked === 'site' || drop?.blocked === 'shift'
