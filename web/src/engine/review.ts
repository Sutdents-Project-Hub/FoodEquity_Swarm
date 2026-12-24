import { groups, planSchema, total, zero } from './model'
import type { Demand, Leg, Plan, Point, Snapshot } from './model'
import { parameters } from './parameters'

export type ReviewIssue = { code: string; message: string; vanId?: string; siteId?: string; overBy?: number }
export type Review = { ok: boolean; issues: ReviewIssue[]; onTime: number; cost: number; stock: number }

function kilometres(origin: Point, destination: Point) {
  const [x, y] = origin
  const [toX, toY] = destination
  const degrees = Math.PI / 180
  const averageLatitude = (y + toY) / 2 * degrees
  const delta = Math.sqrt(((toX - x) * Math.cos(averageLatitude)) ** 2 + (toY - y) ** 2)
  return delta * degrees * parameters.detour * 6371
}

function drivingMinutes(km: number) {
  return Math.ceil(60 * km / parameters.speedKph)
}

function sameLeg(a: Leg, b: Leg) {
  return a.depart === b.depart && a.arrive === b.arrive &&
    a.from.every((value, index) => value === b.from[index]) &&
    a.to.every((value, index) => value === b.to[index])
}

export function reviewPlan(snapshot: Snapshot, input: unknown): Review {
  const issues: ReviewIssue[] = []
  const fail = (code: string, message: string, vanId?: string, siteId?: string) => {
    issues.push({ code, message, vanId, siteId })
  }
  const stockTotal = snapshot.world.stock.reduce((sum, batch) => sum + batch.meals, 0)
  const parsed = planSchema.safeParse(input)
  if (!parsed.success) {
    fail('schema', parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`).join('; '))
    return { ok: false, issues, onTime: 0, cost: 0, stock: stockTotal }
  }
  const plan: Plan = parsed.data
  const { world, effects, anchors, receipts } = snapshot
  const batches = new Map(world.stock.map(batch => [batch.id, batch]))
  const used = new Map<string, number>()
  const served = new Map<string, Demand>()
  const previousTrips = new Map<string, { returnAt: number; count: number }>()
  const stopIds = new Set<string>()
  const loads: { batchId: string; meals: number; time: number; vanId: string }[] = []
  let cost = snapshot.accruedCost + (world.backup ? parameters.backupFixedCost : 0)
  let onTime = 0
  let late = 0
  let lowIncomeOnTime = 0

  function processPortions(portions: Plan['trips'][number]['stops'][number]['portions'], at: number,
    siteId: string, vanId: string, loadedAt?: number) {
    const site = world.sites.find(candidate => candidate.id === siteId)
    const delivered = served.get(siteId) ?? zero()
    for (const { batchId, group, meals } of portions) {
      const stock = batches.get(batchId)
      if (!stock) {
        fail('stock', `Unknown batch ${batchId}.`, vanId, siteId)
        continue
      }
      if (loadedAt !== undefined) loads.push({ batchId, meals, time: loadedAt, vanId })
      const quantity = (used.get(batchId) ?? 0) + meals
      used.set(batchId, quantity)
      if (quantity > stock.meals) fail('stock', `${batchId} allocates ${quantity} of ${stock.meals} meals.`, vanId, siteId)
      if (loadedAt !== undefined && loadedAt < stock.readyAt) {
        fail('ready', `${batchId} is ready at ${stock.readyAt}, after loading at ${loadedAt}.`, vanId, siteId)
      }
      if (at > stock.useBy) fail('expiry', `${batchId} expires at ${stock.useBy}, before arrival at ${at}.`, vanId, siteId)
      if (at > stock.useBy || (site && at > site.open[1])) late += meals
      else {
        onTime += meals
        if (group === 'lowIncome') lowIncomeOnTime += meals
      }
      delivered[group] += meals
    }
    served.set(siteId, delivered)
  }

  for (const receipt of receipts) processPortions(receipt.portions, receipt.at, receipt.siteId, receipt.vanId)
  const alreadyDelivered = new Map(used)
  for (const trip of plan.trips) {
    const vanId = trip.vanId
    const van = world.vans.find(candidate => candidate.id === vanId)
    const previous = previousTrips.get(vanId)
    if (!van || (previous?.count ?? 0) >= (van.tripLimit ?? 2)) {
      fail('van', `Unknown van or trip limit exceeded for ${vanId}.`, vanId)
      continue
    }
    const stopsSeen = new Set<string>()
    const depot = world.depot.point
    const origin = previous ? depot : anchors[vanId]?.point ?? depot
    let unavailableUntil = van.shift[0]
    for (const { change, at } of effects) {
      if (change.type === 'breakdown' && change.vanId === vanId) {
        unavailableUntil = change.minutes === undefined ? 1440 : Math.max(at, unavailableUntil) + change.minutes
      } else if (change.type === 'delay' && change.vanId === vanId) {
        unavailableUntil = Math.max(at, unavailableUntil) + change.minutes
      }
    }
    const earliest = Math.max(world.now, unavailableUntil, previous?.returnAt ?? anchors[vanId]?.until ?? world.now)
    if (trip.start < earliest) fail('availability', `${vanId} cannot start before ${earliest}.`, vanId)
    if (origin.some((value, index) => value !== trip.anchor[index])) fail('position', 'Trip starts from the wrong position.', vanId)
    let km = kilometres(origin, depot)
    const atDepot = trip.start + drivingMinutes(km)
    const legs: Leg[] = km > 0 ? [{ from: origin, to: depot, depart: trip.start, arrive: atDepot }] : []
    if (trip.loadAt < atDepot || trip.depart !== trip.loadAt + parameters.loading) {
      fail('loading', 'The van needs time to reach the depot and load.', vanId)
    }
    let point = depot
    let clock = Math.max(trip.depart, atDepot + parameters.loading)
    let loaded = 0
    for (const stop of trip.stops) {
      const site = world.sites.find(candidate => candidate.id === stop.siteId)
      if (!site || stopsSeen.has(stop.siteId) || stopIds.has(stop.id)) {
        fail('site', `Unknown or duplicate stop ${stop.siteId}.`, vanId, stop.siteId)
        continue
      }
      stopsSeen.add(site.id)
      stopIds.add(stop.id)
      let extra = 0
      for (const { change, at } of effects) {
        if (change.type !== 'closure' || change.siteId !== site.id) continue
        const remaining = at + change.minutes - clock
        if (at <= clock && remaining > 0) extra += Math.min(Math.floor((remaining + 1) / 2), 25)
      }
      const length = kilometres(point, site.point)
      const earliestArrival = clock + drivingMinutes(length) + extra
      const serviceAt = Math.max(site.open[0], earliestArrival)
      if (stop.ready !== earliestArrival || stop.arrive !== serviceAt) {
        fail('arrival', `${site.name} travel ends at ${earliestArrival}, versus the planned ${stop.ready}. Service would start at ${serviceAt}.`, vanId, site.id)
      }
      const actual = Math.max(serviceAt, stop.arrive)
      if (actual > site.open[1]) fail('window', `${site.name} closes before arrival at ${actual}.`, vanId, site.id)
      processPortions(stop.portions, actual, site.id, vanId, trip.loadAt)
      loaded += stop.portions.reduce((sum, portion) => sum + portion.meals, 0)
      km += length
      legs.push({ from: point, to: site.point, depart: clock, arrive: earliestArrival })
      point = site.point
      clock = actual + parameters.service
    }
    if (loaded > van.capacity) fail('capacity', `Load ${loaded} exceeds ${vanId} capacity ${van.capacity}.`, vanId)
    const returnKm = kilometres(point, depot)
    const returnAt = clock + drivingMinutes(returnKm)
    legs.push({ from: point, to: depot, depart: clock, arrive: returnAt })
    km += returnKm
    if (returnAt > van.shift[1] || returnAt !== trip.returnAt) {
      fail('shift', `Return at ${returnAt} does not match the plan or exceeds the shift ending at ${van.shift[1]}.`, vanId)
    }
    if (trip.legs.length !== legs.length || trip.legs.some((leg, index) => !sameLeg(leg, legs[index]))) {
      fail('legs', 'Displayed driving legs do not match the recalculated trip.', vanId)
    }
    const charge = km * van.costPerKm + (returnAt - trip.start) * van.costPerHour / 60
    if (Math.abs(km - trip.km) > 1e-7 || Math.abs(charge - trip.cost) > 1e-7) {
      fail('cost', 'Distance or cost differs from the recalculation.', vanId)
    }
    previousTrips.set(vanId, { returnAt, count: (previous?.count ?? 0) + 1 })
    cost += charge
  }

  for (const load of loads.sort((a, b) => a.time - b.time)) {
    const batch = batches.get(load.batchId)!
    const unreturned = snapshot.holds.filter(hold => hold.batchId === load.batchId && hold.until > load.time)
      .reduce((sum, hold) => sum + hold.meals, 0)
    const totalLoaded = (alreadyDelivered.get(load.batchId) ?? 0) + load.meals
    if (totalLoaded > batch.meals - unreturned) {
      fail('cargo', `Load for ${load.batchId} includes meals still on a previous trip.`, load.vanId)
    }
    alreadyDelivered.set(load.batchId, totalLoaded)
  }

  const unmet = new Map(plan.unmet.map(entry => [entry.siteId, entry]))
  if (unmet.size !== plan.unmet.length || [...unmet.keys()].some(id => !world.sites.some(site => site.id === id))) {
    fail('unmet', 'Unmet demand contains duplicate or unknown sites.')
  }
  let requested = 0
  let requestedLow = 0
  let discarded = 0
  let undelivered = 0
  for (const site of world.sites) {
    const counts = served.get(site.id) ?? zero()
    const missing = unmet.get(site.id) ?? zero()
    requested += total(site.carriedOver) + total(site.requests)
    requestedLow += site.carriedOver.lowIncome + site.requests.lowIncome
    for (const group of groups) {
      const expected = site.requests[group] + site.carriedOver[group]
      if (counts[group] > expected) fail('demand', `Dispatched more than ${site.id} requested.`, undefined, site.id)
      if (expected - counts[group] !== missing[group]) {
        fail('unmet', `Reported unmet demand for ${site.id} does not match the counted meals.`, undefined, site.id)
      }
    }
  }
  for (const batch of world.stock) {
    const unused = batch.meals - (used.get(batch.id) ?? 0)
    if (batch.useBy < parameters.end) discarded += unused
    else undelivered += unused
  }
  const metrics = plan.metrics
  if (stockTotal !== metrics.stock || metrics.onTime !== onTime || metrics.lowIncomeOnTime !== lowIncomeOnTime ||
    metrics.requested !== requested || metrics.late !== late || metrics.discarded !== discarded ||
    metrics.undelivered !== undelivered || Math.abs(metrics.cost - cost) > 1e-7 ||
    Math.abs(metrics.coverage - (requested ? onTime / requested : 1)) > 1e-9 ||
    Math.abs(metrics.lowIncomeCoverage - (requestedLow ? lowIncomeOnTime / requestedLow : 1)) > 1e-9) {
    fail('summary', 'Published totals do not match the independent count.')
  }
  if (plan.options.dailyBudget !== undefined && cost - plan.options.dailyBudget > 1e-7) {
    const overBy = cost - plan.options.dailyBudget
    issues.push({ code: 'budget', message: `The plan is CAD ${overBy.toFixed(2)} over the daily budget.`, overBy })
  }
  if (plan.options.dailyBudget !== undefined && !plan.trips.length &&
    requested > onTime && stockTotal > onTime) {
    fail('no-service', 'No delivery fits the current limits. A coordinator must decide how to proceed.')
  }
  return { ok: issues.length === 0, issues, onTime, cost, stock: stockTotal }
}
