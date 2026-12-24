import { z } from 'zod'

z.config({ jitless: true })

const band = z.object({
  mean: z.number().nullable(),
  ci95: z.tuple([z.number(), z.number()]).nullable(),
}).strict()
const comparisons = z.object({
  reference: z.string(), comparison: z.string(), differences: z.record(z.string(), band),
  comparisonFewerMealsOn: z.array(z.int()), referenceFewerMealsOn: z.array(z.int()),
  comparisonCostMoreOn: z.array(z.int()), referenceCostMoreOn: z.array(z.int()),
}).strict()
const summary = z.object({
  days: z.int().positive(),
  scenarios: z.int().positive(),
  pairedBootstrapReplicates: z.int().positive(),
  byCombination: z.record(z.string(), z.record(z.string(), band)),
  routingComparisons: z.array(comparisons),
  policyComparisons: z.array(comparisons),
  backup: z.array(z.object({
    comparison: comparisons, extraCostPerExtraMeal: band, daysWithoutGain: z.array(z.int()),
  }).strict()),
}).strict()

const smallCases = z.array(z.object({
  seed: z.int(), sites: z.int().positive(), objective: z.string(),
  optimum: z.object({ meals: z.int().positive(), cost: z.number() }).strict(),
  results: z.array(z.object({ routing: z.enum(['fixed', 'central', 'swarm']), meals: z.int(), mealGap: z.int(),
    cost: z.number(), costGapAtSameMeals: z.number().nullable() }).strict()),
}).strict())

export type ExperimentSummary = z.infer<typeof summary>
export type Band = z.infer<typeof band>
export type SmallCases = z.infer<typeof smallCases>

export async function loadExperimentSummary(): Promise<ExperimentSummary> {
  const generated = await import('../../bench/results/summary.json')
  return summary.parse(generated.default)
}

/** Small days where every possible plan was tried, so the best one is known. */
export async function loadSmallCases(): Promise<SmallCases> {
  const generated = await import('../../bench/results/small-cases.json')
  return smallCases.parse(generated.default)
}
