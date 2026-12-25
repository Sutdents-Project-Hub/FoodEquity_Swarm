import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createIntakeHandler, defaultModel } from '../api/intake.ts'
import { modelReplySchema } from '../src/engine/intake.ts'
import type { Reading } from '../src/engine/intake.ts'
import type { Disruption } from '../src/engine/model.ts'
import { askAfterModel, openChanges, readReport } from '../src/engine/own-report.ts'
import { askAfterSuggestion, needsSuggestion, suggestReplySchema } from '../src/engine/intake-suggest.ts'
import { context, same } from './intake-check.ts'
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
  { text: 'Van 3 ran over a nail, 25 minutes', expect: { type: 'breakdown', vanId: 'van-3', minutes: 25 } },
  { text: '三號車輾到釘子，要二十五分鐘', expect: { type: 'breakdown', vanId: 'van-3', minutes: 25 } },
]

/**
 * What a person has in front of them after one report. Anything ready to apply that is not exactly the right change is wrong,
 * and so is any change that is ready when a careful person would check first, an estimate included.
 * The right change can also be the first button of a question, a later one, or missing, so that the person has to write more.
 * `question` is the right outcome for a report that states no change.
 */
const grades = ['ready', 'firstButton', 'laterButton', 'writeMore', 'question', 'wrongAndApplicable'] as const
export function grade({ expect, card }: Pick<Sentence, 'expect' | 'card'>, reading: Reading): typeof grades[number] {
  if (reading.status === 'confirm') return expect !== 'ask' && same(expect, reading.change) ? 'ready' : 'wrongAndApplicable'
  const right = expect === 'ask' ? card : expect
  if (!right) return 'question'
  const place = reading.choices?.findIndex(choice => same(choice, right)) ?? -1
  return place === 0 ? 'firstButton' : place > 0 ? 'laterButton' : 'writeMore'
}

type Settings = { key?: string; model: string }
/** The same steps as in the browser. Only the open sentences reach the model, and every answer it gives is recorded. */
export async function measure(sentences: Sentence[], { key, model }: Settings, upstream?: typeof fetch) {
  const handler = createIntakeHandler(() => ({ key, model, requestsPerMinute: Infinity }), upstream)
  const tally = () => Object.fromEntries(grades.map(name => [name, 0])) as Record<typeof grades[number], number>
  const [rules, withModel] = [tally(), tally()]
  const answers: { text: string; kinds: string[]; happened: string; right: string; rules: string; withModel: string }[] = []
  const times: number[] = []
  const usage = { input: 0, output: 0 }
  const queue = sentences.map((sentence, index) => ({ sentence, index }))
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      const { text, expect, card } = item.sentence
      const alone = readReport(text, context)
      const before = grade(item.sentence, alone)
      rules[before]++
      const kinds = openChanges(text, context).map(change => change.type)
      if (!kinds.length) {
        withModel[before]++
        continue
      }
      const start = performance.now()
      const response = await handler(new Request('http://localhost/api/intake', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: text, kinds }),
      }))
      const body: unknown = await response.json()
      const reply = response.ok ? modelReplySchema.safeParse(body).data : undefined
      times.push(performance.now() - start)
      usage.input += reply?.usage?.input_tokens ?? 0
      usage.output += reply?.usage?.output_tokens ?? 0
      const after = grade(item.sentence, askAfterModel(text, context, body)?.result ?? alone)
      withModel[after]++
      const right = expect === 'ask' ? card : expect
      answers[item.index] = { text, kinds, happened: reply?.happened ?? 'failed', right: right?.type ?? 'none', rules: before, withModel: after }
    }
  }))
  times.sort((a, b) => a - b)
  const price = prices[model]
  const given = answers.filter(Boolean)
  const suggested = given.filter(({ happened }) => !['none', 'failed'].includes(happened))
  return {
    sentences: sentences.length, rules, withModel,
    calls: times.length, failed: given.filter(({ happened }) => happened === 'failed').length,
    suggested: { right: suggested.filter(({ happened, right }) => happened === right).length, wrong: suggested.filter(({ happened, right }) => happened !== right).length },
    medianMs: Math.round(times[times.length >> 1] ?? 0), slowestMs: Math.round(times.at(-1) ?? 0),
    inputTokens: usage.input, outputTokens: usage.output,
    usd: price ? Number(((usage.input * price[0] + usage.output * price[1]) / 1e6).toFixed(5)) : null, answers: given,
  }
}

