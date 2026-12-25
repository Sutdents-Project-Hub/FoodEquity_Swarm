import { asReceipts, groups, outstanding, received, total, zero } from './model'
import type { Demand, Leg, Options, Plan, Portion, Site, Snapshot, Trip, Unmet, Van } from './model'
import { parameters as p } from './parameters'
import { dayEnd, firstLoad, paceOf } from './hours'
import { allocate, bySite, targetsFor } from './policy'
import { availableAt, closureDelay, distance, inventory, loadsLeft, travelTime } from './world'
import type { Lot } from './world'
import { measure } from './metrics'
import { planOwnRoutes } from './own-routing'

type Timing = { site: Site; ready: number; arrive: number; maxStock: number }
type Run = Omit<Trip, 'stops'> & { timings: Timing[] }
type Route = { van: Van; sites: Site[]; run: Run | undefined; meals: number }
type Offer = { route: Route; sites: Site[]; run: Run; meals: number; score: number }

/**
 * Plans every trip that has not left yet. Vans on the road keep their stops and meals: the planner sees those as handed
 * over, and as a van that is back at the depot when its trip ends.
 */
export function planRoutes(snapshot: Snapshot, options: Options, ceiling = Infinity, economy = false): Plan {
  const route = snapshot.world.own ? planOwnRoutes : simulatedRoutes
  const { underway, homeward } = snapshot
  const coming = asReceipts(underway)
  // What the vans on the road still cost is spent as well.
  const plan = route({
    ...snapshot, underway: [], homeward: [], receipts: [...snapshot.receipts, ...coming],
    accruedCost: [...underway, ...homeward].reduce((sum, trip) => sum + trip.cost, snapshot.accruedCost),
  }, options, ceiling, economy)
  if (!underway.length) return plan
  // A site can be on a trip that has left and on the van's next one.
  const used = new Set(coming.map(({ stopId }) => stopId))
  const trips = [...underway, ...plan.trips.map(trip => ({
    ...trip, stops: trip.stops.map(stop => used.has(stop.id) ? { ...stop, id: `${stop.id}-again` } : stop),
  }))]
  const supply = inventory(snapshot).reduce((sum, lot) => sum + lot.meals, 0)
  const targets = targetsFor(snapshot, supply, options)
  return {
    ...plan, trips, targets, metrics: measure(snapshot, trips, dayEnd(snapshot.world)), unmet: plan.unmet.map(entry => {
      const meals = coming.filter(({ siteId }) => siteId === entry.siteId).flatMap(({ portions }) => portions).reduce((sum, portion) => sum + portion.meals, 0)
      return { ...entry, details: { ...entry.details, availableMeals: supply, target: total(targets[entry.siteId]),
        requested: entry.details.requested + meals, planned: entry.details.planned + meals } }
    }),
  }
}

/** The routing the experiment recorded. A food bank's own day has its own, and `scripts/own-day-check.ts` compares the two. */
export function simulatedRoutes(snapshot: Snapshot, options: Options, ceiling = Infinity, economy = false): Plan {
  const stock = inventory(snapshot)
  // Explain both waves using the same starting supply used to set the first targets.
  const availableMeals = stock.reduce((sum, lot) => sum + lot.meals, 0)
  const { world, departed } = snapshot
  const able = (loads: number) => world.vans.filter(van => loadsLeft(van, departed) >= loads)
  const had = received(snapshot.receipts)
  const first = planWave({ ...snapshot, world: { ...world, vans: able(1) } }, options, stock, 1, ceiling, economy, had)
  const vans = able(2)
  if (!vans.length || !first.stock.length || !first.unmet.length) return assemble(first.trips, first.unmet)
  const anchors = { ...snapshot.anchors, ...Object.fromEntries(first.trips.map(trip => [
    trip.vanId, { point: world.depot.point, until: trip.returnAt },
  ])) }
  const firstCost = first.trips.reduce((sum, trip) => sum + trip.cost, 0)
  const second = planWave({
    ...snapshot, world: { ...world, vans }, anchors, receipts: [...snapshot.receipts, ...asReceipts(first.trips)],
    accruedCost: snapshot.accruedCost + firstCost,
  }, options, first.stock, 2, ceiling, economy, had)
  return assemble([...first.trips, ...second.trips], second.unmet, second)

  function assemble(trips: Trip[], unmet: Unmet[], second?: typeof first): Plan {
    const served = new Map<string, number>()
    for (const trip of trips) for (const stop of trip.stops) {
      served.set(stop.siteId, (served.get(stop.siteId) ?? 0) + stop.portions.reduce((sum, portion) => sum + portion.meals, 0))
    }
    const reasons = unmet.map(entry => ({
      ...entry, ...(able(1).length ? {} : { code: 'trips' as const, reason: 'Every van has already left with its last load.' }),
      details: { ...entry.details, planned: served.get(entry.siteId) ?? 0,
        target: total(first.targets[entry.siteId]), availableMeals, requested: (served.get(entry.siteId) ?? 0) + total(entry) },
    }))
    return {
      options, trips, unmet: reasons, targets: first.targets, metrics: measure(snapshot, trips, dayEnd(world)),
      operations: first.operations + (second?.operations ?? 0), bids: first.bids + (second?.bids ?? 0),
      trades: first.trades + (second?.trades ?? 0),
    }
  }
}

