import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { loadExperimentSummary, loadSmallCases } from '../src/data/experiment'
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

  it('throws away exactly the meals that miss their people, so Results can show one interval for both', async () => {
    const { byCombination } = await loadExperimentSummary()
    for (const policy of ['equal', 'low-income', 'welfare']) {
      const [fixed, ...others] = ['fixed', 'central', 'swarm'].map(routing => byCombination[`four-vans/${policy}/${routing}`])
      for (const metric of [fixed, ...others]) {
        expect([metric.late.mean, metric.undelivered.mean]).toEqual([0, 0])
        expect(metric.discarded.mean! + metric.onTime.mean!).toBeCloseTo(fixed.discarded.mean! + fixed.onTime.mean!, 8)
      }
    }
  })

  it('loads the small days whose best plan is known', async () => {
    const cases = await loadSmallCases()
    expect(cases.length).toBeGreaterThan(0)
    for (const { optimum, results } of cases) {
      expect(results.map(entry => entry.routing).sort()).toEqual(['central', 'fixed', 'swarm'])
      for (const entry of results) expect(entry.meals + entry.mealGap).toBe(optimum.meals)
    }
  })
})

describe('figures quoted in the documents', () => {
  it('match the recorded results', async () => {
    const evaluation = readFileSync(new URL('../../docs/evaluation.md', import.meta.url), 'utf8')
    const summary = await loadExperimentSummary()
    const one = (value: number) => Math.abs(value).toFixed(1)
    const signed = (value: number) => `${value < 0 ? '−' : '+'}${one(value)}`
    const bound = (value: number) => `${value < 0 ? '−' : ''}${one(value)}`
    for (const [policy, name] of [['equal', 'Equal shares'], ['low-income', 'Low-income areas first'], ['welfare', 'Weighted shares']]) {
      const cells = ['fixed', 'central'].map(reference => {
        const { mean, ci95 } = summary.routingComparisons.find(entry => entry.reference === `four-vans/${policy}/${reference}` &&
          entry.comparison === `four-vans/${policy}/swarm`)!.differences.onTime
        return `${signed(mean!)} (${ci95!.map(bound).join(' to ')})`
      })
      expect(evaluation).toContain(`| ${name} | ${cells.join(' | ')} |`)
    }
    for (const [policy, name] of [['equal', 'Equal shares'], ['low-income', 'Low-income areas first'], ['welfare', 'Weighted shares']]) {
      for (const [routing, method] of [['central', 'central planning'], ['swarm', 'van teamwork']]) {
        const { comparison } = summary.backup.find(entry => entry.comparison.reference === `four-vans/${policy}/${routing}`)!
        const [better, worse] = [comparison.referenceFewerMealsOn.length, comparison.comparisonFewerMealsOn.length]
        expect(evaluation).toContain(`| ${name}, ${method} | ${better} | ${summary.days - better - worse} | ${worse} |`)
      }
    }
    const ahead = ['equal', 'low-income', 'welfare'].map(policy => summary.routingComparisons.find(entry =>
      entry.reference === `four-vans/${policy}/central` && entry.comparison === `four-vans/${policy}/swarm`)!.referenceFewerMealsOn.length)
    expect(evaluation).toContain(`van teamwork delivered more on ${ahead[0]}, ${ahead[1]} and ${ahead[2]} of the ${summary.days} days`)
    const cases = await loadSmallCases()
    for (const [routing, sentence] of [['swarm', 'van teamwork was GAPS meals short of the best'], ['central', 'Central planning was GAPS short']]) {
      const [first, second, third] = cases.map(({ results }) => results.find(entry => entry.routing === routing)!.mealGap)
      expect(evaluation).toContain(sentence.replace('GAPS', `${first}, ${second} and ${third}`))
    }
  })
})
