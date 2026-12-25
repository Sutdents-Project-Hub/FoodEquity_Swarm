import { groups, outstanding, planSchema, total, tripSchema, zero } from './model'
import type { Demand, Leg, Plan, Point, Snapshot } from './model'
import { parameters } from './parameters'
import { targetsFor } from './policy'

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

function drivingMinutes(km: number, kilometresPerHour: number) {
  return Math.ceil(60 * km / kilometresPerHour)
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
  const stay = world.own?.pace?.service ?? parameters.service
  const speed = world.own?.pace?.speedKph ?? parameters.speedKph
  const batches = new Map(world.stock.map(batch => [batch.id, batch]))
  const used = new Map<string, number>()
  const served = new Map<string, Demand>()
  const punctual = new Map<string, number>()
  const stopOrder = new Map<string, { vanId: string; order: number }>()
  const previousTrips = new Map<string, { returnAt: number; count: number }>()
  const stopIds = new Set<string>()
  /** When each van that is out is back at the depot, with everything on board. */
  const backAt = new Map<string, number>()
  const loads: { batchId: string; meals: number; time: number; vanId: string }[] = []
  /** Money that no plan can bring back. */
  let committed = snapshot.accruedCost + (world.backup ? parameters.backupFixedCost : 0)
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
        punctual.set(siteId, (punctual.get(siteId) ?? 0) + meals)
        if (group === 'lowIncome') lowIncomeOnTime += meals
      }
      delivered[group] += meals
    }
    served.set(siteId, delivered)
  }

  /** When a van can drive again. It and its driver are counted apart: a repair can be done before the driver's day begins. */
  function drivesFrom(vanId: string, shiftStart: number) {
    let driverFrom = shiftStart
    let unavailableUntil = driverFrom
    let repairUnknown = false
    for (const { change, at } of effects) {
      if (change.type === 'breakdown' && change.vanId === vanId) {
        if (change.minutes === undefined) repairUnknown = true
        else {
          unavailableUntil = (repairUnknown ? at : Math.max(at, unavailableUntil)) + change.minutes
          repairUnknown = false
        }
      } else if (change.type === 'delay' && change.vanId === vanId) {
        driverFrom = Math.max(at, driverFrom) + change.minutes
        unavailableUntil = Math.max(at, unavailableUntil) + change.minutes
      }
      unavailableUntil = Math.max(unavailableUntil, driverFrom)
    }
    return repairUnknown ? 1440 : unavailableUntil
  }

  /** The last drop of the trip a van is on takes its time, whatever was reported since. */
  const servedUntil = (vanId: string, depart: number) => receipts.reduce((until, receipt) =>
    receipt.vanId === vanId && receipt.at >= depart ? Math.max(until, receipt.at + stay) : until, 0)

  // The way home of vans without a stop left is paid whatever the plan is. It is driven again here.
  for (const { vanId, anchor, start, depart, legs, returnAt } of snapshot.homeward) {
    const van = world.vans.find(candidate => candidate.id === vanId)!
    const km = kilometres(anchor, world.depot.point)
    const earliest = Math.max(legs[0].depart, world.now, servedUntil(vanId, depart), drivesFrom(vanId, van.shift[0])) + drivingMinutes(km - 1e-6, speed)
    if (returnAt < earliest) fail('return', `${vanId} cannot be back before ${earliest}.`, vanId)
    backAt.set(vanId, Math.max(returnAt, earliest))
    if (backAt.get(vanId)! < 1440) committed += km * van.costPerKm + (backAt.get(vanId)! - start) * van.costPerHour / 60
  }
  for (const { vanId, stops } of snapshot.underway) {
    const last = stops.at(-1)!
    const site = world.sites.find(candidate => candidate.id === last.siteId)!
    backAt.set(vanId, last.arrive + stay + drivingMinutes(kilometres(site.point, world.depot.point), speed))
  }
  let cost = committed
  // Meals cannot be at the depot before the van that carries them.
  const holds = snapshot.holds.map(hold => ({ ...hold, until: Math.max(hold.until, backAt.get(hold.vanId) ?? 0) }))

  for (const receipt of receipts) processPortions(receipt.portions, receipt.at, receipt.siteId, receipt.vanId)
  const alreadyDelivered = new Map(used)
  const available = world.stock.reduce((sum, batch) => {
    if (batch.useBy < world.now) return sum
    const stranded = holds.reduce((count, hold) =>
      count + (hold.batchId === batch.id && hold.until > batch.useBy ? hold.meals : 0), 0)
    return sum + Math.max(0, batch.meals - (alreadyDelivered.get(batch.id) ?? 0) - stranded)
  }, 0)
  const needs = Object.fromEntries(world.sites.map(site => [site.id, outstanding(site, receipts)]))
  const targets = targetsFor(snapshot, available, plan.options)
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  const [onRoad, planned] = [snapshot.underway, snapshot.planned?.trips ?? []].map(trips => trips.map(trip => tripSchema.parse(trip)))
  for (const { vanId, ...trip } of onRoad) if (!plan.trips.some(other => same(other, { vanId, ...trip }))) {
    fail('underway', `${vanId} is on the road and has to keep its stops and meals.`, vanId)
  }
  for (const trip of plan.trips) {
    const vanId = trip.vanId
    const van = world.vans.find(candidate => candidate.id === vanId)
    const previous = previousTrips.get(vanId)
    // Loads that already left still count towards the van's day, and the trip it is on is one of them.
    const moving = !previous && onRoad.some(other => same(other, trip))
    if (!van || (!moving && (snapshot.departed[vanId] ?? 0) + (previous?.count ?? 0) >= (van.tripLimit ?? 2))) {
      fail('van', `Unknown van or trip limit exceeded for ${vanId}.`, vanId)
      continue
    }
    const stopsSeen = new Set<string>()
    const depot = world.depot.point
    const origin = moving ? trip.anchor : previous ? depot : anchors[vanId]?.point ?? depot
    const unavailableUntil = drivesFrom(vanId, van.shift[0])
    const earliest = moving ? world.now : Math.max(world.now, unavailableUntil, previous?.returnAt ?? Math.max(anchors[vanId]?.until ?? 0, backAt.get(vanId) ?? 0))
    if (trip.start < earliest || (moving && (trip.stops[0].arrive < unavailableUntil || (trip.legs[0]?.depart ?? 0) < servedUntil(vanId, trip.depart)))) fail('availability', `${vanId} cannot start before ${earliest}.`, vanId)
    if (origin.some((value, index) => value !== trip.anchor[index])) fail('position', 'Trip starts from the wrong position.', vanId)
    let km = moving ? 0 : kilometres(origin, depot)
    const atDepot = trip.start + drivingMinutes(km, speed)
    const legs: Leg[] = km > 0 ? [{ from: origin, to: depot, depart: trip.start, arrive: atDepot }] : []
    // The approved trip can go on when its van was being loaded at the time of the change.
    const loading = km === 0 && trip.loadAt <= world.now && world.now < trip.depart && planned.some(other => same(other, trip))
    if ((!moving && !loading && trip.loadAt < atDepot) || trip.depart !== trip.loadAt + parameters.loading) {
      fail('loading', 'The van needs time to reach the depot and load.', vanId)
    }
    let point = moving ? origin : depot
    let clock = moving ? trip.legs[0]?.depart ?? world.now : loading ? trip.depart : Math.max(trip.depart, atDepot + parameters.loading)
    if (clock < world.now) fail('legs', 'A van cannot leave in the past.', vanId)
    let loaded = 0
    for (const [order, stop] of trip.stops.entries()) {
      const site = world.sites.find(candidate => candidate.id === stop.siteId)
      if (!site || stopsSeen.has(stop.siteId) || stopIds.has(stop.id)) {
        fail('site', `Unknown or duplicate stop ${stop.siteId}.`, vanId, stop.siteId)
        continue
      }
      stopsSeen.add(site.id)
      stopIds.add(stop.id)
      stopOrder.set(site.id, { vanId, order })
      let extra = 0
      for (const { change, at } of effects) {
        if (change.type !== 'closure' || change.siteId !== site.id) continue
        const remaining = at + change.minutes - clock
        if (at <= clock && remaining > 0) extra += Math.min(Math.floor((remaining + 1) / 2), 25)
      }
      const length = kilometres(point, site.point)
      let earliestArrival = clock + drivingMinutes(length, speed) + extra
      // A van already on this road keeps the arrival it left with. That is a rounded time, so it can only be later.
      if (moving && !order && trip.legs[0]?.arrive >= clock + drivingMinutes(length - 1e-6, speed)) earliestArrival = trip.legs[0].arrive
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
      clock = actual + stay
    }
    if (loaded > van.capacity) fail('capacity', `Load ${loaded} exceeds ${vanId} capacity ${van.capacity}.`, vanId)
    const returnKm = kilometres(point, depot)
    const returnAt = clock + drivingMinutes(returnKm, speed)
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
    previousTrips.set(vanId, { returnAt, count: (previous?.count ?? 0) + (moving ? 0 : 1) })
    cost += charge
  }

  for (const load of loads.sort((a, b) => a.time - b.time)) {
    const batch = batches.get(load.batchId)!
    const unreturned = holds.filter(hold => hold.batchId === load.batchId && hold.until > load.time)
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
  const communities = new Map<number, { demand: number; served: number }>()
  for (const site of world.sites) {
    const counts = served.get(site.id) ?? zero()
    const entry = unmet.get(site.id)
    const missing = entry ?? zero()
    requested += total(site.carriedOver) + total(site.requests)
    requestedLow += site.carriedOver.lowIncome + site.requests.lowIncome
    const demand = total(outstanding(site, []))
    const community = communities.get(site.neighbourhoodId) ?? { demand: 0, served: 0 }
    community.demand += demand
    community.served += punctual.get(site.id) ?? 0
    communities.set(site.neighbourhoodId, community)
    const candidate = plan.targets[site.id]
    const target = targets[site.id]
    if (!candidate || groups.some(group => candidate[group] !== target[group])) {
      fail('targets', 'The proposed share differs from the selected allocation rule.', undefined, site.id)
    }
    if (entry) {
      const { details } = entry
      const need = total(needs[site.id])
      if (!total(missing) || details.requested !== need || details.planned !== need - total(missing) ||
        details.target !== total(target) || details.availableMeals !== available || details.opensAt !== site.open[0] ||
        details.closesAt !== site.open[1] || details.dailyBudget !== plan.options.dailyBudget) {
        fail('unmet-details', 'The explanation does not match the counted demand, allocation, supply or limits.', undefined, site.id)
      }
    }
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
    if (batch.useBy < (world.own?.hours[1] ?? parameters.end)) discarded += unused
    else undelivered += unused
  }
  if (Object.keys(plan.targets).length !== world.sites.length) fail('targets', 'The allocation has extra or missing sites.')
  const lowest = [...communities.values()].map(({ demand, served }) => demand ? served / demand : 1)
    .sort((a, b) => a - b).slice(0, 10)
  const lowestCoverage = lowest.reduce((sum, ratio) => sum + ratio, 0) / (lowest.length || 1)
  const received = new Set(receipts.map(receipt => receipt.siteId))
  const stopsChanged = [...new Set([...Object.keys(snapshot.baseline), ...stopOrder.keys()])].filter(siteId => {
    if (received.has(siteId)) return false
    const original = snapshot.baseline[siteId]
    const scheduled = stopOrder.get(siteId)
    return original?.vanId !== scheduled?.vanId || original?.order !== scheduled?.order
  }).length
  const metrics = plan.metrics
  if (stockTotal !== metrics.stock || metrics.onTime !== onTime || metrics.lowIncomeOnTime !== lowIncomeOnTime ||
    metrics.requested !== requested || metrics.late !== late || metrics.discarded !== discarded ||
    metrics.undelivered !== undelivered || Math.abs(metrics.cost - cost) > 1e-7 ||
    metrics.stopsChanged !== stopsChanged || Math.abs(metrics.lowestTenCoverage - lowestCoverage) > 1e-9 ||
    (onTime ? metrics.costPerOnTimeMeal === null || Math.abs(metrics.costPerOnTimeMeal - cost / onTime) > 1e-9
      : metrics.costPerOnTimeMeal !== null) ||
    Math.abs(metrics.coverage - (requested ? onTime / requested : 1)) > 1e-9 ||
    Math.abs(metrics.lowIncomeCoverage - (requestedLow ? lowIncomeOnTime / requestedLow : 1)) > 1e-9) {
    fail('summary', 'Published totals do not match the independent count.')
  }
  // No limit can bring back money for vans that are on the road. It then stops every trip that has not left.
  const spent = onRoad.length || snapshot.homeward.length ? onRoad.reduce((sum, trip) => sum + trip.cost, committed) : 0
  if (plan.options.dailyBudget !== undefined && cost - Math.max(plan.options.dailyBudget, spent) > 1e-7) {
    const overBy = cost - plan.options.dailyBudget
    issues.push({ code: 'budget', message: `The plan is CAD ${overBy.toFixed(2)} over the daily budget.`, overBy })
  }
  // An empty plan is fine once every request or every usable meal is dealt with. Otherwise a person must decide.
  if (!plan.trips.length && available > 0 && Object.values(needs).some(total)) {
    fail('no-service', 'No van can deliver within the current limits. A coordinator must decide how to proceed.')
  }
  return { ok: issues.length === 0, issues, onTime, cost, stock: stockTotal }
}
