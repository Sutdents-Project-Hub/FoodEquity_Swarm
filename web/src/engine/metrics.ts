import { outstanding, total, zero } from './model'
import type { Metrics, Receipt, Snapshot, Trip } from './model'
import { parameters as p } from './parameters'

export function measure(snapshot: Snapshot, trips: Trip[], asOf: number): Metrics {
  const { world, receipts, baseline } = snapshot
  const deliveries = new Map(world.sites.map(site => [site.id, zero()]))
  const spent = new Map<string, number>()
  let late = 0
  const record = (siteId: string, time: number, portions: Receipt['portions']) => {
    const site = world.sites.find(site => site.id === siteId)!
    const delivered = deliveries.get(siteId)!
    for (const portion of portions) {
      spent.set(portion.batchId, (spent.get(portion.batchId) ?? 0) + portion.meals)
      const batch = world.stock.find(batch => batch.id === portion.batchId)!
      if (time > site.open[1] || time > batch.useBy) late += portion.meals
      else delivered[portion.group] += portion.meals
    }
  }
  for (const receipt of receipts) record(receipt.siteId, receipt.at, receipt.portions)
  for (const trip of trips) for (const stop of trip.stops) record(stop.siteId, stop.arrive, stop.portions)
  let onTime = 0
  let lowIncomeOnTime = 0
  let requested = 0
  let requestedLow = 0
  const community = new Map<number, { demand: number; fed: number }>()
  for (const site of world.sites) {
    const delivery = deliveries.get(site.id)!
    const need = outstanding(site, [])
    requested += total(need)
    requestedLow += need.lowIncome
    onTime += total(delivery)
    lowIncomeOnTime += delivery.lowIncome
    const counts = community.get(site.neighbourhoodId) ?? { demand: 0, fed: 0 }
    counts.demand += total(need)
    counts.fed += total(delivery)
    community.set(site.neighbourhoodId, counts)
  }
  const lowest = Array.from(community.values(), ({ fed, demand }) => demand ? fed / demand : 1)
    .sort((a, b) => a - b).slice(0, 10)
  let stock = 0
  let discarded = 0
  let undelivered = 0
  for (const batch of world.stock) {
    stock += batch.meals
    const leftover = batch.meals - (spent.get(batch.id) ?? 0)
    if (batch.useBy < asOf) discarded += leftover
    else undelivered += leftover
  }
  const cost = [...snapshot.homeward, ...trips].reduce((sum, trip) => sum + trip.cost, snapshot.accruedCost + (world.backup ? p.backupFixedCost : 0))
  const updated = new Map(trips.flatMap(trip => trip.stops.map((stop, index) => [
    stop.siteId, { vanId: trip.vanId, order: index },
  ] as const)))
  const known = new Set([...Object.keys(baseline), ...updated.keys()])
  const stopsChanged = [...known].filter(siteId => {
    if (receipts.some(receipt => receipt.siteId === siteId)) return false
    const prior = baseline[siteId]
    const next = updated.get(siteId)
    return prior?.vanId !== next?.vanId || prior?.order !== next?.order
  }).length
  return {
    requested, stock, onTime, lowIncomeOnTime, late, discarded, undelivered,
    coverage: requested ? onTime / requested : 1,
    lowIncomeCoverage: requestedLow ? lowIncomeOnTime / requestedLow : 1,
    lowestTenCoverage: lowest.reduce((acc, value) => acc + value, 0) / (lowest.length || 1),
    cost, costPerOnTimeMeal: onTime ? cost / onTime : null, stopsChanged,
  }
}
