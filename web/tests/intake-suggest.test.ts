import { describe, expect, it } from 'vitest'
import { createIntakeHandler } from '../api/intake'
import recorded from '../bench/results/model-reading.json' with { type: 'json' }
import casual from '../bench/intake/casual-reports-held-out.json' with { type: 'json' }
import { context } from '../scripts/intake-check'
import { judgeCasual } from '../scripts/model-check'
import { askAfterSuggestion, needsSuggestion } from '../src/engine/intake-suggest'
import type { Suggestion } from '../src/engine/intake-suggest'
import { readReport } from '../src/engine/own-report'

const empty = { van: null, place: null, minutes: null, count: null }
const ask = (message: string, suggestion: Partial<Suggestion>) => askAfterSuggestion(message, context, { suggestion: { happened: 'none', ...empty, ...suggestion }, model: 'fake' })?.result
const site = (id: number) => `site-${id}`

describe('a report in casual words', () => {
  it.each<[string, Partial<Suggestion>, RegExp, object[]]>([
    ['Dave called, his truck conked out, he drives number 3', { happened: 'breakdown', van: 3 }, /Van 3 out for the rest of the day/, [{ type: 'breakdown', vanId: 'van-3' }]],
    ['Number four is stuck behind a crash, probably half an hour behind', { happened: 'delay', van: 4, minutes: 30 }, /Van 4 30 minutes late/, [{ type: 'delay', vanId: 'van-4', minutes: 30 }]],
    ['Number 3 is crawling, the 401 is a parking lot', { happened: 'delay', van: 3 }, /How late will Van 3 be/, [15, 30, 60].map(minutes => ({ type: 'delay', vanId: 'van-3', minutes }))],
    ['the bridge to Milliken is flooded, nobody gets through', { happened: 'closure', place: 'Milliken' }, /How long will the road to Milliken be closed/, [30, 60, 120].map(minutes => ({ type: 'closure', siteId: site(18), minutes }))],
    ['a church just dropped off 90 lasagnas at the depot', { happened: 'donation', count: 90 }, /90 donated meals, ready to pick up now/, [60, 120, 240].map(usableFor => ({ type: 'donation', meals: 90, readyIn: 0, usableFor }))],
    ['Van 2 is stuck in the mud, 25 minutes, one hour, who knows', { happened: 'breakdown', van: 2 }, /How long will Van 2 be out/, [30, 60, 120, undefined].map(minutes => ({ type: 'breakdown', vanId: 'van-2', ...(minutes && { minutes }) }))],
    ['Steeles 突然來了一整隊球員，十八個人都還沒吃', { happened: 'surge', place: 'Steeles', count: 18 }, /Steeles 比預定多了 18 人/, [{ type: 'surge', siteId: site(19), added: 18 }]],
  ])('becomes a question with answers: %s', (message, suggestion, question, choices) => {
    expect(needsSuggestion(message, context)).toBe(true)
    const result = ask(message, suggestion)!
    expect(result).toMatchObject({ status: 'clarify', question: expect.stringMatching(question) })
    expect(result.choices).toEqual(choices)
  })
  it('never makes a change that is ready to apply', () => {
    for (const { text } of casual) for (const happened of ['breakdown', 'delay', 'closure', 'surge', 'donation'] as const) {
      const result = ask(text, { happened, van: 2, place: 'Milliken', minutes: 30, count: 18 })
      expect(result?.status ?? 'clarify').toBe('clarify')
    }
  })
  it('does not use a number, a van or a site that the message does not hold', () => {
    expect(ask('a church just dropped off 90 lasagnas at the depot', { happened: 'donation', count: 900 })).toBeUndefined()
    expect(ask('number 3 is toast', { happened: 'breakdown', van: 4 })?.choices).toHaveLength(4)
    expect(ask('number 3 is crawling along', { happened: 'delay', van: 3, minutes: 25 })?.question).toMatch(/How late/)
    expect(ask('the bridge to Milliken is flooded, nobody gets through', { happened: 'closure', place: 'Steeles' })).toBeUndefined()
    expect(ask('number 9 is toast', { happened: 'breakdown', van: 9 })).toBeUndefined()
  })
  it('keeps the question of the rules for spoiled food, for a report they read, and when the model finds nothing', () => {
    expect(needsSuggestion('The food on van 2 went bad', context)).toBe(false)
    expect(needsSuggestion('Van 2 broke down, 40 minutes', context)).toBe(false)
    expect(ask('hello how are you', {})).toBeUndefined()
    expect(askAfterSuggestion('number 3 is toast', context, { suggestion: { happened: 'breakdown', ...empty, van: 3, extra: 1 }, model: 'fake' })).toBeUndefined()
  })
  it('leaves a choice between two named vans to the person', () => {
    const message = 'Van 2 or van 3 broke down, the driver mumbled'
    if (readReport(message, context).choices?.length) expect(ask(message, { happened: 'breakdown', van: 2 })).toBeUndefined()
  })
  it('sends the message and no list of sites, and reads one strict answer', async () => {
    const sent: string[] = []
    const answer = (value: unknown) => createIntakeHandler(() => ({ key: 'fixture', requestsPerMinute: Infinity }), async (_url, init) => {
      sent.push(String(init?.body))
      return Response.json({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] }] })
    })
    const post = (body: unknown) => new Request('http://localhost/api/intake', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const good = { happened: 'surge', ...empty, place: 'Milliken', count: 20 }
    const response = await answer(good)(post({ message: 'twenty more at Milliken', suggest: true }))
    expect(await response.json()).toEqual({ suggestion: good, model: 'gpt-6-luna' })
    const payload = JSON.parse(sent[0])
    expect(payload).toMatchObject({ store: false, text: { format: { strict: true, schema: { additionalProperties: false } } } })
    expect(JSON.parse(payload.input)).toEqual({ report: 'twenty more at Milliken' })
    expect((await answer({ ...good, minutes: 9999 })(post({ message: 'x', suggest: true }))).status).toBe(502)
    expect((await answer(good)(post({ message: 'x', suggest: false }))).status).toBe(400)
    expect((await answer(good)(post({ message: 'x', suggest: true, sites: [] }))).status).toBe(400)
  })
  it('counts the recorded answers the way the published table does', () => {
    const { firstRun } = recorded.casual
    expect(firstRun.answers.map(({ text }) => text)).toEqual(casual.map(({ text }) => text))
    expect(casual.filter((sentence, index) => judgeCasual(sentence as never, readReport(sentence.text, context)) !== firstRun.answers[index].rules)).toEqual([])
    expect(firstRun.withModel.wrongAndReady).toBe(0)
  })
})
