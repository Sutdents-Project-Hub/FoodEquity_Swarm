import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createIntakeHandler, defaultModel } from '../api/intake.ts'
import type { Disruption } from '../src/engine/model.ts'
import { openChanges, readReport } from '../src/engine/own-report.ts'
import { context, judge } from './intake-check.ts'
import type { Sentence } from './intake-check.ts'

// Calls the paid API. Tests never do. Usage: pnpm model:check [--record] [--held-out]
const at = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url))
const read = (path: string) => JSON.parse(readFileSync(at(path), 'utf8'))
const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16)
const set = (name: string) => read(`bench/intake/${name}.json`) as Sentence[]
const resultsPath = 'bench/results/model-reading.json'
/** US dollars per million input and output tokens, from the model pages on 2026-12-24. */
const prices: Record<string, [number, number]> = { 'gpt-6-luna': [0.1, 0.5], 'gpt-6.2-sol': [2, 10] }
const examples: Sentence[] = [
  { text: 'reefer on the second truck just died, guy says maybe forty minutes', expect: { type: 'breakdown', vanId: 'van-2', minutes: 40 } },
  { text: '冷藏車掛了，第二台，修好大概要四十分', expect: { type: 'breakdown', vanId: 'van-2', minutes: 40 } },
  { text: 'The van is having trouble', expect: 'ask' },
]

const key = process.env.OPENAI_API_KEY?.trim()
const model = process.env.OPENAI_MODEL?.trim() || defaultModel
type Reply = { change?: Disruption | null; approximate?: boolean; usage?: { input_tokens: number; output_tokens: number } }

/** What the coordinator sees with and without a model, for every sentence. Only the open ones reach the model. */
async function measure(sentences: Sentence[]) {
  const handler = createIntakeHandler(() => ({ key, model, requestsPerMinute: Infinity }))
  const tally = () => ({ correct: 0, askedTooMuch: 0, wrongAndApplicable: 0 })
  // A person should confirm these numbers. The rules ask, the model gives the card with a warning that the number is an estimate.
  const [rules, assisted] = [tally(), { ...tally(), estimateCard: 0 }]
  const misses: string[] = []
  const times: number[] = []
  const usage = { input: 0, output: 0 }
  let failed = 0
  const queue = [...sentences]
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      const { text, expect } = item
      const alone = readReport(text, context)
      rules[judge(expect, alone)]++
      let change: Disruption | null | undefined
      let approximate = false
      if (openChanges(text, context).length) {
        const start = performance.now()
        const response = await handler(new Request('http://localhost/api/intake', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: text, context }),
        }))
        const body = await response.json() as Reply
        times.push(performance.now() - start)
        usage.input += body.usage?.input_tokens ?? 0
        usage.output += body.usage?.output_tokens ?? 0
        if (!response.ok) failed++
        change = body.change
        approximate = body.approximate === true
      }
      const outcome = judge(expect, change ? { status: 'confirm', change } : alone)
      const flagged = outcome === 'wrongAndApplicable' && expect === 'ask' && approximate
      assisted[flagged ? 'estimateCard' : outcome]++
      if (outcome === 'wrongAndApplicable' && !flagged) misses.push(`${text} → ${JSON.stringify(change)}`)
    }
  }))
  times.sort((a, b) => a - b)
  const price = prices[model]
  return {
    sentences: sentences.length, rules, withModel: assisted, calls: times.length, failed,
    medianMs: Math.round(times[times.length >> 1] ?? 0), slowestMs: Math.round(times.at(-1) ?? 0),
    inputTokens: usage.input, outputTokens: usage.output,
    usd: price ? Number(((usage.input * price[0] + usage.output * price[1]) / 1e6).toFixed(5)) : null, misses,
  }
}

if (!key) {
  console.error('OPENAI_API_KEY is required. No requests were sent.')
  process.exitCode = 1
} else {
  const reader = hash([...['intake-numbers', 'intake-words', 'intake', 'own-report'].map(name => `src/engine/${name}.ts`), 'api/intake.ts'].map(path => readFileSync(at(path), 'utf8')).join('\n'))
  const run = { date: new Date().toISOString().slice(0, 10), model, reader }
  const heldOut = process.argv.includes('--held-out')
  const previous = existsSync(at(resultsPath)) ? read(resultsPath) : {}
  if (heldOut && previous.heldOut) throw new Error('The held-out sentences had their one run. Write a new set to test the model again.')
  const results = heldOut
    ? { rulesHeldOut: await measure(set('held-out')), newWordsHeldOut: await measure(set('new-words-held-out')) }
    : { examples: await measure(Array.from({ length: 5 }, () => examples).flat()), rulesTuned: await measure(set('tuned')), newWords: await measure(set('new-words')) }
  const record = { [heldOut ? 'heldOut' : 'tuned']: { ...run, ...results } }
  console.log(JSON.stringify(record, null, 2))
  if (heldOut || process.argv.includes('--record')) writeFileSync(at(resultsPath), `${JSON.stringify({ ...previous, ...record }, null, 2)}\n`)
  if (Object.values(results).some(({ failed, withModel }) => failed || withModel.wrongAndApplicable)) process.exitCode = 1
}
