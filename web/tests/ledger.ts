import type { Disruption, Plan, Point, Portion, Snapshot, Stop, Trip, World } from '../src/engine/model'

const loading = 5
const detour = 1.28
function kilometres(a: Point, b: Point) {
  const radians = Math.PI / 180
  return Math.hypot((a[0] - b[0]) * radians * Math.cos((a[1] + b[1]) * radians / 2), (a[1] - b[1]) * radians) * 6371 * detour
}
const mealsOf = (portions: { meals: number }[]) => portions.reduce((sum, { meals }) => sum + meals, 0)

type Food = Record<string, number>
/** A road ahead. `depart` is endless for a van that is out for the day. */
type Road = { depart: number; minutes: number; km: number; to?: Stop }
type Van = {
  id: string; point: Point; perKm: number; perHour: number
  /** Trips it was told to make, the one it is on, and the stops of that one still ahead. */
  queue: Trip[]; trip?: Trip; loaded: boolean; gone: boolean; stops: Stop[]
  road?: Road
  /** Outside a site since then, and nobody took the meals yet. */
  outside?: number
  aboard: Food
  /** It cannot drive before `held`, and its driver is not there before `driver`. */
  held: number; driver: number
  /** The last drop takes until then, also for a van that breaks down and is repaired meanwhile. */
  serving: number
  /** At the depot without the meals it came to load, because the van that has them is still waiting to hand some over. */
  stranded: boolean
  since?: number; km: number; minutes: number
  /** When it last came home. */
  backAt?: number
}

/**
 * Follows every van and every meal minute by minute, from the instructions people approved and what drivers and
 * coordinators reported. It uses nothing from the planner, Review or the forecast, so it can check all three.
 */
export class Ledger {
  now: number
  vans: Van[]
  depot: Food
  delivered = 0
  /** What cannot happen on a real day, such as loading food that is not there. */
  faults: string[] = []
  /** Vans that changed direction between two sites. */
  turned = 0
  closures: { siteId: string; from: number; until: number }[] = []

  constructor(private world: World) {
    this.now = world.now
    this.depot = Object.fromEntries(world.stock.map(({ id, meals }) => [id, meals]))
    this.vans = world.vans.map(van => ({ id: van.id, point: world.depot.point, perKm: van.costPerKm, perHour: van.costPerHour, queue: [],
      loaded: false, gone: false, stops: [], aboard: {}, held: van.shift[0], driver: van.shift[0], serving: 0, stranded: false, km: 0, minutes: 0 }))
  }

  copy() {
    const { now, vans, depot, delivered, faults, turned, closures } = this
    return Object.assign(new Ledger(this.world), structuredClone({ now, vans, depot, delivered, faults, turned, closures }))
  }
  van(id: string) { return this.vans.find(van => van.id === id)! }
  get cost() { return this.vans.reduce((sum, van) => sum + van.km * van.perKm + van.minutes / 60 * van.perHour, 0) }

  private site(id: string) { return this.world.sites.find(site => site.id === id)! }
  private fault(text: string) { this.faults.push(`${Math.floor(this.now / 60)}:${this.now % 60} ${text}`) }

  /** Sets out for the next stop, or for the depot when none is left. */
  private go(van: Van, depart: number) {
    const [to] = van.stops
    const km = kilometres(van.point, to ? this.site(to.siteId).point : this.world.depot.point)
    van.road = { depart: Math.max(depart, van.held), minutes: 0, km, to }
    van.road.minutes = Math.ceil(km / this.world.own!.pace!.speedKph * 60) + this.detour(van.road)
  }
  private detour({ depart, to }: Road, closures = this.closures) {
    return closures.reduce((sum, { siteId, from, until }) =>
      sum + (siteId === to?.siteId && from <= depart && depart < until ? Math.min(25, Math.ceil((until - depart) / 2)) : 0), 0)
  }
  /** Stops a van between two sites. It has driven part of the way. */
  private halt(van: Van) {
    const road = van.road!
    const done = (this.now - road.depart) / road.minutes
    const to = road.to ? this.site(road.to.siteId).point : this.world.depot.point
    van.point = [van.point[0] + done * (to[0] - van.point[0]), van.point[1] + done * (to[1] - van.point[1])]
    van.km += done * road.km
    van.road = { depart: this.now, minutes: road.minutes - (this.now - road.depart), km: road.km * (1 - done), to: road.to }
  }

