import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { startDay } from '../src/engine/coordinator'
import { newPlace, newSetup, ownWorld } from '../src/engine/own-day'
import { planRoutes } from '../src/engine/routing'
import { neighbourhoods } from '../src/engine/world'
import { brokenRules, check, firstDays, resultsPath } from '../scripts/own-day-best'

it('brings as many meals on small days as the documents say', () => {
  const recorded = JSON.parse(readFileSync(resultsPath, 'utf8'))
  expect(check(firstDays)).toEqual(recorded.firstDays)
  expect([recorded.atTheLimit + recorded.belowTheLimit.length, recorded.brokenRules]).toEqual([recorded.plans, 0])
  const figure = (value: number) => value.toLocaleString('en-US')
  const evaluation = readFileSync(new URL('../../docs/evaluation.md', import.meta.url), 'utf8')
  expect(evaluation).toContain(`on ${figure(recorded.days)} made-up small days`)
  expect(evaluation).toContain(`| ${figure(recorded.plans)} plans,`)
  expect(evaluation).toContain(`| Routes of an own day | ${figure(recorded.atTheLimit)} | ${recorded.belowTheLimit.length} |`)
  expect(evaluation).toContain(`| ${figure(recorded.basicRoutesAtTheLimit)} | ${figure(recorded.plans - recorded.basicRoutesAtTheLimit)} |`)
}, 60_000)

it('notices a plan that breaks a limit', () => {
  const setup = newSetup()
  const area = neighbourhoods.find(({ name }) => name === 'Annex')!
  setup.sites.push({ ...newPlace(setup, area.id, area.point), name: 'A', meals: 50 })
  setup.food = [{ meals: 50, readyAt: 480, useBy: 840 }]
  const { snapshot } = startDay(ownWorld(setup))
  const plan = planRoutes(snapshot, { policy: 'equal', routing: 'central', welfareWeight: 2.4 })
  expect(brokenRules(snapshot.world, plan)).toEqual([])
  const tampered = structuredClone(plan)
  tampered.trips[0].stops[0].arrive = 481
  tampered.trips[0].stops[0].portions[0].meals = 90
  expect(brokenRules(snapshot.world, tampered)).toEqual(expect.arrayContaining(['arrival', 'food in stock', 'no more than asked']))
})
