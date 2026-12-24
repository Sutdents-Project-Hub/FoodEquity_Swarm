import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { comparePolicies, startDay } from '../src/engine/coordinator'
import { importSites } from '../src/engine/own-csv'
import { newFood, newSetup, ownWorld } from '../src/engine/own-day'
import Compare from '../src/ui/Compare'
import { words } from '../src/ui/format'

// The map follows a playing clock, which only runs in a browser.
vi.mock('../src/ui/Map', () => ({ default: () => null }))

function takeaway(rows: string[], meals: number, language: 'en' | 'zh-Hant' = 'en') {
  const { setup } = importSites(['name,neighbourhood,meals,low_income_percent', ...rows].join('\n'), newSetup(), () => undefined)
  const state = startDay(ownWorld({ ...setup, food: [{ ...newFood(), meals }] }))
  const nothing = () => {}
  const html = renderToStaticMarkup(createElement(Compare, { state, closed: false, entries: comparePolicies(state), options: state.options, busy: false, w: words(language),
    choose: nothing, update: nothing, retry: nothing, showResults: nothing, goToday: nothing }))
  return { text: /<div class="compare-takeaway"><p>(.*?)<\/p>/u.exec(html)![1], html }
}

describe('what Compare says about three rules', () => {
  it('does not call equal counts the same people when low-income need is met differently', () => {
    const { text } = takeaway(['A,Annex,100,50'], 50)
    expect(text).toBe('Today, every site has the same number waiting under all three rules, but not the same people. “Low-income areas first” meets the most low-income need: 100%, against 50% at the lowest.')
    expect(takeaway(['A,Annex,100,50'], 50, 'zh-Hant').text).toBe('今天三種規則下，各站等餐的人數都一樣，但等的人不同。「低收入社區優先」滿足最多低收入需求，有 100%，最低的規則是 50%。')
  })

  it('speaks of equal counts only, and claims no share of a need that is not there', () => {
    expect(takeaway(['A,Annex,100,50'], 100).text).toBe('Today, all three rules bring everyone a meal.')
    const { text, html } = takeaway(['A,Annex,100,0'], 50)
    expect(text).toBe('Today, every site has the same number of people waiting under all three rules.')
    expect(html).toContain('No low-income requests')
    expect(html).not.toContain('of low-income need met')
  })

  it('names only the sites that carry a letter', () => {
    const note = (rows: string[], language?: 'zh-Hant') => /<p class="data-note">(.*?)(?: Each|每個人形)/u.exec(takeaway(rows, 100, language).html)?.[1]
    expect(note(['A,Annex,100,0', 'B,Annex,100,100'])).toBe('A and B are the sites where the plans differ most.')
    expect(note(['A,Annex,100,0', 'B,Annex,100,100'], 'zh-Hant')).toBe('A、B 是各方案差距最大的站點。')
    expect(note(['A,Annex,100,0', 'B,Annex,100,100', 'C,Annex,100,50', 'D,Annex,100,80'])).toBe('A, B and C are the sites where the plans differ most.')
  })
})