  /** What happens to a van next, and when. */
  private next(van: Van, planned: boolean): { at: number; order: number; run: () => void } | undefined {
    const { road, trip } = van
    if (road) return { at: road.depart + road.minutes, order: 0, run: () => {
      van.km += road.km
      van.road = undefined
      if (road.to) {
        van.point = this.site(road.to.siteId).point
        van.outside = this.now
        return
      }
      van.point = this.world.depot.point
      for (const [batch, meals] of Object.entries(van.aboard)) this.depot[batch] += meals
      Object.assign(van, { aboard: {}, trip: undefined, loaded: false, gone: false, minutes: van.minutes + this.now - van.since!, since: undefined, backAt: this.now })
    } }
    if (van.outside !== undefined) {
      const [stop] = van.stops
      const at = Math.max(this.now, van.outside, this.site(stop.siteId).open[0])
      return planned ? { at, order: 1, run: () => {
        if (at !== stop.arrive) this.fault(`${van.id} reaches ${stop.siteId} at ${at}, not at ${stop.arrive}`)
        this.hand(van.id, stop.portions)
      } } : undefined
    }
    if (!trip) {
      const [first] = van.queue
      return first && { at: Math.max(this.now, first.start), order: 2, run: () => {
        if (this.now < van.held) this.fault(`${van.id} starts before it can drive`)
        Object.assign(van, { trip: van.queue.shift(), since: this.now, stops: [...first.stops] })
      } }
    }
    if (van.stranded) return undefined
    if (!van.loaded) return { at: Math.max(this.now, trip.loadAt), order: 3, run: () => {
      const load = trip.stops.flatMap(stop => stop.portions)
      const short = Object.keys(this.depot).filter(id => mealsOf(load.filter(({ batchId }) => batchId === id)) > this.depot[id])
      van.stranded = !planned && short.some(id => this.vans.some(other => other.outside !== undefined && other.aboard[id]))
      if (van.stranded) return
      van.loaded = true
      for (const { batchId, meals } of load) {
        this.depot[batchId] -= meals
        van.aboard[batchId] = (van.aboard[batchId] ?? 0) + meals
        if (this.depot[batchId] < 0) this.fault(`${van.id} loads ${-this.depot[batchId]} meals of ${batchId} that are not at the depot`)
        if (this.world.stock.some(batch => batch.id === batchId && batch.readyAt > this.now)) this.fault(`${batchId} is not ready`)
      }
    } }
    return { at: Math.max(this.now, trip.loadAt + loading), order: 4, run: () => { van.gone = true; this.go(van, this.now) } }
  }

  /** Lets time pass. With `planned`, every stop also goes as planned. */
  advance(to: number, planned = false) {
    for (;;) {
      const events = this.vans.flatMap(van => this.next(van, planned) ?? []).filter(({ at }) => at <= to)
      if (!events.length) break
      const [first] = events.sort((a, b) => a.at - b.at || a.order - b.order)
      this.now = Math.max(this.now, first.at)
      first.run()
    }
    this.now = to
  }

  /** A driver hands over meals at the stop where the van is, and leaves after the time a stop takes. */
  hand(vanId: string, portions: Pick<Portion, 'batchId' | 'meals'>[]) {
    const van = this.van(vanId)
    if (van.outside === undefined) return this.fault(`${vanId} is not at a site`)
    const stop = van.stops.shift()!
    const site = this.site(stop.siteId)
    if (this.now > site.open[1]) this.fault(`${site.id} has closed`)
    for (const { batchId, meals } of portions) {
      if ((van.aboard[batchId] ?? 0) < meals) this.fault(`${vanId} does not have ${meals} meals of ${batchId}`)
      if (this.world.stock.find(batch => batch.id === batchId)!.useBy < this.now) this.fault(`${batchId} has expired`)
      van.aboard[batchId] -= meals
    }
    this.delivered += mealsOf(portions)
    van.outside = undefined
    van.serving = this.now + this.world.own!.pace!.service
    this.go(van, van.serving)
  }

