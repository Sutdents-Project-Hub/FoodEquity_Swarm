import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { check, firstDays, resultsPath, written } from '../scripts/own-day-check'

it('matches the recorded comparison with the basic routes, which the documents quote', () => {
  expect(JSON.parse(written(check(firstDays)))).toEqual(JSON.parse(readFileSync(resultsPath, 'utf8')).firstDays)
}, 20_000)
