import type { Demand, Receipt, Site } from './model.ts'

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