function planWave(snapshot: Snapshot, options: Options, stock: Lot[], wave: number, ceiling: number, economy: boolean,
  had: Record<string, Demand>) {
  const { world, effects, receipts, anchors } = snapshot
  const { service } = paceOf(world)
  const operationLimit = world.vans.some(van => (van.tripLimit ?? 2) > 1) ? Math.floor(p.routingBudget / 2) : p.routingBudget
  const fixedCost = snapshot.accruedCost + (world.backup ? p.backupFixedCost : 0)
  const remaining = Object.fromEntries(stock.map(lot => [lot.key, lot.meals]))
  const supply = stock.reduce((sum, lot) => sum + lot.meals, 0)
  const needs = Object.fromEntries(world.sites.map(site => [site.id, outstanding(site, receipts)]))
  const targets = allocate(world.sites, needs, supply, options, {}, undefined, had)
  const routes: Route[] = world.vans.map(van => ({ van, sites: [], run: undefined, meals: 0 }))
  const distances = new Map<string, number>()
  let operations = 0
  let bids = 0
  let trades = 0

  function cachedDistance(fromId: string, toId: string, from: Leg['from'], to: Leg['to']) {
    const key = fromId < toId ? `${fromId}/${toId}` : `${toId}/${fromId}`
    const existing = distances.get(key)
    if (existing !== undefined) return existing
    const km = distance(from, to)
    distances.set(key, km)
    return km
  }

  function schedule(van: Van, sites: Site[], minimumLoadAt = world.now): Run | undefined {
    const anchor = anchors[van.id]?.point ?? world.depot.point
    const start = availableAt(van, effects, Math.max(world.now, anchors[van.id]?.until ?? world.now))
    const initialKm = cachedDistance(`current-${van.id}`, world.depot.id, anchor, world.depot.point)
    const warehouseAt = start + travelTime(initialKm, world)
    const availableStock = stock.filter(batch => batch.useBy >= warehouseAt + p.loading)
    if (!availableStock.length) return undefined
    const nextBatch = Math.min(...availableStock.map(batch => batch.readyAt))
    const loadAt = Math.max(warehouseAt, nextBatch, firstLoad(world), minimumLoadAt)
    const depart = loadAt + p.loading
    if (depart > van.shift[1]) return undefined
    const loadedStock = availableStock.filter(batch => batch.readyAt <= loadAt)
    const stockByDeadline = loadedStock.map(batch => [batch.useBy, remaining[batch.key]] as const)
    const legs: Leg[] = []
    if (initialKm > 0) legs.push({ from: anchor, to: world.depot.point, depart: start, arrive: warehouseAt })
    let last = world.depot.point
    let lastId = world.depot.id
    let time = depart
    let km = initialKm
    const timings: Timing[] = []
    for (const site of sites) {
      const length = cachedDistance(lastId, site.id, last, site.point)
      const ready = time + travelTime(length, world) + closureDelay(effects, site.id, time)
      const arrive = Math.max(ready, site.open[0])
      const maxStock = stockByDeadline.reduce((sum, [deadline, meals]) => deadline >= arrive ? sum + meals : sum, 0)
      if (arrive > site.open[1] || maxStock === 0) return undefined
      legs.push({ from: last, to: site.point, depart: time, arrive: ready })
      timings.push({ site, ready, arrive, maxStock })
      time = arrive + service
      km += length
      last = site.point
      lastId = site.id
    }
    const back = cachedDistance(lastId, world.depot.id, last, world.depot.point)
    const returnAt = time + travelTime(back, world)
    if (returnAt > van.shift[1]) return undefined
    legs.push({ from: last, to: world.depot.point, depart: time, arrive: returnAt })
    km += back
    return {
      vanId: van.id, anchor, start, loadAt, depart, timings, returnAt, legs, km,
      cost: km * van.costPerKm + (returnAt - start) / 60 * van.costPerHour,
    }
  }

  function canAfford(route: Route, next: Run) {
    if (ceiling === Infinity) return true
    return fixedCost + next.cost + routes.reduce((sum, other) =>
      sum + (other !== route ? other.run?.cost ?? 0 : 0), 0) <= ceiling + 1e-8
  }

  function offer(route: Route, site: Site, index: number, ignoreBudget = false): Offer | undefined {
    if (!ignoreBudget && operations >= operationLimit) return undefined
    const meals = Math.min(route.van.capacity - route.meals, total(targets[site.id]))
    if (meals <= 0) return undefined
    operations++
    const sites = route.sites.toSpliced(index, 0, site)
    const run = schedule(route.van, sites)
    if (!run || !canAfford(route, run)) return undefined
    const incremental = run.cost - (route.run?.cost ?? 0)
    const addedTime = run.returnAt - run.start - (route.run ? route.run.returnAt - route.run.start : 0)
    const slack = Math.min(...run.timings.map(stop => stop.site.open[1] - stop.arrive))
    const stability = snapshot.baseline[site.id]?.vanId === route.van.id ? 1 : 0
    const score = economy ? meals / Math.max(1, incremental) : options.routing === 'swarm'
      ? meals - incremental * 1.9 - addedTime * 0.085 - 18 / (slack + 1) + stability * 3.5
      : meals - incremental * 0.85 - addedTime * 0.065 - 7 / (slack + 1)
    return { route, sites, run, meals, score }
  }

  function choose(current: Offer | undefined, next: Offer | undefined) {
    return next && canAfford(next.route, next.run) && (!current || next.score > current.score) ? next : current
  }

  function accept({ route, sites, run, meals }: Offer) {
    route.sites = sites
    route.run = run
    route.meals += meals
  }

  const active = world.sites.filter(site => total(targets[site.id]) > 0)
  if (options.routing === 'fixed') {
    const missed: Site[] = []
    for (const route of routes) {
      const morning = active.filter(site => site.morningVan === route.van.id)
        .sort((a, b) => a.morningOrder - b.morningOrder)
      for (const site of morning) {
        const candidate = offer(route, site, route.sites.length, true)
        if (candidate) accept(candidate)
        else missed.push(site)
      }
    }
    for (const site of missed) {
      let rescue: Offer | undefined
      for (const route of routes) {
        const last = route.sites.at(-1)
        if (route.van.id === site.morningVan || !last || distance(last.point, site.point) > p.rescueKm) continue
        rescue = choose(rescue, offer(route, site, route.sites.length, true))
      }
      if (rescue) accept(rescue)
    }
  } else {
    const pending = [...active]
    const constructionLimit = Math.floor(operationLimit * 0.78)
    // An unchanged van can reuse its prior bids until a stop is awarded to it.
    const bidsByVan = new Map<string, Map<string, Offer | undefined>>()
    const centralOrder = (a: Site, b: Site) => total(targets[b.id]) - total(targets[a.id]) ||
      a.open[1] - b.open[1] || total(b.carriedOver) - total(a.carriedOver)
    if (options.routing === 'central') pending.sort(centralOrder)
    while (pending.length && operations < constructionLimit) {
      let winner: Offer | undefined
      let winnerIndex = -1
      let nomineeIndex = 0
      const roster = options.routing === 'central' ? pending.slice(0, 4) : pending
      for (const site of roster) {
        let nominee: Offer | undefined
        for (const route of routes) {
          let best: Offer | undefined
          const cache = bidsByVan.get(route.van.id) ?? new Map<string, Offer | undefined>()
          if (options.routing === 'swarm' && cache.has(site.id)) best = cache.get(site.id)
          else {
            for (let index = 0; index <= route.sites.length && operations < constructionLimit; index++) {
              best = choose(best, offer(route, site, index))
            }
            if (options.routing === 'swarm') {
              cache.set(site.id, best)
              bidsByVan.set(route.van.id, cache)
              if (best) bids++
            }
          }
          nominee = choose(nominee, best)
        }
        if (nominee && (!winner || nominee.score > winner.score)) {
          winner = nominee
          winnerIndex = nomineeIndex
        }
        nomineeIndex++
      }
      if (!winner) {
        if (options.routing === 'swarm') break
        pending.shift()
        continue
      }
      accept(winner)
      bidsByVan.delete(winner.route.van.id)
      pending.splice(winnerIndex, 1)
    }

    // Give every still-unserved target a chance before spending the rest of the shared budget on search.
    for (const site of pending.sort(centralOrder)) {
      let best: Offer | undefined
      for (const route of routes) best = choose(best, offer(route, site, route.sites.length))
      if (best) accept(best)
    }
    if (options.routing === 'central') {
      for (const route of routes) {
        for (let i = 0; i < route.sites.length - 1 && operations < operationLimit; i++) {
          for (let j = i + 1; j < route.sites.length && operations < operationLimit; j++) {
            const sites = [...route.sites]
            ;[sites[i], sites[j]] = [sites[j], sites[i]]
            operations++
            const candidate = schedule(route.van, sites)
            if (candidate && route.run && candidate.cost + 0.01 < route.run.cost) {
              Object.assign(route, { sites, run: candidate })
            }
          }
        }
      }
    } else {
      for (let i = 0; i < routes.length; i++) for (let j = i + 1; j < routes.length; j++) {
        const left = routes[i]
        const right = routes[j]
        for (let a = 0; a < left.sites.length && operations + 2 <= operationLimit; a++) {
          for (let b = 0; b < right.sites.length && operations + 2 <= operationLimit; b++) {
            if (!left.run || !right.run) continue
            const leftNext = left.sites.toSpliced(a, 1, right.sites[b])
            const rightNext = right.sites.toSpliced(b, 1, left.sites[a])
            const previousMeals = Math.min(left.van.capacity, left.sites.reduce((sum, site) => sum + total(targets[site.id]), 0)) +
              Math.min(right.van.capacity, right.sites.reduce((sum, site) => sum + total(targets[site.id]), 0))
            const newMeals = Math.min(left.van.capacity, leftNext.reduce((sum, site) => sum + total(targets[site.id]), 0)) +
              Math.min(right.van.capacity, rightNext.reduce((sum, site) => sum + total(targets[site.id]), 0))
            if (newMeals < previousMeals) continue
            const leftRun = schedule(left.van, leftNext)
            const rightRun = schedule(right.van, rightNext)
            operations += 2
            if (leftRun && rightRun && leftRun.cost + rightRun.cost + 0.01 < left.run.cost + right.run.cost) {
              Object.assign(left, { sites: leftNext, run: leftRun })
              Object.assign(right, { sites: rightNext, run: rightRun })
              trades++
            }
          }
        }
      }
    }
  }

  const freshInventory = { ...remaining }
  const shipped = Object.fromEntries(world.sites.map(site => [site.id, zero()]))
  const assigned = new Map<string, Portion[]>()
  const capacity = new Map(world.vans.map(van => [van.id, van.capacity]))
  let timings = routes.flatMap(route => route.run?.timings.map(timing => ({ ...timing, route })) ?? [])
    .sort((a, b) => a.arrive - b.arrive || bySite(a.site, b.site))

  function fill(timing: typeof timings[number], requested: Demand) {
    const { route, site, arrive } = timing
    const portions = assigned.get(site.id) ?? []
    for (const group of groups) {
      for (const batch of stock) {
        if (batch.readyAt > route.run!.loadAt || batch.useBy < arrive) continue
        const meals = Math.min(requested[group] - shipped[site.id][group], remaining[batch.key], capacity.get(route.van.id)!)
        if (meals <= 0) continue
        portions.push({ batchId: batch.id, group, meals })
        capacity.set(route.van.id, capacity.get(route.van.id)! - meals)
        remaining[batch.key] -= meals
        shipped[site.id][group] += meals
      }
    }
    if (portions.length) assigned.set(site.id, portions)
  }

  for (const timing of timings) fill(timing, targets[timing.site.id])
  const residualSupply = stock.reduce((sum, batch) => sum + remaining[batch.key], 0)
  if (residualSupply) {
    const visited = timings.map(timing => timing.site)
    const residualNeeds = Object.fromEntries(visited.map(site => [
      site.id, { lowIncome: needs[site.id].lowIncome - shipped[site.id].lowIncome,
        other: needs[site.id].other - shipped[site.id].other },
    ]))
    const limits = Object.fromEntries(timings.map(({ site, route, arrive }) => [
      site.id, Math.min(capacity.get(route.van.id)!, stock.reduce((sum, batch) =>
        batch.readyAt <= route.run!.loadAt && batch.useBy >= arrive ? sum + remaining[batch.key] : sum, 0)),
    ]))
    const extra = allocate(visited, residualNeeds, residualSupply, options, limits)
    for (const timing of timings) {
      const id = timing.site.id
      fill(timing, { lowIncome: shipped[id].lowIncome + extra[id].lowIncome, other: shipped[id].other + extra[id].other })
    }
  }

  // Removing an empty stop makes subsequent visits earlier and leaves their reserved batches usable.
  // A later load can include a newly available batch if reserved food still arrives usable.
  for (const route of routes) {
    const original = route.run
    const spare = capacity.get(route.van.id)!
    if (!original || !spare) continue
    const waitOptions = [...new Set(stock.filter(batch => batch.readyAt > original.loadAt && remaining[batch.key] > 0)
      .map(batch => batch.readyAt))].sort((a, b) => a - b)
    for (const readyAt of waitOptions) {
      const inventoryAfterPacking = { ...remaining }
      Object.assign(remaining, freshInventory)
      const alternative = schedule(route.van, route.sites, readyAt)
      Object.assign(remaining, inventoryAfterPacking)
      if (!alternative || !canAfford(route, alternative) || alternative.timings.some(timing => assigned.get(timing.site.id)?.some(portion =>
        world.stock.find(batch => batch.id === portion.batchId)!.useBy < timing.arrive))) continue
      const substitute = alternative.timings.map(timing => ({ ...timing, route }))
      const residual = Object.fromEntries(substitute.map(({ site }) => [site.id, {
        lowIncome: needs[site.id].lowIncome - shipped[site.id].lowIncome,
        other: needs[site.id].other - shipped[site.id].other,
      }]))
      const limits = Object.fromEntries(substitute.map(({ site, arrive }) => [site.id,
        stock.reduce((sum, batch) => batch.readyAt <= alternative.loadAt && batch.useBy >= arrive
          ? sum + remaining[batch.key] : sum, 0)]))
      if (!Object.values(limits).some(Boolean)) continue
      const extra = allocate(route.sites, residual, spare, options, limits)
      if (!Object.values(extra).some(total)) continue
      route.run = alternative
      for (const timing of substitute) {
        const id = timing.site.id
        fill(timing, { lowIncome: shipped[id].lowIncome + extra[id].lowIncome, other: shipped[id].other + extra[id].other })
      }
      if (capacity.get(route.van.id) === spare) {
        route.run = original
        continue
      }
      timings = timings.filter(timing => timing.route !== route).concat(substitute)
      break
    }
  }

  const trips = routes.flatMap<Trip>(route => {
    const served = route.sites.filter(site => assigned.has(site.id))
    if (!served.length) return []
    const result = scheduleAfterPacking(route, served)
    if (!result) return []
    const { timings: final, ...trip } = result
    return [{ ...trip, stops: final.map(({ site, ready, arrive }) => ({
      id: `drop-${wave}-${route.van.id}-${site.id}`, siteId: site.id, ready, arrive, portions: assigned.get(site.id)!,
    })) }]
  })

  function scheduleAfterPacking(route: Route, served: Site[]): Run | undefined {
    if (served.length === route.sites.length) return route.run
    const unchanged = { ...remaining }
    Object.assign(remaining, freshInventory)
    const result = schedule(route.van, served, route.run!.loadAt)
    Object.assign(remaining, unchanged)
    if (!result) throw new Error('Removing empty stops produced an invalid path')
    return result
  }

  const unmet = world.sites.flatMap<Unmet>(site => {
    const need = needs[site.id]
    const planned = shipped[site.id]
    const lowIncome = need.lowIncome - planned.lowIncome
    const other = need.other - planned.other
    if (!lowIncome && !other) return []
    const timing = timings.find(value => value.site.id === site.id)
    const usable = stock.some(batch => batch.useBy >= site.open[0])
    const couldVisit = routes.some(route => scheduleForReason(route.van, site))
    let detail: Pick<Unmet, 'code' | 'reason'>
    if (ceiling !== Infinity && couldVisit && (timing === undefined || total(planned) < total(targets[site.id]))) {
      detail = { code: 'budget', reason: 'This plan stayed within the daily spending limit.' }
    } else if (!stock.length) detail = { code: 'supply', reason: 'No unexpired meals are available to allocate.' }
    else if (!usable) detail = { code: 'expiry', reason: 'Every remaining batch expires before this site opens.' }
    else if (!couldVisit) detail = { code: 'window', reason: 'No van can reach this site with a usable batch and return within its shift.' }
    else if (options.routing === 'fixed' && !timing) detail = { code: 'fixed', reason: 'The morning route and nearby rescue routes could not add this stop.' }
    else if (timing && capacity.get(timing.route.van.id) === 0 && total(planned) < total(targets[site.id])) {
      detail = { code: 'capacity', reason: 'The assigned van filled its capacity before meeting this site’s share.' }
    } else if (total(planned) >= total(targets[site.id]) && total(targets[site.id]) < total(need)) {
      detail = { code: 'share', reason: `The ${options.policy} rule assigned ${total(targets[site.id])} of ${total(need)} requested meals from limited stock.` }
    } else if (!timing) {
      detail = { code: 'capacity', reason: 'No stop was selected for this site within the routing search and van limits.' }
    } else {
      detail = { code: 'stock-timing', reason: 'The assigned route could not reserve more meals ready to load and usable on arrival.' }
    }
    return [{ siteId: site.id, lowIncome, other, ...detail, details: {
      requested: total(need), planned: total(planned), target: total(targets[site.id]), availableMeals: supply,
      opensAt: site.open[0], closesAt: site.open[1], dailyBudget: options.dailyBudget,
    } }]
  })

  function scheduleForReason(van: Van, site: Site) {
    const anchor = anchors[van.id]?.point ?? world.depot.point
    const start = availableAt(van, effects, Math.max(world.now, anchors[van.id]?.until ?? world.now))
    const home = travelTime(distance(anchor, world.depot.point), world)
    const leg = travelTime(distance(world.depot.point, site.point), world)
    return stock.some(batch => {
      const depart = Math.max(start + home, batch.readyAt) + p.loading
      const arrive = Math.max(site.open[0], depart + leg + closureDelay(effects, site.id, depart))
      return arrive <= Math.min(site.open[1], batch.useBy) && arrive + service + leg <= van.shift[1]
    })
  }

  return {
    trips, targets, unmet, operations, trades, bids,
    stock: stock.flatMap(lot => remaining[lot.key] ? [{ ...lot, meals: remaining[lot.key] }] : []),
  }
}
