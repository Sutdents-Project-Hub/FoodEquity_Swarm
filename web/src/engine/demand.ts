import type { Demand, Portion, Receipt, Site, Trip } from './model.ts'

export const total = (demand: Demand) => demand.lowIncome + demand.other
export function outstanding(site: Site, receipts: Receipt[]): Demand {
  const remaining = {
    lowIncome: site.requests.lowIncome + site.carriedOver.lowIncome,
    other: site.requests.other + site.carriedOver.other,
  }
  for (const receipt of receipts) {
    if (receipt.siteId !== site.id) continue
    for (const portion of receipt.portions) remaining[portion.group] -= portion.meals
  }
  return remaining
}

/** What each site got from these drops. */
export function received(drops: { siteId: string; portions: Portion[] }[]): Record<string, Demand> {
  const got: Record<string, Demand> = {}
  for (const { siteId, portions } of drops) for (const { group, meals } of portions) {
    got[siteId] ??= { lowIncome: 0, other: 0 }
    got[siteId][group] += meals
  }
  return got
}

/** Drops that are still to come, counted as if they had been made. */
export const asReceipts = (trips: Trip[]): Receipt[] => trips.flatMap(({ vanId, stops }) => stops.map(stop => ({
  taskId: 'underway', stopId: stop.id, siteId: stop.siteId, vanId, at: stop.arrive, portions: stop.portions,
})))
