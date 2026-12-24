import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { startDay } from '../src/engine/coordinator'
import { outstanding, policySchema, routingSchema, total } from '../src/engine/model'
import type { Options, Plan, Snapshot } from '../src/engine/model'
import { newPlace, newSetup, newVan, ownWorld } from '../src/engine/own-day'
import type { Setup } from '../src/engine/own-day'
import { allocate } from '../src/engine/policy'
import { reviewPlan } from '../src/engine/review'
import { planRoutes, simulatedRoutes } from '../src/engine/routing'
import { neighbourhoods, random } from '../src/engine/world'

/** Compares the routes of a food bank's own day with the basic routes, which the simulated days use, on made-up lists. */
export const resultsPath = fileURLToPath(new URL('../bench/results/own-day-check.json', import.meta.url))
export const firstDays = 3
const days = 120

/** A made-up form of 1 to 40 sites. Some sites open for only half an hour, and some days are short of food, vans or time. */
export function randomSetup(seed: number): Setup {
  const next = random(seed)
  const int = (low: number, high: number) => low + Math.floor(next() * (high - low + 1))
  const pick = <T>(list: T[]) => list[int(0, list.length - 1)]
  const setup = newSetup()
  const size = pick([int(1, 6), int(7, 20), int(7, 20), int(21, 40)])
  for (let count = 0; count < size; count++) {
    const { id, point } = neighbourhoods[int(0, neighbourhoods.length - 1)]
    const opens = 480 + 15 * int(0, 16)
    setup.sites.push({ ...newPlace(setup, id, point), meals: pick([int(1, 30), int(20, 120), int(20, 120), int(100, 400)]), opens, closes: opens + 30 * int(1, 10) })
  }
  const need = setup.sites.reduce((sum, site) => sum + site.meals!, 0)
  const capacity = pick([60, 100, 200, 300])
  setup.vans = Array.from({ length: int(1, Math.min(8, 1 + Math.ceil(size / 5))) }, () => ({ ...newVan(), capacity: capacity + 10 * int(0, 5), back: 780 + 30 * int(0, 6) }))
  const batches = int(1, 3)
  const meals = Math.max(1, Math.round(need * pick([.4, .7, 1, 1.2]) / batches))
  setup.food = Array.from({ length: batches }, (_, index) => {
    const readyAt = index ? 480 + 30 * int(0, 5) : 480
    return { meals, readyAt, useBy: readyAt + 60 * int(2, 7) }
  })
  return setup
}

/** How many meals went to another site than the sharing rule names for the same number of meals. */
function offRule({ world, receipts }: Snapshot, plan: Plan) {
  const needs = Object.fromEntries(world.sites.map(site => [site.id, outstanding(site, receipts)]))
  const ideal = allocate(world.sites, needs, plan.metrics.onTime, plan.options)
  const missing = new Map(plan.unmet.map(entry => [entry.siteId, total(entry)]))
  return world.sites.reduce((sum, { id }) => sum + Math.max(0, total(needs[id]) - (missing.get(id) ?? 0) - total(ideal[id])), 0)
}

const tally = () => ({
  plans: 0, basic: { meals: 0, cost: 0 }, own: { meals: 0, cost: 0 }, moreMeals: 0, fewerMeals: 0,
  sameMeals: { plans: 0, basicCost: 0, ownCost: 0, basicOffRule: 0, ownOffRule: 0, cheaper: 0, dearer: 0, dearerButCloserToRule: 0 },
})

export function check(count: number) {
  const all = tally()
  const byRouting = Object.fromEntries(routingSchema.options.map(routing => [routing, tally()]))
  const fewer: { seed: number; policy: string; routing: string; basicMeals: number; ownMeals: number }[] = []
  for (let seed = 1; seed <= count; seed++) {
    const { snapshot } = startDay(ownWorld(randomSetup(seed)))
    for (const policy of policySchema.options) for (const routing of routingSchema.options) {
      const options: Options = { policy, routing, welfareWeight: 2.4 }
      const [basic, own] = [simulatedRoutes, planRoutes].map(route => {
        const plan = route(snapshot, options)
        const { ok, issues } = reviewPlan(snapshot, plan)
        if (!ok && issues.some(({ code }) => code !== 'no-service')) throw new Error(`Review rejects a ${routing} plan on day ${seed}.`)
        return { meals: plan.metrics.onTime, cost: plan.metrics.cost, offRule: offRule(snapshot, plan) }
      })
      const saved = basic.cost - own.cost
      for (const group of [all, byRouting[routing]]) {
        group.plans++
        for (const key of ['meals', 'cost'] as const) { group.basic[key] += basic[key]; group.own[key] += own[key] }
        if (own.meals > basic.meals) group.moreMeals++
        else if (own.meals < basic.meals) group.fewerMeals++
        else {
          const same = group.sameMeals
          same.plans++
          same.basicCost += basic.cost
          same.ownCost += own.cost
          same.basicOffRule += basic.offRule
          same.ownOffRule += own.offRule
          if (saved > .005) same.cheaper++
          if (saved < -.005) same.dearer++
          if (saved < -.005 && own.offRule < basic.offRule) same.dearerButCloserToRule++
        }
      }
      if (own.meals < basic.meals) fewer.push({ seed, policy, routing, basicMeals: basic.meals, ownMeals: own.meals })
    }
  }
  return { days: count, ...all, byRouting, fewer }
}

/** The result as the file holds it, in cents. */
export const written = (result: object) =>
  JSON.stringify(result, (_, value: unknown) => typeof value === 'number' ? Math.round(value * 100) / 100 : value, 2)

function run() {
  const count = Number(process.argv[2] ?? days)
  if (!Number.isInteger(count) || count < firstDays) throw new Error(`Usage: node --import tsx scripts/own-day-check.ts [days, at least ${firstDays}]`)
  const began = performance.now()
  const result = check(count)
  writeFileSync(resultsPath, `${written({ ...result, firstDays: check(firstDays) })}\n`)
  console.log(`${result.plans} plans in ${((performance.now() - began) / 1000).toFixed(0)} seconds: ${result.moreMeals} bring more meals than the basic routes and ${result.fewerMeals} fewer.`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) run()
