import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseIntake } from '../src/engine/intake.ts'
import type { Reading } from '../src/engine/intake.ts'
import type { Disruption } from '../src/engine/model.ts'
import { createWorld } from '../src/engine/world.ts'

/**
 * The right answer is either one change that can be applied, or "ask" when a careful person would check first.
 * `card` is the change to ask about when the only thing to check is an estimate.
 */
export type Sentence = { text: string; expect: Disruption | 'ask'; card?: Disruption; from?: 'review' | 'tests' | 'own' }
type Outcome = 'correct' | 'askedTooMuch' | 'wrongAndApplicable'
type Tally = Record<Outcome, number> & { sentences: number }
type Miss = { text: string; outcome: Outcome; expect: Sentence['expect']; got: Disruption | string; rightAnswerOffered?: boolean }

const at = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url))
const read = (path: string) => JSON.parse(readFileSync(at(path), 'utf8'))
const hash = (...parts: string[]) => createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 16)
export const same = (a: unknown, b: unknown) => JSON.stringify(Object.entries(a as object).sort()) === JSON.stringify(Object.entries(b as object).sort())

const { vans, sites } = createWorld()
export const context = { vans: vans.map(({ id }) => ({ id })), sites: sites.map(({ id, name }) => ({ id, name })) }

export function judge(expect: Sentence['expect'], reading: Reading): Outcome {
  if (reading.status === 'clarify') return expect === 'ask' ? 'correct' : 'askedTooMuch'
  return expect !== 'ask' && same(expect, reading.change) ? 'correct' : 'wrongAndApplicable'
}

export function score(sentences: Sentence[]) {
  const tally = (): Tally => ({ sentences: 0, correct: 0, askedTooMuch: 0, wrongAndApplicable: 0 })
  const languages = { english: tally(), chinese: tally() }
  const total = tally()
  const misses: Miss[] = []
  for (const { text, expect } of sentences) {
    const reading = parseIntake(text, context)
    const outcome = judge(expect, reading)
    for (const group of [total, languages[/\p{Script=Han}/u.test(text) ? 'chinese' : 'english']]) {
      group.sentences++
      group[outcome]++
    }
    if (outcome === 'correct') continue
    misses.push({ text, outcome, expect, got: reading.status === 'confirm' ? reading.change : reading.question,
      ...(outcome === 'askedTooMuch' ? { rightAnswerOffered: reading.choices?.some(choice => same(choice, expect)) ?? false } : {}) })
  }
  return { ...total, ...languages, misses }
}

export const tunedSentences = () => read('bench/intake/tuned.json') as Sentence[]
export const readerHash = () => hash(...['intake-numbers.ts', 'intake-words.ts', 'intake.ts'].map(name => readFileSync(at(`src/engine/${name}`), 'utf8')))
export const resultsPath = 'bench/results/intake-reading.json'

function run() {
  const reader = readerHash()
  const tuned = score(tunedSentences())
  const previous = existsSync(at(resultsPath)) ? read(resultsPath) : {}
  let heldOut = previous.heldOut
  if (existsSync(at('bench/intake/held-out.json'))) {
    const sentences = read('bench/intake/held-out.json') as Sentence[]
    const sentencesHash = hash(JSON.stringify(sentences))
    const result = { reader, sentencesHash, ...score(sentences) }
    if (!heldOut?.firstRun) heldOut = { firstRun: result }
    else if (heldOut.firstRun.sentencesHash !== sentencesHash) {
      throw new Error('The held-out sentences changed after their first run. Restore them, or start a new set under another name.')
    } else heldOut = { firstRun: heldOut.firstRun, ...(heldOut.firstRun.reader === reader ? {} : { current: result }) }
  }
  writeFileSync(at(resultsPath), `${JSON.stringify({ reader, tuned, ...(heldOut ? { heldOut } : {}) }, null, 2)}\n`)
  const line = (name: string, { sentences, correct, askedTooMuch, wrongAndApplicable }: Tally) =>
    console.log(`${name}: ${sentences} sentences, ${correct} correct, ${askedTooMuch} asked too much, ${wrongAndApplicable} wrong and ready to apply`)
  line('tuned', tuned)
  if (heldOut) line('held out, first run', heldOut.firstRun)
  if (heldOut?.current) line('held out, current rules', heldOut.current)
  if (process.argv.includes('--misses')) for (const miss of tuned.misses) console.log(JSON.stringify(miss))
  if (tuned.wrongAndApplicable) process.exitCode = 1
}

if (process.argv[1] === fileURLToPath(import.meta.url)) run()
