import type { Point, World } from '../src/engine/model'
import { parameters as p } from '../src/engine/parameters'
import { createWorld } from '../src/engine/world'

export function smallWorld(seed: number, size: number): World {
  const world = createWorld(seed)
  const vans = world.vans.slice(0, 2).map((van, index) => ({
    ...van, tripLimit: 1, capacity: index ? 165 : 150, shift: [480, 690] as [number, number],
  }))
  const sites = world.sites.filter((_, index) => index % 3 === 0).slice(0, size).map((site, index) => ({
    ...site, morningVan: vans[index % 2].id, morningOrder: Math.floor(index / 2),
    open: [532 + 5 * (index % 4), 605 + 11 * (index % 3)] as [number, number],
  }))
  return { ...world, vans, sites, stock: [{ id: 'batch-1', meals: 315, readyAt: 515, useBy: 670 }] }
}

export function exhaustive(world: World) {
  if (world.sites.length > 7 || world.vans.length !== 2 || world.stock.length !== 1) {
    throw new Error('The exhaustive reference requires up to seven sites, two vans and one batch.')
  }
  const batch = world.stock[0]
  const all = (1 << world.sites.length) - 1
  const km = (from: Point, to: Point) => {
    const x = (from[0] - to[0]) * Math.cos((from[1] + to[1]) * Math.PI / 360)
    const y = from[1] - to[1]
    return p.detour * 6371 * Math.PI / 180 * Math.sqrt(x * x + y * y)
  }
  const travel = (length: number) => Math.ceil(length * 60 / p.speedKph)
  const demand = (subset: number) => world.sites.reduce((sum, site, index) =>
    subset & (1 << index) ? sum + site.requests.lowIncome + site.requests.other : sum, 0)
  const runs = world.vans.map(van => {
    const cheapest = new Array<number>(all + 1).fill(Infinity)
    cheapest[0] = 0
    const start = Math.max(world.now, van.shift[0])
    const depart = Math.max(start, batch.readyAt) + p.loading
    function expand(subset: number, at: number, length: number, point: Point) {
      const home = km(point, world.depot.point)
      const finish = at + travel(home)
      if (subset && finish <= van.shift[1]) {
        cheapest[subset] = Math.min(cheapest[subset],
          (length + home) * van.costPerKm + (finish - start) / 60 * van.costPerHour)
      }
      for (const [index, site] of world.sites.entries()) {
        const bit = 1 << index
        if (subset & bit) continue
        if (demand(subset) >= van.capacity) continue
        const leg = km(point, site.point)
        const next = Math.max(site.open[0], at + travel(leg))
        if (next <= Math.min(site.open[1], batch.useBy)) {
          expand(subset | bit, next + p.service, length + leg, site.point)
        }
      }
    }
    expand(0, depart, 0, world.depot.point)
    return cheapest
  })
  let best = { meals: 0, cost: 0 }
  for (let left = 0; left <= all; left++) {
    for (let right = 0; right <= all; right++) {
      if ((left & right) || !Number.isFinite(runs[0][left] + runs[1][right])) continue
      const meals = Math.min(batch.meals,
        Math.min(world.vans[0].capacity, demand(left)) + Math.min(world.vans[1].capacity, demand(right)))
      const cost = runs[0][left] + runs[1][right]
      if (meals > best.meals || (meals === best.meals && cost < best.cost)) best = { meals, cost }
    }
  }
  return best
}
