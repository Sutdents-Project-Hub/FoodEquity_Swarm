import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { arch, cpus, platform } from 'node:os'
import { basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { z } from 'zod'
import contract from '../bench/parameters.json'
import { applyChange, evaluatePlan } from '../src/engine/coordinator'
import { metricsSchema, policySchema, routingSchema } from '../src/engine/model'
import type { Disruption, Metrics, Policy, Routing } from '../src/engine/model'
import { parameters } from '../src/engine/parameters'
import { createWorld, initialSnapshot, random } from '../src/engine/world'
import { exhaustive, smallWorld } from './exhaustive'

const script = fileURLToPath(import.meta.url)
const output = resolve(fileURLToPath(new URL('../bench/results/', import.meta.url)))
const contractPath = fileURLToPath(new URL('../bench/parameters.json', import.meta.url))
const policies = policySchema.array().parse(contract.policyOrder)
const routings = routingSchema.array().parse(contract.routingOrder)
const combinations = contract.backup.flatMap(backup => policies.flatMap(policy =>
  routings.map(routing => ({ backup, policy, routing }))))
const keyOf = ({ backup, policy, routing }: { backup: boolean; policy: Policy; routing: Routing }) =>
  `${backup ? 'backup' : 'four-vans'}/${policy}/${routing}`
const keys = combinations.map(keyOf)

const rowSchema = z.object({
  seed: z.int(),
  plan: z.record(z.string(), metricsSchema.extend({
    reviewRejections: z.int().nonnegative(), operations: z.int().nonnegative(), bids: z.int().nonnegative(),
    trades: z.int().nonnegative(),
  })),
  timing: z.record(z.string(), z.number().nonnegative()),
})
type Row = z.infer<typeof rowSchema>
type Metric = keyof Row['plan'][string]

export function disruptionsFor(seed: number): Disruption[] {
  const next = random((seed ^ contract.disruptionSeedXor) >>> 0)
  const pick = ([min, max]: number[]) => min + Math.floor(next() * (max - min + 1))
  const config = contract.disruptions
  const number = pick(contract.disruptionCount)
  return Array.from({ length: number }, () => {
    const kind = pick([0, 4])
    const vanId = `van-${pick([1, 4])}`
    const siteId = `site-${pick([1, parameters.siteCount])}`
    if (kind === 0) return { type: 'delay', vanId, minutes: pick(config.delayMinutes) }
    if (kind === 1) return { type: 'breakdown', vanId }
    if (kind === 2) return { type: 'surge', siteId, added: pick(config.addedPeople) }
    if (kind === 3) return { type: 'closure', siteId, minutes: pick(config.closureMinutes) }
    return {
      type: 'donation', meals: pick(config.donatedMeals), readyIn: pick(config.donationReadyIn),
      usableFor: pick(config.donationUsableFor),
    }
  })
}

function evaluateSeed(seed: number): Row {
  const changes = disruptionsFor(seed)
  const plan: Row['plan'] = {}
  const timing: Row['timing'] = {}
  const snapshots = new Map(contract.backup.map(backup => [
    backup, changes.reduce(applyChange, initialSnapshot(createWorld(seed, backup))),
  ]))
  for (const combination of combinations) {
    const key = keyOf(combination)
    const start = performance.now()
    const { proposal, rejections } = evaluatePlan(snapshots.get(combination.backup)!, {
      policy: combination.policy, routing: combination.routing, welfareWeight: parameters.welfareWeight,
    })
    timing[key] = performance.now() - start
    if (!proposal) throw new Error(`Seed ${seed}, ${key}: no reviewed plan: ${JSON.stringify(rejections)}`)
    const { metrics, bids, trades, operations } = proposal.plan
    plan[key] = { ...metrics, bids, trades, operations, reviewRejections: rejections.length }
  }
  return { seed, plan, timing }
}

function bootstrapSamples(size: number) {
  const next = random(contract.bootstrapSeed)
  return Array.from({ length: contract.bootstrapReplicates }, () =>
    Array.from({ length: size }, () => Math.floor(next() * size)))
}
function mean(values: (number | null)[]) {
  const available = values.filter((value): value is number => value !== null)
  return available.length ? available.reduce((sum, value) => sum + value, 0) / available.length : null
}

function interval<T>(values: T[], samples: number[][], aggregate: (values: T[]) => number | null) {
  const bootstrap = samples.map(indices => aggregate(indices.map(index => values[index])))
    .filter((value): value is number => value !== null).sort((a, b) => a - b)
  return {
    mean: aggregate(values),
    ci95: bootstrap.length ? [
      bootstrap[Math.floor((bootstrap.length - 1) * 0.025)],
      bootstrap[Math.ceil((bootstrap.length - 1) * 0.975)],
    ] : null,
  }
}

const metrics = [
  'requested', 'stock', 'onTime', 'lowIncomeOnTime', 'late', 'discarded', 'undelivered', 'coverage',
  'lowIncomeCoverage', 'lowestTenCoverage', 'cost', 'costPerOnTimeMeal', 'stopsChanged',
  'reviewRejections', 'operations', 'bids', 'trades',
] satisfies (keyof Metrics | 'reviewRejections' | 'operations' | 'bids' | 'trades')[]

function summaries(rows: Row[], samples: number[][]) {
  const byCombination = Object.fromEntries(keys.map(key => [key,
    Object.fromEntries(metrics.map(metric => [metric, interval(rows.map(row => row.plan[key][metric]), samples, mean)])),
  ]))
  const compare = (reference: string, comparison: string) => {
    const pair = rows.map(row => ({ seed: row.seed, left: row.plan[reference], right: row.plan[comparison] }))
    const metricGaps = ['onTime', 'coverage', 'lowIncomeCoverage', 'lowestTenCoverage', 'cost', 'costPerOnTimeMeal',
      'stopsChanged', 'reviewRejections'] satisfies Metric[]
    const differences = Object.fromEntries(metricGaps.map(metric => [metric, interval(pair.map(({ left, right }) => {
      const a = left[metric]
      const b = right[metric]
      return a === null || b === null ? null : b - a
    }), samples, mean)]))
    return {
      reference, comparison, differences,
      comparisonFewerMealsOn: pair.filter(({ left, right }) => right.onTime < left.onTime).map(({ seed }) => seed),
      referenceFewerMealsOn: pair.filter(({ left, right }) => left.onTime < right.onTime).map(({ seed }) => seed),
      comparisonCostMoreOn: pair.filter(({ left, right }) => right.cost > left.cost).map(({ seed }) => seed),
      referenceCostMoreOn: pair.filter(({ left, right }) => left.cost > right.cost).map(({ seed }) => seed),
    }
  }
  const routingComparisons = contract.backup.flatMap(backup => policies.flatMap(policy =>
    routings.flatMap((routing, index) => routings.slice(index + 1).map(other =>
      compare(keyOf({ backup, policy, routing }), keyOf({ backup, policy, routing: other }))))))
  const policyComparisons = contract.backup.flatMap(backup => routings.flatMap(routing =>
    policies.flatMap((policy, index) => policies.slice(index + 1).map(other =>
      compare(keyOf({ backup, policy, routing }), keyOf({ backup, policy: other, routing }))))))
  const backup = policies.flatMap(policy => routings.map(routing => {
    const before = keyOf({ backup: false, policy, routing })
    const after = keyOf({ backup: true, policy, routing })
    const pairs = rows.map(row => ({
      seed: row.seed, meals: row.plan[after].onTime - row.plan[before].onTime,
      cost: row.plan[after].cost - row.plan[before].cost,
    }))
    return {
      comparison: compare(before, after),
      extraCostPerExtraMeal: interval(pairs, samples, values => {
        const gain = values.reduce((sum, pair) => sum + pair.meals, 0)
        const cost = values.reduce((sum, pair) => sum + pair.cost, 0)
        return gain > 0 ? cost / gain : null
      }),
      daysWithoutGain: pairs.filter(pair => pair.meals <= 0).map(pair => pair.seed),
    }
  }))
  return { byCombination, routingComparisons, policyComparisons, backup }
}

function exactComparisons() {
  return contract.smallCases.map(({ seed, sites }) => {
    const world = smallWorld(seed, sites)
    const optimum = exhaustive(world)
    const snapshot = initialSnapshot(world)
    return {
      seed, sites, objective: 'Maximum on-time meals, lowest simulated cost on a tie', optimum,
      results: routings.map(routing => {
        const { proposal } = evaluatePlan(snapshot, { policy: 'equal', routing })
        if (!proposal) throw new Error(`Small case ${seed}, ${routing}: review failed`)
        const { onTime, cost } = proposal.plan.metrics
        if (onTime > optimum.meals || (onTime === optimum.meals && cost + 1e-6 < optimum.cost)) {
          throw new Error(`Small case ${seed}, ${routing}: solver exceeded exhaustive reference`)
        }
        return { routing, meals: onTime, cost, mealGap: optimum.meals - onTime,
          costGapAtSameMeals: onTime === optimum.meals ? Math.max(0, cost - optimum.cost) : null }
      }),
    }
  })
}

function demoScenarios() {
  const examples = [
    { name: 'normal' },
    { name: 'van-2-breakdown', change: { type: 'breakdown', vanId: 'van-2' } },
    { name: 'van-3-delay-90', change: { type: 'delay', vanId: 'van-3', minutes: 90 } },
    { name: 'site-3-surge', change: { type: 'surge', siteId: 'site-3', added: 65 } },
    { name: 'site-16-road-closure', change: { type: 'closure', siteId: 'site-16', minutes: 180 } },
    { name: 'donation', change: { type: 'donation', meals: 150, readyIn: 50, usableFor: 170 } },
  ] as const
  return examples.map(example => {
    const initial = initialSnapshot(createWorld())
    const snapshot = 'change' in example ? applyChange(initial, example.change) : initial
    return {
      ...example, seed: initial.world.seed, unit: 'CAD',
      results: policies.flatMap(policy => routings.map(routing => {
        const { proposal } = evaluatePlan(snapshot, { policy, routing })
        if (!proposal) throw new Error(`No reviewed plan for ${example.name}/${policy}/${routing}`)
        const { onTime, requested, cost } = proposal.plan.metrics
        return { policy, routing, onTime, unmet: requested - onTime, cost }
      })),
    }
  })
}

async function save(name: string, value: unknown, target: string) {
  await writeFile(resolve(target, name), JSON.stringify(value, null, name === 'days.json' ? 0 : 2) + '\n')
}

async function main() {
  if (JSON.stringify(contract.world) !== JSON.stringify(parameters)) throw new Error('World parameters differ from the frozen experiment.')
  const [mode, argument] = process.argv.slice(2)
  const seeds = Array.from({ length: contract.days }, (_, index) => contract.firstSeed + index)
  if (mode === '--worker') {
    const shard = z.coerce.number().int().min(0).max(contract.workers - 1).parse(argument)
    console.log(JSON.stringify(seeds.filter((_, index) => index % contract.workers === shard).map(evaluateSeed)))
    return
  }
  if (mode !== undefined && (mode !== '--output' || !argument)) throw new Error('Usage: pnpm experiment [--output directory]')
  const target = argument ? resolve(argument) : output
  const began = performance.now()
  const shards = await Promise.all(Array.from({ length: contract.workers }, async (_, index) => {
    const { stdout } = await promisify(execFile)(process.execPath, ['--import', 'tsx', script, '--worker', String(index)], {
      timeout: 60_000, maxBuffer: 8_000_000,
    })
    return rowSchema.array().parse(JSON.parse(stdout))
  }))
  const rows = shards.flat().sort((a, b) => a.seed - b.seed)
  if (rows.length !== seeds.length || rows.some((row, index) => row.seed !== seeds[index] ||
    keys.some(key => !row.plan[key] || row.timing[key] === undefined))) throw new Error('Experiment shards are incomplete.')
  const samples = bootstrapSamples(rows.length)
  const summary = summaries(rows, samples)
  const exact = exactComparisons()
  await mkdir(target, { recursive: true })
  await writeFile(resolve(target, basename(contractPath)), await readFile(contractPath))
  await save('summary.json', { days: rows.length, scenarios: combinations.length, pairedBootstrapReplicates: samples.length, ...summary }, target)
  await save('days.json', rows.map(({ seed, plan }) => ({ seed, disruption: disruptionsFor(seed), plan })), target)
  await save('small-cases.json', exact, target)
  await save('demo-scenarios.json', demoScenarios(), target)
  const timing = Object.fromEntries(keys.map(key => {
    const values = rows.map(row => row.timing[key])
    return [key, { ...interval(values, samples, mean), max: Math.max(...values) }]
  }))
  const defaultReplan: Record<string, number[]> = {}
  for (const routing of routings) {
    defaultReplan[routing] = Array.from({ length: 15 }, () => {
      const start = performance.now()
      evaluatePlan(initialSnapshot(createWorld()), { policy: 'equal', routing })
      return performance.now() - start
    })
  }
  const elapsed = performance.now() - began
  await save('timing.json', {
    node: process.version, platform: platform(), arch: arch(), cpu: cpus()[0]?.model,
    wallMs: elapsed, planningMsByCombination: timing, defaultReplanMs: defaultReplan,
    note: 'Timing is observational and varies by host. Other output files are deterministic.',
  }, target)
  console.log(`${rows.length} seeds × ${combinations.length} combinations in ${(elapsed / 1000).toFixed(2)} seconds.`)
}

void main().catch(error => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
