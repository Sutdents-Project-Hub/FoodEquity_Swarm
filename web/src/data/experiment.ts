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

export type ExperimentSummary = z.infer<typeof summary>

export async function loadExperimentSummary(): Promise<ExperimentSummary> {
  const generated = await import('../../bench/results/summary.json')
  return summary.parse(generated.default)
}
