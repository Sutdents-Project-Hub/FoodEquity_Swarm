import { dayEnd, firstLoad, paceOf } from './hours'
import { measure } from './metrics'
import { groups, outstanding, received, total } from './model'
import type { Leg, Options, Plan, Point, Portion, Snapshot, Trip, Unmet } from './model'
import { parameters as p } from './parameters'
import { allocate, bySite } from './policy'
import { simulatedRoutes } from './routing'
import { availableAt, closureDelay, distance, inventory, loadsLeft, random, travelTime } from './world'

/** A site split over two trips gets at least this many meals each time, where the vans and the food allow it. */
const smallDrop = 10
/**
 * What the search weighs against the cost of driving, in dollars. More meals always come first. At a tenth below its
 * share, one more meal for a site is worth 60 cents, about what bringing an average meal costs. Further below it is
 * worth more, and a site that gets nothing at all counts extra.
 */
const passedBy = 100
const shortMeal = 3
/** Once drivers know their stops, a small saving is not worth changing them. */
const newDriver = 2

/** One load of one van: where it stops, and how long it waits at the depot for food. A van has as many as it has loads left. */
type Timed = { loadAt: number; ready: number[]; arrive: number[]; back: number }
type Run = { cost: number; changed: number; loads: (Timed | undefined)[] }
type Draft = { stops: number[][]; waits: number[]; runs: Run[]; got: number[]; cost: number; delivered: number; score: number }
type Change = [load: number, stops: number[], wait?: number]
type Drop = { load: number; site: number; arrive: number; count: number; from: number[] }
/** Who gets what: meals of each batch at each drop, and what is left of the batches and of the room on each load. */
type Count = { got: number[]; delivered: number; drops: { load: number; site: number; loadAt: number; arrive: number; from: number[] }[]; left: number[]; free: number[] }

/**
 * Routes for a food bank's own day. The simulated days never come here, so the recorded experiment stays as it was.
 *
 * Both loads of every van are planned together. A first draft comes from the routing method: vans that bid, or one
 * planner that places the largest sites first. Then stops, loads and waiting times change one at a time while that gets
 * more meals out, or as many meals closer to the sharing rule and for less. Last, the rule itself hands out the food
 * on the finished routes. Nothing depends on the order of the sites or the food in the form.
 */