type Casual = { text: string; expect?: Sentence['expect']; /** The report leaves a number out, so every answer has to be about this. */ about?: Partial<Disruption> }
const outcomes = ['ready', 'firstButton', 'laterButton', 'noAnswer', 'wrongAnswer', 'wrongAndReady', 'leftAlone', 'suggestedAnyway'] as const
const fits = (about: Partial<Disruption>, change: Disruption) => Object.entries(about).every(([name, value]) => (change as Record<string, unknown>)[name] === value)
/** What a person sees after a report in casual words: the right answer to tap, none, or only wrong ones. A trap should be left alone. */
export function judgeCasual({ expect, about }: Casual, reading: Reading): typeof outcomes[number] {
  if (expect === 'ask') return reading.status === 'confirm' ? 'wrongAndReady' : reading.choices?.length ? 'suggestedAnyway' : 'leftAlone'
  const right = (change: Disruption) => expect ? same(expect, change) : fits(about!, change)
  if (reading.status === 'confirm') return right(reading.change) ? 'ready' : 'wrongAndReady'
  if (!reading.choices?.length) return 'noAnswer'
  const place = reading.choices.findIndex(right)
  return place === 0 ? 'firstButton' : place > 0 ? 'laterButton' : 'wrongAnswer'
}
/** Casual reports: the model is asked in the same two ways as in the browser. */
export async function measureCasual(sentences: Casual[], { key, model }: Settings, upstream?: typeof fetch) {
  const handler = createIntakeHandler(() => ({ key, model, requestsPerMinute: Infinity }), upstream)
  const answers: { text: string; reply: unknown; rules: string; withModel: string; question: string }[] = []
  const times: number[] = []
  const usage = { input: 0, output: 0 }
  let failed = 0
  const queue = sentences.map((sentence, index) => ({ sentence, index }))
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      const { text } = item.sentence
      const alone = readReport(text, context)
      const kinds = openChanges(text, context).map(change => change.type)
      const lost = !kinds.length && needsSuggestion(text, context)
      let after: Reading = alone
      let said: unknown = null
      if (kinds.length || lost) {
        const start = performance.now()
        const response = await handler(new Request('http://localhost/api/intake', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(lost ? { message: text, suggest: true } : { message: text, kinds }),
        }))
        const body: unknown = await response.json()
        times.push(performance.now() - start)
        const reply = (lost ? suggestReplySchema : modelReplySchema).safeParse(body).data
        if (!response.ok || !reply) failed++
        usage.input += reply?.usage?.input_tokens ?? 0
        usage.output += reply?.usage?.output_tokens ?? 0
        said = reply && ('suggestion' in reply ? reply.suggestion : reply.happened)
        after = (lost ? askAfterSuggestion : askAfterModel)(text, context, body)?.result ?? alone
      }
      answers[item.index] = { text, reply: said, rules: judgeCasual(item.sentence, alone), withModel: judgeCasual(item.sentence, after), question: after.status === 'clarify' ? after.question : 'ready' }
    }
  }))
  const tally = (which: 'rules' | 'withModel') => Object.fromEntries(outcomes.map(name => [name, answers.filter(answer => answer[which] === name).length]))
  times.sort((a, b) => a - b)
  const price = prices[model]
  return {
    sentences: sentences.length, reports: sentences.filter(({ expect }) => expect !== 'ask').length, rules: tally('rules'), withModel: tally('withModel'), calls: times.length, failed,
    medianMs: Math.round(times[times.length >> 1] ?? 0), slowestMs: Math.round(times.at(-1) ?? 0), inputTokens: usage.input, outputTokens: usage.output,
    usd: price ? Number(((usage.input * price[0] + usage.output * price[1]) / 1e6).toFixed(5)) : null, answers,
  }
}

async function run() {
  const key = process.env.OPENAI_API_KEY?.trim()
  const model = process.env.OPENAI_MODEL?.trim() || defaultModel
  if (!key) {
    console.error('OPENAI_API_KEY is required. No requests were sent.')
    process.exitCode = 1
    return
  }
  const reader = hash([...['intake-numbers', 'intake-words', 'intake-open', 'intake', 'own-report', 'intake-suggest'].map(name => `src/engine/${name}.ts`), 'api/intake.ts'].map(path => readFileSync(at(path), 'utf8')).join('\n'))
  const heldOut = process.argv.includes('--held-out')
  const previous = existsSync(at(resultsPath)) ? read(resultsPath) : {}
  if (process.argv.includes('--casual')) {
    const { answers, ...numbers } = await measureCasual(read('bench/intake/casual-reports-held-out.json') as Casual[], { key, model })
    console.log('casual', JSON.stringify(numbers))
    for (const answer of answers) console.log(`  ${answer.rules} → ${answer.withModel}  ${answer.text}\n      ${answer.question}`)
    const record = { date: new Date().toISOString().slice(0, 10), model, reader, ...numbers, answers }
    // The first run on new sentences is kept for good. Later runs are recorded next to it.
    if (process.argv.includes('--record')) writeFileSync(at(resultsPath), `${JSON.stringify({ ...previous, casual: { firstRun: previous.casual?.firstRun ?? record, latest: record } }, null, 2)}\n`)
    if (numbers.failed || numbers.withModel.wrongAndReady) process.exitCode = 1
    return
  }
  if (heldOut && previous.heldOut) throw new Error('The held-out sentences had their one run. Write a new set to test the model again.')
  const names = heldOut ? ['open-reports-held-out'] : ['tuned', 'new-words', 'held-out', 'new-words-held-out']
  const results: Record<string, Awaited<ReturnType<typeof measure>>> = heldOut ? {} : { examples: await measure(Array.from({ length: 5 }, () => examples).flat(), { key, model }) }
  for (const name of names) results[name] = await measure(set(name), { key, model })
  const record = { [heldOut ? 'heldOut' : 'seen']: { date: new Date().toISOString().slice(0, 10), model, reader, ...results } }
  for (const [name, { answers, ...numbers }] of Object.entries(results)) {
    console.log(name, JSON.stringify(numbers))
    if (process.argv.includes('--answers')) for (const { text, happened, right } of answers) if (happened !== right) console.log(`  ${text} → ${happened}, right: ${right}`)
  }
  if (heldOut || process.argv.includes('--record')) writeFileSync(at(resultsPath), `${JSON.stringify({ ...previous, ...record }, null, 2)}\n`)
  if (Object.values(results).some(({ failed, withModel }) => failed || withModel.wrongAndApplicable)) process.exitCode = 1
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await run()