  /** Something changes, or a drop was confirmed late. `snapshot` only says which stops the vans on the road were told to keep. */
  report({ world, underway, homeward }: Snapshot, change?: Disruption) {
    this.world = { ...this.world, sites: world.sites, stock: world.stock }
    if (change?.type === 'donation') this.depot[world.stock.at(-1)!.id] = change.meals
    const known = this.closures
    if (change?.type === 'closure') this.closures = [...known, { siteId: change.siteId, from: this.now, until: this.now + change.minutes }]
    for (const van of this.vans) {
      const way = van.road && this.detour(van.road, known)
      const driving = van.gone && van.road && van.road.depart <= this.now
      if (change && 'vanId' in change && change.vanId === van.id) {
        if (driving) this.halt(van)
        const before = Math.max(van.held, this.now)
        const out = van.held === Infinity
        if (change.type === 'delay') van.driver = Math.max(van.driver, this.now) + change.minutes
        if (change.minutes === undefined) van.held = Infinity
        else if (!out || change.type === 'breakdown') van.held = out ? Math.max(van.driver, this.now + change.minutes) : before + change.minutes
        // Nobody pays for a van that stands still for the day.
        if (van.gone && van.held === Infinity && van.since !== undefined) { van.minutes += this.now - van.since; van.since = undefined }
        else if (van.gone && van.held < Infinity) van.since ??= this.now
        if (van.road) van.road.depart = out ? Math.max(van.held, van.serving) : Math.max(van.road.depart, van.held)
        if (van.outside !== undefined) van.outside = Math.max(van.outside, this.now) + van.held - before
      }
      // Whoever has not left waits for a new plan.
      if (!van.gone) { this.unload(van); continue }
      van.queue = []
      const kept = underway.find(({ vanId }) => vanId === van.id)?.stops ?? []
      const [target] = van.stops
      van.stops = van.stops.flatMap(stop => kept.find(({ id }) => id === stop.id) ?? [])
      const { road } = van
      if (target && target.id !== van.stops[0]?.id) {
        if (road && road.depart <= this.now) this.halt(van)
        van.outside = undefined
      } else if (!road?.km || driving || road.depart <= this.now || this.detour(road) === way) continue
      this.go(van, van.road ? van.road.depart : this.now)
      // Where it turns is known to a second, so the time from there can round to the next minute.
      const [{ depart, arrive }] = [...underway, ...homeward].find(({ vanId }) => vanId === van.id)!.legs
      if (Math.abs(arrive - depart - van.road!.minutes) === 1) van.road!.minutes = arrive - depart
      this.turned++
    }
  }

  private unload(van: Van) {
    if (van.trip) {
      for (const [batch, meals] of Object.entries(van.aboard)) this.depot[batch] += meals
      Object.assign(van, { aboard: {}, trip: undefined, loaded: false, minutes: van.minutes + this.now - van.since!, since: undefined })
    }
    van.queue = []
    van.stranded = false
  }

  /** People approved a plan. Vans on the road finish their trip first, and everyone else starts afresh. */
  follow(plan: Plan) {
    for (const van of this.vans) {
      const trips = plan.trips.filter(trip => trip.vanId === van.id)
      if (van.gone) {
        if (van.stops.length) {
          const kept = trips.shift()
          if (kept?.stops.map(stop => stop.id).join() !== van.stops.map(stop => stop.id).join()) this.fault(`${van.id} loses stops on the road`)
          van.stops = [...kept?.stops ?? []]
        }
      } else this.unload(van)
      van.queue = trips
    }
  }

  /** The rest of the day if everything goes as planned from here. */
  ahead(plan?: Plan) {
    const day = this.copy()
    if (plan) day.follow(plan)
    day.advance(1440, true)
    return day
  }
}
