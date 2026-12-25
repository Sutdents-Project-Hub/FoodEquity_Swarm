import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { dispatch, startDay } from '../src/engine/coordinator'
import { forecastDay } from '../src/engine/forecast'
import { importSites } from '../src/engine/own-csv'
import { newSetup, ownWorld } from '../src/engine/own-day'
import Drive from '../src/ui/Drive'
import { words } from '../src/ui/format'
import { routeMessage } from '../src/ui/RouteSheet'

// The map follows a playing clock, and printed sheets need a page. Both only exist in a browser.
vi.mock('../src/ui/Map', () => ({ default: () => null }))
vi.mock('react-dom', async original => ({ ...await original<typeof import('react-dom')>(), createPortal: () => null }))
vi.stubGlobal('document', { body: null })

function driver(food: { meals: number; readyAt: number; useBy: number }[], language: 'en' | 'zh-Hant' = 'en', ...setbacks: unknown[]) {
  const { setup } = importSites('name,neighbourhood,meals,opens,closes\nA,Annex,60,8:00,8:25\nB,Annex,60,9:00,9:30', newSetup(), () => undefined)
  let state = startDay(ownWorld({ ...setup, food }))
  for (const setback of [undefined, ...setbacks]) {
    if (setback) state = dispatch(state, setback)
    state = dispatch(state, { type: 'plan', options: state.options })
    state = dispatch(state, { type: 'approve', taskId: state.proposal!.taskId })
  }
  const w = words(language)
  const nothing = () => {}
  const html = renderToStaticMarkup(createElement(Drive, { state, forecast: forecastDay({ day: state }), vanId: 'van-1', w, busy: false,
    chooseVan: nothing, goReview: nothing, goToday: nothing, replanRest: nothing, deliver: nothing }))
  return { message: routeMessage(state.snapshot, state.approved!.plan, 'van-1', w).split('\n'), unload: /<figcaption>(.*?)<\/figcaption>/u.exec(html)![1] }
}

it('tells the driver which batch goes to which site when a load holds two', () => {
  // The second batch is only good for A, so B needs the first one.
  const two = [{ meals: 60, readyAt: 480, useBy: 840 }, { meals: 60, readyAt: 480, useBy: 505 }]
  const { message, unload } = driver(two)
  expect(message.filter(line => /^\d\./u.test(line))).toEqual([
    expect.stringMatching(/ A, 60 meals: Batch 2 × 60 \(open /u), expect.stringMatching(/ B, 60 meals: Batch 1 × 60 \(open /u)])
  expect(unload).toContain('<strong>Batch 2 × 60</strong>')
  expect(driver(two, 'zh-Hant').message[2]).toMatch(/A，60 份：.*2.* × 60（開放/u)
})

it('leaves the batch out when there is only one', () => {
  const { message, unload } = driver([{ meals: 120, readyAt: 480, useBy: 840 }])
  expect(message.filter(line => /^\d\./u.test(line)).join()).not.toContain('Batch')
  expect(unload).not.toContain('Batch')
})

it('still names the batch when a van on the road also carries meals for a stop it has to skip', () => {
  const two = [{ meals: 60, readyAt: 480, useBy: 840 }, { meals: 60, readyAt: 480, useBy: 505 }]
  const late = { type: 'disrupt', at: 488, change: { type: 'delay', vanId: 'van-1', minutes: 15 } }
  const { message, unload } = driver(two, 'en', late)
  // It loaded 120 at 8:00. A has closed by the time it gets there, and only B is left.
  expect(message.slice(1, 3)).toEqual(['On the road with 120 meals: Batch 1 × 60, Batch 2 × 60', expect.stringMatching(/^1\. 9:00.* B, 60 meals: Batch 1 × 60 \(open /u)])
  expect(unload).toContain('<strong>Batch 1 × 60</strong>')
  const chinese = driver(two, 'zh-Hant', late)
  expect(chinese.message.slice(1, 3)).toEqual(['已在路上，車上有 120 份：第 1 批 × 60、第 2 批 × 60', expect.stringMatching(/B，60 份：第 1 批 × 60（開放/u)])
  expect(chinese.unload).toContain('第 1 批 × 60')
})
