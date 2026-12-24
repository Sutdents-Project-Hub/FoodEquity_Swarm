import { describe, expect, it } from 'vitest'
import { loadExperimentSummary } from '../src/data/experiment'
import sources from '../src/data/sources.json'
import { neighbourhoods } from '../src/engine'

describe('generated data contracts', () => {
  it('contains all Toronto profiles and the raw sample comparisons', () => {
    expect(new Set(neighbourhoods.map(({ id }) => id)).size).toBe(158)
    expect(sources.matchedCount).toBe(158)
    expect(sources.mapBytes).toBeLessThan(300_000)
    expect(sources.sampleComparisons).toHaveLength(3)
    for (const sample of sources.sampleComparisons) {
      const generated = neighbourhoods.find(entry => entry.id === sample.id)!
      expect(generated.name).toBe(sample.boundaryName)
      expect(generated.population).toBe(sample.population)
      expect(generated.lowIncomeShare).toBeCloseTo(sample.limAtPercent / 100, 8)
    }
  })

  it('loads the published, typed results for the next interface', async () => {
    const summary = await loadExperimentSummary()
    expect(summary.days).toBe(200)
    expect(Object.keys(summary.byCombination)).toHaveLength(18)
    const comparison = summary.routingComparisons.find(entry =>
      entry.reference === 'four-vans/equal/central' && entry.comparison === 'four-vans/equal/swarm')
    expect(comparison?.comparisonFewerMealsOn.length).toBeGreaterThan(0)
  })
})