export function planOwnRoutes(snapshot: Snapshot, options: Options, ceiling = Infinity, economy = false): Plan {
  const { world, effects, receipts, anchors, departed, baseline } = snapshot
  const { service } = paceOf(world)
  const depot = world.sites.length
  const sites = [...world.sites].sort(bySite)
  const numberOf = new Map(sites.map((site, index) => [site.id, index]))
  const lots = inventory(snapshot)
  const readyTimes = [...new Set(lots.map(lot => lot.readyAt))].sort((a, b) => a - b)
  const supply = lots.reduce((sum, lot) => sum + lot.meals, 0)
  const needs = Object.fromEntries(sites.map(site => [site.id, outstanding(site, receipts)]))
  const wanted = sites.map(site => total(needs[site.id]))
  const had = received(receipts)
  const targets = allocate(world.sites, needs, supply, options, {}, undefined, had)
  const budget = ceiling - snapshot.accruedCost - (world.backup ? p.backupFixedCost : 0)

  const points: Point[] = [...sites.map(site => site.point), world.depot.point]
  const km = points.map(from => points.map(to => distance(from, to)))
  const minutes = km.map(row => row.map(length => travelTime(length, world)))
  const detoured = sites.map(site => effects.some(({ change }) => change.type === 'closure' && change.siteId === site.id))
  const loadVan: number[] = []
  const fleet = world.vans.map((van, index) => {
    const anchor = anchors[van.id]?.point ?? world.depot.point
    const start = availableAt(van, effects, Math.max(world.now, anchors[van.id]?.until ?? world.now))
    const homeKm = distance(anchor, world.depot.point)
    const first = loadVan.length
    const loads = loadsLeft(van, departed)
    for (let load = 0; load < loads; load++) loadVan.push(index)
    return { ...van, anchor, start, homeKm, home: start + travelTime(homeKm, world), first, loads }
  })
  const all = loadVan.map((_, load) => load)
  const room = loadVan.map(van => fleet[van].capacity)
  let operations = 0
  let bids = 0

  /** Drives a van's loads one after the other. Nothing comes back when a site has closed or the shift runs over. */
  function drive(index: number, stops: number[][], waits: number[]): Run | undefined {
    const van = fleet[index]
    const loads: Run['loads'] = []
    let clock = van.home
    let length = 0
    let changed = 0
    for (let load = van.first; load < van.first + van.loads; load++) {
      const list = stops[load]
      if (!list.length) { loads.push(undefined); continue }
      if (!length) length = van.homeKm
      let loadAt = Math.max(clock, firstLoad(world), waits[load])
      if (!lots.some(lot => lot.readyAt <= loadAt && lot.useBy >= loadAt + p.loading)) {
        loadAt = readyTimes.find(ready => ready > loadAt && lots.some(lot => lot.readyAt === ready && lot.useBy >= ready + p.loading)) ?? Infinity
      }
      clock = loadAt + p.loading
      if (clock > van.shift[1]) return undefined
      const timed: Timed = { loadAt, ready: [], arrive: [], back: 0 }
      let last = depot
      for (const site of list) {
        const ready = clock + minutes[last][site] + (detoured[site] ? closureDelay(effects, sites[site].id, clock) : 0)
        const arrive = Math.max(ready, sites[site].open[0])
        if (arrive > sites[site].open[1]) return undefined
        timed.ready.push(ready)
        timed.arrive.push(arrive)
        length += km[last][site]
        clock = arrive + service
        last = site
        const before = baseline[sites[site].id]
        if (before && before.vanId !== van.id) changed++
      }
      clock += minutes[last][depot]
      if (clock > van.shift[1]) return undefined
      length += km[last][depot]
      timed.back = clock
      loads.push(timed)
    }
    return { cost: length ? length * van.costPerKm + (clock - van.start) / 60 * van.costPerHour : 0, changed, loads }
  }

  const alone = (index: number, site: number, wait: number) => {
    const { first, loads } = fleet[index]
    if (!loads) return undefined
    return drive(index, all.map(load => load === first ? [site] : []), all.map(() => wait))?.loads[0]
  }
  const usable = lots.map(() => false)
  /** Sites that some van can still reach with food that is good on arrival. */
  const open = sites.map((_, site) => fleet.map((_, van) => readyTimes.map(wait => {
    const run = alone(van, site, wait)
    return !!run && lots.map((lot, index) => lot.readyAt <= run.loadAt && lot.useBy >= run.arrive[0] && (usable[index] = true)).some(Boolean)
  }).some(Boolean)).some(Boolean))
  const limits = Object.fromEntries(sites.map((site, index) => [site.id, open[index] ? wanted[index] : 0]))
  /** No plan can hand out more than this. */
  const most = Math.min(lots.reduce((sum, lot, index) => sum + (usable[index] ? lot.meals : 0), 0),
    room.reduce((sum, meals) => sum + meals, 0), Object.values(limits).reduce((sum, meals) => sum + meals, 0))
  let shares: number[] = []
  const share = (meals: number) => {
    const given = allocate(sites, needs, meals, options, limits, undefined, had)
    shares = sites.map(site => total(given[site.id]))
  }
  share(most)

  const lotMeals = lots.map(lot => lot.meals)
  const soonest = [...lots.keys()]
  const latest = [...soonest].sort((a, b) => lots[b].readyAt - lots[a].readyAt || a - b)
  /** Set for the last part of the search, which also looks for sites that need two visits with different food. */
  let split = false
  /** With few sites that search can be thorough and still quick. */
  const few = sites.filter((_, site) => open[site] && wanted[site]).length <= 5
  /** A quick count of who gets what. Food that expires first goes first, unless an early load then goes out half empty. */
  function count(stops: number[][], runs: Run[]): Count {
    const first = countIn(soonest, stops, runs)
    if (lots.length < 2) return first
    const most = Math.min(supply, all.reduce((sum, load) => sum + Math.min(room[load], stops[load].reduce((meals, site) => meals + wanted[site], 0)), 0))
    if (first.delivered >= most) return first
    const second = readyTimes.length < 2 ? first : countIn(latest, stops, runs)
    const best = second.delivered > first.delivered ? second : first
    if (split && best.delivered < most) while (exchange(best));
    return best
  }
  /** Every site gets its share, then what is left on board goes to anyone who still needs it. */
  function countIn(order: number[], stops: number[][], runs: Run[]): Count {
    const got = sites.map(() => 0)
    const visits = sites.map(() => 0)
    const left = [...lotMeals]
    const free = [...room]
    const drops: Count['drops'] = []
    const queue = all.filter(load => stops[load].length).map(load => {
      const timed = runs[loadVan[load]].loads[load - fleet[loadVan[load]].first]!
      const list = stops[load].map((site, at) => {
        visits[site]++
        return { load, site, loadAt: timed.loadAt, arrive: timed.arrive[at], from: lots.map(() => 0) }
      })
      drops.push(...list)
      return list
    }).sort(([a], [b]) => a.loadAt - b.loadAt || a.load - b.load)
    let delivered = 0
    // Sites with one visit go first, because the others can wait for their second.
    for (let pass = 0; pass < 3; pass++) for (const list of queue) for (const drop of list) {
      const { load, site } = drop
      if (!free[load]) break
      if (pass < 2 && (visits[site] > 1) !== (pass === 1)) continue
      let meals = Math.min(free[load], (pass < 2 ? shares[site] : wanted[site]) - got[site])
      for (const lot of order) {
        if (meals <= 0) break
        if (!left[lot] || !carries(drop, lot)) continue
        const part = Math.min(meals, left[lot])
        left[lot] -= part
        free[load] -= part
        drop.from[lot] += part
        got[site] += part
        delivered += part
        meals -= part
      }
    }
    return { got, delivered, drops, left, free }
  }
  const carries = ({ loadAt, arrive }: Count['drops'][number], lot: number) => lots[lot].useBy >= arrive && lots[lot].readyAt <= loadAt

  /**
   * Meals that one drop gives up can feed two others: one takes over the batch, the other the room on the van or the need
   * at the site. Adding meals one at a time never finds this, because every drop already has all it can get.
   */
  function exchange(count: Count): boolean {
    const { got, drops, left, free } = count
    const [forLoad, forSite] = [lots.length + 1, (lots.length + 1) * (all.length + 1)]
    /** Drops that could take more from a batch, by what they wait for. */
    const waiting = new Map<number, { drop: Count['drops'][number]; lot: number; meals: number }>()
    for (const drop of drops) for (const lot of lots.keys()) if (carries(drop, lot)) {
      const { load, site } = drop
      const amounts = [left[lot], free[load], wanted[site] - got[site]]
      const key = (amounts[0] ? 0 : lot + 1) + (amounts[1] ? 0 : (load + 1) * forLoad) + (amounts[2] ? 0 : (site + 1) * forSite)
      const meals = Math.min(...amounts.map(amount => amount || Infinity))
      if (meals > (waiting.get(key)?.meals ?? 0)) waiting.set(key, { drop, lot, meals })
    }
    const give = (drop: Count['drops'][number], lot: number, meals: number) => {
      drop.from[lot] += meals
      left[lot] -= meals
      free[drop.load] -= meals
      got[drop.site] += meals
      count.delivered += meals
    }
    const more = waiting.get(0)
    if (more) { give(more.drop, more.lot, more.meals); return true }
    for (const drop of drops) for (const lot of lots.keys()) if (drop.from[lot]) {
      const { load, site } = drop
      const [batch, space, need] = [lot + 1, (load + 1) * forLoad, (site + 1) * forSite]
      for (const [a, b] of [[batch, space], [batch, need], [space, need], [batch, space + need], [space, batch + need], [need, batch + space]]) {
        const [one, other] = [waiting.get(a), waiting.get(b)]
        if (!one || !other) continue
        /** Both take from what is left, and one of them may use what the first drop frees. */
        const share = (amount: number, freed: boolean, ...uses: boolean[]) => {
          const taken = uses.filter(Boolean).length - Number(freed)
          return taken > 0 ? Math.floor(amount / taken) : Infinity
        }
        const meals = Math.min(drop.from[lot], ...[one, other].flatMap(({ drop: to, lot: from }) => [
          share(left[from], from === lot, one.lot === from, other.lot === from),
          share(free[to.load], to.load === load, one.drop.load === to.load, other.drop.load === to.load),
          share(wanted[to.site] - got[to.site], to.site === site, one.drop.site === to.site, other.drop.site === to.site),
        ]))
        if (!meals) continue
        give(drop, lot, -meals)
        give(one.drop, one.lot, meals)
        give(other.drop, other.lot, meals)
        return true
      }
    }
    return false
  }

  const shortfall = (got: number[]) => got.reduce((sum, meals, site) => {
    const short = shares[site] - meals
    return short > 0 ? sum + shortMeal * short * short / shares[site] + (meals ? 0 : passedBy) : sum
  }, 0)
  const price = (runs: Run[]) => runs.reduce((sum, run) => sum + run.cost, 0)
  const complete = (stops: number[][], waits: number[], runs: Run[]): Draft => {
    const { got, delivered } = count(stops, runs)
    const cost = price(runs)
    return { stops, waits, runs, got, cost, delivered, score: cost + newDriver * runs.reduce((sum, run) => sum + run.changed, 0) + shortfall(got) }
  }
  const better = (a: Draft, b: Draft) => a.delivered > b.delivered || a.delivered === b.delivered && a.score < b.score - .01

  const none = (): Draft => complete(all.map(() => []), all.map(() => 0), fleet.map(van => ({ cost: 0, changed: 0, loads: Array(van.loads).fill(undefined) })))
  let current = none()

  /** The current plan with some loads changed, or nothing when that is impossible or clearly no better. */
  function change(...changes: Change[]): Draft | undefined {
    operations++
    const stops = [...current.stops]
    const waits = [...current.waits]
    for (const [load, list, wait] of changes) {
      stops[load] = list
      waits[load] = list.length ? wait ?? waits[load] : 0
    }
    const runs = [...current.runs]
    for (const van of new Set(changes.map(([load]) => loadVan[load]))) {
      const run = drive(van, stops, waits)
      if (!run) return undefined
      runs[van] = run
    }
    const cost = price(runs)
    if (cost > budget + 1e-8 && cost > current.cost) return undefined
    // Without more room on board, only a cheaper route can help.
    const floor = cost + newDriver * runs.reduce((sum, run) => sum + run.changed, 0)
    if (floor >= current.score - .01 && (current.delivered === most || all.reduce((sum, load) =>
      sum + Math.min(room[load], stops[load].reduce((meals, site) => meals + wanted[site], 0)), 0) <= current.delivered)) return undefined
    const draft = complete(stops, waits, runs)
    return better(draft, current) ? draft : undefined
  }
  const attempt = (...changes: Change[]) => {
    const draft = change(...changes)
    if (draft) current = draft
    return !!draft
  }

  /** The first draft. Each site goes where it adds the most meals for the least driving. */
  function build(amounts: number[], cheapest = economy) {
    current = none()
    const short = [...amounts]
    const free = [...room]
    type Offer = { load: number; site: number; stops: number[]; wait: number; meals: number; run: Run; value: number }
    const affords = (van: number, run: Run) => current.cost + run.cost - current.runs[van].cost <= budget + 1e-8
    const offer = (van: number, site: number): Offer | undefined => {
      let best: Offer | undefined
      const { first, loads } = fleet[van]
      for (let load = first; load < first + loads; load++) {
        const list = current.stops[load]
        const meals = Math.min(free[load], short[site])
        if (meals <= 0 || list.includes(site)) continue
        for (const wait of list.length ? [current.waits[load]] : [0, ...readyTimes]) for (let at = 0; at <= list.length; at++) {
          operations++
          const stops = list.toSpliced(at, 0, site)
          const run = drive(van, current.stops.with(load, stops), current.waits.with(load, wait))
          if (!run) continue
          const timed = run.loads[load - first]!
          if (!lots.some(lot => lot.readyAt <= timed.loadAt && lot.useBy >= timed.arrive[at])) continue
          if (!affords(van, run)) continue
          const added = run.cost - current.runs[van].cost
          const value = cheapest ? meals / Math.max(1, added) : meals - added * 1.9
          if (!best || value > best.value) best = { load, site, stops, wait, meals, run, value }
        }
        // An empty second load only adds something once the first one is in use.
        if (!list.length) break
      }
      if (best) bids++
      return best
    }
    const accept = ({ load, site, stops, wait, meals, run }: Offer) => {
      current = { ...current, stops: current.stops.with(load, stops), waits: current.waits.with(load, wait), runs: current.runs.with(loadVan[load], run) }
      current.cost = price(current.runs)
      free[load] -= meals
      short[site] -= meals
    }
    const top = (offers: (Offer | undefined)[]) => offers.reduce((best, next) => next && (!best || next.value > best.value) ? next : best, undefined)
    if (options.routing === 'swarm') {
      // Every van bids on every site that still waits. A bid holds until its van or its site changes, or until the
      // spending limit, which all vans share, has no room for it any more.
      const book = fleet.map((_, van) => sites.map((_, site) => short[site] ? offer(van, site) : undefined))
      for (let winner = top(book.flat()); winner; winner = top(book.flat())) {
        accept(winner)
        const van = loadVan[winner.load]
        for (const site of sites.keys()) if (short[site]) book[van][site] = offer(van, site)
        for (const other of fleet.keys()) {
          book[other][winner.site] = short[winner.site] ? offer(other, winner.site) : undefined
          for (const [site, bid] of book[other].entries()) if (bid && !affords(other, bid.run)) book[other][site] = offer(other, site)
        }
      }
    } else {
      const queue = [...sites.keys()].filter(site => short[site]).sort((a, b) => amounts[b] - amounts[a] || sites[a].open[1] - sites[b].open[1] || a - b)
      for (const site of queue) for (let best = top(fleet.map((_, van) => offer(van, site))); best; best = top(fleet.map((_, van) => offer(van, site)))) accept(best)
      bids = 0
    }
    current = complete(current.stops, current.waits, current.runs)
  }

  /** The basic routes of the simulated days. They can only be a start, because they do not weigh the two loads against each other. */
  function basic(): Draft {
    const { trips } = simulatedRoutes({ ...snapshot, world: { ...world, sites } }, options, ceiling, economy)
    const stops = all.map((): number[] => [])
    const waits = all.map(() => 0)
    for (const { id, first } of fleet) for (const [turn, trip] of trips.filter(trip => trip.vanId === id).entries()) {
      stops[first + turn] = trip.stops.map(stop => numberOf.get(stop.siteId)!)
      waits[first + turn] = trip.loadAt
    }
    const runs = fleet.map((_, van) => drive(van, stops, waits))
    return runs.every(run => !!run) ? complete(stops, waits, runs) : none()
  }

  /** Puts a site where it helps most, on top of any visit it already has. */
  function add(site: number) {
    let best: Draft | undefined
    for (const load of all) {
      const list = current.stops[load]
      if (list.includes(site) || (load > fleet[loadVan[load]].first && !current.stops[load - 1].length)) continue
      for (const wait of list.length || current.waits[load] ? [current.waits[load]] : [0, ...readyTimes]) for (let at = 0; at <= list.length; at++) {
        const draft = change([load, list.toSpliced(at, 0, site), wait])
        if (draft && (!best || better(draft, best))) best = draft
      }
    }
    if (best) current = best
    return !!best
  }

  /** Tries every single change until none of them helps, or the limit is reached. */
  function improve(limit: number) {
    const stopsOf = (load: number) => current.stops[load]
    for (let changed = true; changed && operations < limit;) {
      changed = false
      const once = (done: boolean) => { if (done) changed = true; return done }
      for (const site of sites.keys()) if (current.got[site] < (current.delivered < most ? wanted : shares)[site]) once(add(site))
      for (const load of all) for (let at = 0; at < stopsOf(load).length; at++) if (once(attempt([load, stopsOf(load).toSpliced(at, 1)]))) at--
      for (const load of all) for (const wait of stopsOf(load).length ? [0, ...readyTimes] : []) once(attempt([load, stopsOf(load), wait]))
      for (const load of all) for (let at = 0; at < stopsOf(load).length; at++) for (const site of sites.keys()) {
        if (current.got[site] < wanted[site] && !stopsOf(load).includes(site) && operations < limit) once(attempt([load, stopsOf(load).with(at, site)]))
      }
      // A van that waits for a little more food may not need its second load.
      for (const { first, loads } of fleet) for (const wait of loads > 1 && stopsOf(first).length && stopsOf(first + 1).length ? readyTimes : []) {
        const both = [...new Set([...stopsOf(first), ...stopsOf(first + 1)])]
        if (stopsOf(first + 1).length) once(attempt([first, both, wait], [first + 1, []]))
      }
      // A site can take part of its meals early and the rest from food that is ready later. That load also takes the stops
      // after it, and maybe one more site.
      for (const { first, loads } of fleet) for (const wait of split && loads > 1 && current.delivered < most ? readyTimes.slice(1) : []) {
        for (let cut = 1; cut <= stopsOf(first).length; cut++) for (const again of stopsOf(first).slice(0, cut)) {
          const [early, late] = [stopsOf(first).slice(0, cut), [...new Set([again, ...stopsOf(first).slice(cut), ...stopsOf(first + 1)])]]
          const short = [...sites.keys()].filter(site => open[site] && current.got[site] < wanted[site] && !late.includes(site))
          for (const list of [late, ...short.flatMap(site => [[...late, site], [site, ...late]])]) {
            if (operations < limit && once(attempt([first, early, 0], [first + 1, list, wait]))) break
          }
        }
      }
      for (const from of all) for (const to of all) for (let a = 0; a < stopsOf(from).length && operations < limit; a++) {
        const site = stopsOf(from)[a]
        const rest = stopsOf(from).toSpliced(a, 1)
        if (from !== to && stopsOf(to).includes(site)) continue
        const target = from === to ? rest : stopsOf(to)
        for (let b = 0; b <= target.length; b++) {
          const moved = target.toSpliced(b, 0, site)
          if (once(from === to ? attempt([from, moved]) : attempt([from, rest], [to, moved]))) break
        }
      }
      for (const left of all) for (const right of all) if (left < right) {
        for (let a = 0; a < stopsOf(left).length && operations < limit; a++) for (let b = 0; b < stopsOf(right).length && a < stopsOf(left).length; b++) {
          const [one, other] = [stopsOf(left)[a], stopsOf(right)[b]]
          if (stopsOf(left).includes(other) || stopsOf(right).includes(one)) continue
          once(attempt([left, stopsOf(left).with(a, other)], [right, stopsOf(right).with(b, one)]))
        }
        // Exchange the ends of two routes, which also splits a load in two or joins two into one.
        for (let a = 0; a <= stopsOf(left).length && operations < limit; a++) for (let b = 0; b <= stopsOf(right).length && a <= stopsOf(left).length; b++) {
          const [one, other] = [stopsOf(left), stopsOf(right)]
          const next = [[...one.slice(0, a), ...other.slice(b)], [...other.slice(0, b), ...one.slice(a)]]
          if (next.some(list => new Set(list).size < list.length)) continue
          once(attempt([left, next[0]], [right, next[1]]))
        }
      }
      for (const load of all) for (let a = 0; a < stopsOf(load).length - 2; a++) for (let b = a + 3; b <= stopsOf(load).length && operations < limit; b++) {
        const list = stopsOf(load)
        once(attempt([load, [...list.slice(0, a), ...list.slice(a, b).reverse(), ...list.slice(b)]]))
      }
    }
  }

  /** Gives a van two short trips, which no single change leads to. With few sites, that is every pair of trips with one or two stops. */
  function refill() {
    const wanting = [...sites.keys()].filter(site => open[site] && wanted[site])
    const every = split && few
    const trips = [...wanting.map(site => [site]), ...every ? wanting.flatMap(one => wanting.filter(other => other !== one).map(other => [one, other])) : []]
    for (const { first, loads } of fleet) if (loads > 1) for (const one of trips) for (const other of trips) for (const wait of every ? [0, ...readyTimes.slice(1)] : [0]) {
      if (current.delivered < most) attempt([first, one, 0], [first + 1, other, wait])
    }
  }

  /** Takes a few neighbouring stops out and puts them back in another order, to get past a plan that no single change improves. */
  function shake(limit: number) {
    const next = random(sites.length)
    const pick = (size: number) => Math.floor(next() * size)
    const reachable = [...sites.keys()].filter(site => open[site] && wanted[site])
    for (let idle = 0; reachable.length && idle < 120 && operations < limit; idle++) {
      const before = current
      const centre = reachable[pick(reachable.length)]
      // Every third time a whole van starts its day again, with any sites first. That is how a second load comes about.
      const van = idle % 3 === 2 ? loadVan[pick(all.length)] : undefined
      const near = van === undefined ? [...reachable].sort((a, b) => km[centre][a] - km[centre][b] || a - b).slice(0, 1 + pick(Math.min(8, reachable.length)))
        : [...new Set([...Array.from({ length: 6 }, () => reachable[pick(reachable.length)]), ...all.flatMap(load => loadVan[load] === van ? current.stops[load] : [])])]
      const stops = current.stops.map((list, load) => van === undefined ? list.filter(site => !near.includes(site)) : loadVan[load] === van ? [] : list)
      // Its empty loads try waiting for a later batch. A wait on an empty load is only a plan for the first stop.
      const waits = current.waits.map((wait, load) => stops[load].length ? wait : loadVan[load] === van ? [0, ...readyTimes][pick(readyTimes.length + 1)] : 0)
      const runs = fleet.map((_, van) => drive(van, stops, waits))
      if (runs.some(run => !run)) continue
      current = complete(stops, waits, runs as Run[])
      for (const site of near.map(site => ({ site, turn: next() })).sort((a, b) => a.turn - b.turn)) add(site.site)
      current = { ...current, waits: current.waits.map((wait, load) => current.stops[load].length ? wait : 0) }
      improve(limit)
      if (better(current, before)) idle = -1
      else current = before
    }
  }

  /**
   * The morning routes. A van keeps its own sites in their usual order, but may leave one out or come home in between
   * to reload. It also helps out at a site that nobody reaches, when that is close to one of its stops.
   */
  function follow(limit: number) {
    const own = (load: number, site: number) => sites[site].morningVan === fleet[loadVan[load]].id
    const follows = (load: number, list: number[]) => {
      const mine = list.filter(site => own(load, site)).map(site => sites[site].morningOrder)
      return mine.every((order, index) => !index || order > mine[index - 1]) &&
        list.every(site => own(load, site) || list.some(near => near !== site && km[near][site] <= p.rescueKm))
    }
    const inOrder = (a: number, b: number) => sites[a].morningOrder - sites[b].morningOrder || a - b
    const change = (load: number, list: number[], wait?: number) => follows(load, list) && attempt([load, list, wait])
    const waitFor = (load: number, wait: number) => { current = { ...current, waits: current.waits.with(load, wait) } }
    const append = (load: number, list: number[]) => {
      for (const site of list) if (!current.stops[load].includes(site)) attempt([load, [...current.stops[load], site]])
    }
    // Each van tries every place to turn back. It looks again after the others chose, because they may leave it other food.
    for (let look = 0; look < 3; look++) for (const [van, { first, loads }] of fleet.entries()) {
      const morning = [...sites.keys()].filter(site => loads && own(first, site) && open[site] && wanted[site]).sort(inOrder)
      let best = current
      const mine = (load: number) => loadVan[load] === van
      const start = complete(current.stops.map((list, load) => mine(load) ? [] : list), current.waits.map((wait, load) => mine(load) ? 0 : wait),
        current.runs.with(van, none().runs[van]))
      for (const wait of [0, ...readyTimes]) for (let end = 1; end <= morning.length; end++) {
        current = start
        waitFor(first, wait)
        append(first, morning.slice(0, end))
        if (better(current, best)) best = current
        const once = current
        if (loads > 1 && once.stops[first].length) for (const again of [0, ...readyTimes]) {
          current = once
          waitFor(first + 1, again)
          append(first + 1, morning.filter(site => once.got[site] < wanted[site]))
          if (better(current, best)) best = current
        }
      }
      current = best
    }
    const start = basic()
    if (better(start, current)) current = start
    for (let changed = true; changed && operations < limit;) {
      changed = false
      const once = (done: boolean) => { if (done) changed = true; return done }
      for (const load of all) {
        if (load > fleet[loadVan[load]].first && !current.stops[load - 1].length) continue
        for (const wait of [0, ...readyTimes]) for (const site of sites.keys()) {
          const list = current.stops[load]
          if (list.includes(site)) once(change(load, list.filter(stop => stop !== site), wait))
          else if (open[site] && current.got[site] < wanted[site]) for (let at = 0; at <= list.length; at++) {
            if (once(change(load, list.toSpliced(at, 0, site), wait)) || once(at < list.length && change(load, list.with(at, site), wait))) break
          }
        }
        // Come home between two stops, and take the later ones on the next load. That may make time for one more site.
        if (load + 1 >= fleet[loadVan[load]].first + fleet[loadVan[load]].loads || !current.stops[load].length) continue
        const more = [...sites.keys()].filter(site => own(load, site) && open[site] && !current.got[site])
        for (const wait of [0, ...readyTimes]) for (const extra of [undefined, ...more]) for (let at = 1; at <= current.stops[load].length; at++) {
          const list = [...new Set([...current.stops[load], ...extra === undefined ? [] : [extra]])].sort(inOrder)
          const next = [...new Set([...list.slice(at), ...current.stops[load + 1]])].sort(inOrder)
          if (next.length && follows(load, list.slice(0, at)) && follows(load + 1, next)) once(attempt([load, list.slice(0, at)], [load + 1, next, wait]))
        }
      }
    }
  }

  /** Which vans each site had in the draft that the plan grew from. */
  let drafted: Set<number>[] = []
  const vansAt = (stops: number[][]) => sites.map((_, site) => new Set(all.filter(load => stops[load].includes(site)).map(load => loadVan[load])))

  const effort = 16000 + 30 * sites.length * all.length
  if (options.routing === 'fixed') { follow(effort); split = true }
  else {
    build(shares)
    drafted = vansAt(current.stops)
    improve(effort)
    if (current.delivered < most) {
      // Many small shares can cost a van its second load. Other ways to start are full loads for fewer sites, short trips
      // first, and the basic routes.
      for (const start of economy ? ['cheapest', 'basic'] : ['full', 'cheapest', 'basic']) {
        const [best, origin] = [current, drafted]
        if (start === 'basic') current = basic()
        else build(sites.map((_, site) => open[site] ? wanted[site] : 0), start === 'cheapest')
        drafted = vansAt(current.stops)
        improve(effort)
        if (!better(current, best)) [current, drafted] = [best, origin]
      }
      refill()
      improve(effort)
    }
    shake(effort)
    // Once it is clear how many meals can go out, the rule shares out exactly those.
    for (let round = 1; round <= 2 && current.delivered < most; round++) {
      share(current.delivered)
      current = complete(current.stops, current.waits, current.runs)
      improve(effort * (1 + round / 2))
      shake(effort * (1 + round / 2))
    }
    if (current.delivered < most && lots.length > 1) {
      split = true
      const before = current
      current = complete(current.stops, current.waits, current.runs)
      refill()
      const rest = operations + effort * .3
      improve(rest)
      shake(rest)
      if (current.delivered > before.delivered) {
        share(current.delivered)
        current = complete(current.stops, current.waits, current.runs)
        improve(rest + effort * .1)
      }
      if (current.delivered < most && few) {
        // The share of a site can hold back food that only another drop can use, so the last try fills every drop.
        const [best, kept] = [current, shares]
        shares = sites.map((_, site) => open[site] ? wanted[site] : 0)
        current = complete(current.stops, current.waits, current.runs)
        refill()
        improve(operations + effort * .1)
        if (current.delivered <= best.delivered) [current, shares] = [best, kept]
      }
    }
    split = true
  }
  return finish()

  /** Hands out the food on the finished routes and writes the plan. */
  function finish(): Plan {
    let { stops, waits, runs } = current
    let result = handOut(stops, runs)
    while (result.drops.some(drop => !drop.count)) {
      const used = all.map(load => result.drops.filter(drop => drop.load === load && drop.count))
      stops = used.map(drops => drops.map(drop => drop.site))
      // Leaving a stop out can bring a van home earlier. It still waits for the food it is due to take.
      waits = waits.map((wait, load) => Math.max(wait, ...used[load].flatMap(drop => drop.from.map((meals, lot) => meals ? lots[lot].readyAt : 0))))
      runs = fleet.map((_, van) => drive(van, stops, waits)!)
      result = handOut(stops, runs)
    }
    const { drops, given } = result
    const due = Object.fromEntries(sites.map(site => [site.id, { ...given[site.id] }]))
    const trips = all.flatMap(load => {
      const van = fleet[loadVan[load]]
      const timed = runs[loadVan[load]].loads[load - van.first]
      if (!timed) return []
      const wave = stops.slice(van.first, load).filter(list => list.length).length + 1
      const before = runs[loadVan[load]].loads.slice(0, load - van.first).findLast(Boolean)
      const start = before?.back ?? van.start
      const legs: Leg[] = !before && van.homeKm > 0 ? [{ from: van.anchor, to: world.depot.point, depart: start, arrive: van.home }] : []
      const route = [depot, ...stops[load], depot]
      const depart = timed.loadAt + p.loading
      let length = before ? 0 : van.homeKm
      for (let at = 1; at < route.length; at++) {
        length += km[route[at - 1]][route[at]]
        legs.push({ from: points[route[at - 1]], to: points[route[at]], depart: at === 1 ? depart : timed.arrive[at - 2] + service,
          arrive: at === route.length - 1 ? timed.back : timed.ready[at - 1] })
      }
      const trip: Trip = { vanId: van.id, anchor: before ? world.depot.point : van.anchor, start, loadAt: timed.loadAt, depart, returnAt: timed.back, legs, km: length,
        cost: length * van.costPerKm + (timed.back - start) / 60 * van.costPerHour,
        stops: stops[load].map((site, at) => {
          const { id } = sites[site]
          return { id: `drop-${wave}-${van.id}-${id}`, siteId: id, ready: timed.ready[at], arrive: timed.arrive[at],
            portions: portionsOf(drops.find(drop => drop.load === load && drop.site === site)!, due[id]) }
        }) }
      return [{ trip, wave }]
    }).sort((a, b) => a.wave - b.wave).map(({ trip }) => trip)
    const unused = result.left.reduce((sum, meals, lot) => sum + (usable[lot] ? meals : 0), 0)
    const unmet = world.sites.flatMap<Unmet>(site => {
      const index = numberOf.get(site.id)!
      const missing = groups.map(group => needs[site.id][group] - given[site.id][group])
      if (!missing.some(Boolean)) return []
      const planned = total(given[site.id])
      return [{ siteId: site.id, lowIncome: missing[0], other: missing[1], ...reason(index, planned, unused, drops), details: {
        requested: wanted[index], planned, target: total(targets[site.id]), availableMeals: supply,
        opensAt: site.open[0], closesAt: site.open[1], dailyBudget: options.dailyBudget,
      } }]
    })
    // A trade is a site that ends up on another van than the one that won it. What the search tried and dropped is not one.
    const trades = options.routing === 'swarm' ? vansAt(stops).filter((vans, site) => drafted[site].size && [...vans].some(van => !drafted[site].has(van))).length : 0
    return { options, trips, unmet, targets, metrics: measure(snapshot, trips, dayEnd(world)), operations, bids, trades }
  }

  /** The low-income part of a site's meals comes off the first drop, as the rule counted it. */
  function portionsOf(drop: Drop, due: Record<typeof groups[number], number>) {
    const portions: Portion[] = []
    const from = [...drop.from]
    for (const group of groups) for (const [lot, { id }] of lots.entries()) {
      const meals = Math.min(from[lot], due[group])
      if (!meals) continue
      from[lot] -= meals
      due[group] -= meals
      const same = portions.find(portion => portion.batchId === id && portion.group === group)
      if (same) same.meals += meals
      else portions.push({ batchId: id, group, meals })
    }
    return portions
  }

  /** The rule names a site for each meal, and a van must be able to bring it. Meals already placed move over to make room. */
  function handOut(stops: number[][], runs: Run[]) {
    const fair = placeMeals(stops, runs, {})
    const counted = count(stops, runs)
    const { got, delivered } = counted
    if (fair.meals >= delivered) return fair
    // Meals can be lost when the rule fills a van that carries the only food another trip can use. More meals come first.
    const fuller = placeMeals(stops, runs, Object.fromEntries(sites.map((site, index) => [site.id, got[index]])))
    if (fuller.meals >= delivered) return fuller
    const counts = placeMeals(stops, runs, Object.fromEntries(sites.map((site, index) => [site.id, got[index]])), counted)
    return [counts, fuller, fair].reduce((best, next) => next.meals > best.meals ? next : best)
  }
  /** With `counted`, every drop gets the meals of that count, and the rule only says who at the site they are for. */
  function placeMeals(stops: number[][], runs: Run[], caps: Record<string, number>, counted?: Count) {
    const timed = all.map(load => runs[loadVan[load]].loads[load - fleet[loadVan[load]].first])
    const drops: Drop[] = all.flatMap(load => stops[load].map((site, at) => ({ load, site, arrive: timed[load]!.arrive[at], count: 0, from: lots.map(() => 0) })))
    const visits = sites.map((_, site) => drops.filter(drop => drop.site === site))
    const free = [...room]
    const left = [...lotMeals]
    const fits = (drop: Drop, lot: number) => lots[lot].readyAt <= timed[drop.load]!.loadAt && lots[lot].useBy >= drop.arrive
    // Food that few stops can use goes out first.
    const choices = lots.map((_, lot) => drops.filter(drop => fits(drop, lot)).length)
    const order = [...lots.keys()].sort((a, b) => choices[a] - choices[b] || a - b)

    /** Adds a meal to a drop, or takes one off. Room on the van is counted apart, because a swap of batches needs none. */
    const move = (drop: Drop, lot: number, meals: 1 | -1) => { left[lot] -= meals; drop.from[lot] += meals; drop.count += meals }
    const leave = (drop: Drop, lot = -1) => { move(drop, lot < 0 ? drop.from.findLastIndex(Boolean) : lot, -1); free[drop.load]++ }
    type Seen = Set<number | Drop>
    const elsewhere = (drop: Drop, seen: Seen) => visits[drop.site].some(visit => visit !== drop && find(visit, seen))

    /**
     * A batch for one more meal at a drop. When every batch it can use is taken, someone else's meal from it
     * comes from another batch, or on the other visit to the same site.
     */
    function supplied(drop: Drop, seen: Seen): boolean {
      const ready = order.find(lot => left[lot] && fits(drop, lot))
      if (ready !== undefined) { move(drop, ready, 1); return true }
      for (const lot of order) {
        if (seen.has(lot) || !fits(drop, lot)) continue
        seen.add(lot)
        for (const other of drops) {
          if (other === drop || !other.from[lot]) continue
          if (supplied(other, seen)) move(other, other.from[lot] ? lot : other.from.findLastIndex(Boolean), -1)
          else if (elsewhere(other, seen)) leave(other.count ? other : visits[other.site].find(visit => visit.count)!, other.from[lot] ? lot : -1)
          else continue
          if (left[lot]) { move(drop, lot, 1); return true }
        }
      }
      return false
    }
    /** One more meal at a drop. A full van makes room by leaving someone's meal for that site's other visit. */
    function find(drop: Drop, seen: Seen = new Set()): boolean {
      if (!free[drop.load] && !seen.has(drop)) {
        seen.add(drop)
        const other = drops.find(other => other.load === drop.load && other !== drop && other.count && elsewhere(other, seen))
        if (other?.count) leave(other, other.from.findLastIndex((meals, lot) => meals > 0 && fits(drop, lot)))
        else if (other) leave(visits[other.site].find(visit => visit.count)!)
      }
      if (!free[drop.load] || !supplied(drop, seen)) return false
      free[drop.load]--
      if (free[drop.load] >= 0) return true
      leave(drop)
      return false
    }
    /** Moves one meal between two visits to the same site. */
    const shift = (from: Drop, to: Drop) => {
      const same = from.from.findLastIndex((meals, lot) => meals > 0 && fits(to, lot))
      const lot = same < 0 ? order.find(lot => left[lot] && fits(to, lot)) : same
      if (lot === undefined || !from.count || !free[to.load]) return false
      leave(from, same)
      move(to, lot, 1)
      free[to.load]--
      return true
    }

    if (counted) for (const drop of drops) {
      drop.from = [...counted.drops.find(({ load, site }) => load === drop.load && site === drop.site)!.from]
      drop.count = drop.from.reduce((sum, meals) => sum + meals, 0)
      free[drop.load] -= drop.count
      for (const [lot, meals] of drop.from.entries()) left[lot] -= meals
    }
    const given = allocate(sites, needs, supply, options, caps, site => !!counted || visits[numberOf.get(site.id)!].some(drop => find(drop)), had)
    for (const list of visits) for (const small of list) {
      const large = list.find(drop => drop !== small && drop.count > small.count)
      if (!large || small.count >= smallDrop) continue
      // Best is one visit. Otherwise the smaller part grows to a size worth the stop.
      const before = small.count
      while (shift(small, large));
      if (!small.count) continue
      while (small.count < before && shift(large, small));
      while (small.count < smallDrop && large.count > smallDrop && shift(large, small));
    }
    return { drops, given, left, meals: drops.reduce((sum, drop) => sum + drop.count, 0) }
  }

  /** Why a site is still short, judged from the whole plan. */
  function reason(site: number, planned: number, unused: number, drops: Drop[]): Pick<Unmet, 'code' | 'reason'> {
    const here = drops.filter(drop => drop.site === site)
    const reaches = (loads: boolean, food: boolean) => fleet.some(van => {
      if (!loads && !van.loads) return false
      const arrive = Math.max(sites[site].open[0], Math.max(van.home, firstLoad(world)) + p.loading + minutes[depot][site])
      return arrive <= sites[site].open[1] && arrive + service + minutes[site][depot] <= van.shift[1] && (!food || lots.some(lot => lot.useBy >= arrive))
    })
    if (!supply) return { code: 'supply', reason: 'No unexpired meals are available to allocate.' }
    if (!open[site]) {
      if (reaches(true, false) && !reaches(false, false)) return { code: 'trips', reason: 'Every van that could go there has already left with its last load.' }
      return reaches(false, false) ? { code: 'expiry', reason: 'No batch is ready in time and still usable on arrival.' }
        : { code: 'window', reason: 'No van can reach this site while it is open and return within its shift.' }
    }
    if (!unused) return drops.some(drop => drop.site !== site && drop.count) ? { code: 'share', reason: `The ${options.policy} rule sent the other meals to other sites.` }
      : { code: 'supply', reason: 'Every usable meal is already on its way here.' }
    if (ceiling !== Infinity) return { code: 'budget', reason: 'This plan stayed within the daily spending limit.' }
    if (options.routing === 'fixed' && !planned) return { code: 'fixed', reason: 'The morning route and nearby rescue routes could not add this stop.' }
    return here.some(drop => room[drop.load] > drops.filter(other => other.load === drop.load).reduce((sum, other) => sum + other.count, 0))
      ? { code: 'stock-timing', reason: 'The van has room, but no more meals are ready to load and usable on arrival.' }
      : { code: 'capacity', reason: 'The vans have no room or time left for more meals here.' }
  }
}
