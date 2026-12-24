import { normalize as readable } from './intake-numbers.ts'
import { isApproximate, matchesMessage, parseIntake } from './intake.ts'
import type { IntakeContext, Reading } from './intake.ts'
import type { Disruption } from './model.ts'

const han = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
/** Simplified characters that are common in site names, each followed by its traditional form. The reader knows the others. */
const pairs = [...'厨廚区區团團乐樂园園书書楼樓庙廟爱愛国國馆館']
const normalize = (text: string) => [...readable(text)].map(character => {
  const at = pairs.indexOf(character)
  return at >= 0 && at % 2 === 0 ? pairs[at + 1] : character
}).join('')
/** The reader looks for names between spaces, in plain letters. These names need help. */
const needsHelp = (name: string) => han.test(name) || name.includes('·') || normalize(name) !== name.toLowerCase()
/** In "Annex多了20人" the reader sees one long word. */
const touchesChinese = (name: string, text: string) => {
  const at = text.indexOf(name)
  return at >= 0 && (han.test(text[at - 1] ?? '') || han.test(text[at + name.length] ?? ''))
}
const standIn = (index: number) => `zq${String.fromCharCode(97 + Math.floor(index / 26), 97 + index % 26)}`

type Swapped = { message: string; context: IntakeContext; restore: (text: string) => string }

/** Replaces the parts of a message that `find` gives with a word the reader can see, and tells it the site has that name. */
function swap(message: string, context: IntakeContext, find: (name: string, text: string) => string | undefined): Swapped {
  let text = normalize(message)
  const used: { token: string; name: string }[] = []
  const sites = context.sites.map((site, index) => ({ site, index })).sort((a, b) => b.site.name.length - a.site.name.length)
    .map(({ site, index }) => {
      const name = normalize(site.name).trim()
      const part = needsHelp(site.name) || touchesChinese(name, text) ? find(name, text) : undefined
      if (!part) return { site, index }
      const token = standIn(index)
      used.push({ token, name: site.name })
      text = text.replaceAll(part, ` ${token} `)
      return { site: { ...site, name: token }, index }
    }).sort((a, b) => a.index - b.index).map(({ site }) => site)
  return {
    message: used.length ? text : message, context: { ...context, sites },
    restore: question => used.reduce((all, { token, name }) => all.replace(new RegExp(` ?${token} ?`, 'gu'), found =>
      // Chinese runs on without spaces.
      han.test(all) && han.test(name) ? name : found.replace(token, name)), question),
  }
}

const whole = (name: string, text: string) => name && text.includes(name) ? name : undefined

/** The longest run of at least two characters the message shares with a name, such as 教會 for 教會廚房. */
function shared(name: string, text: string) {
  for (let length = name.length - 1; length >= 2; length--) {
    for (let start = 0; start + length <= name.length; start++) {
      const part = name.slice(start, start + length)
      if (han.test(part) && !/\s/u.test(part) && text.includes(part)) return part
    }
  }
  return undefined
}

/** `parseIntake` for a list with any site names. Names it can already find are read exactly as before. */
export function readReport(message: string, context: IntakeContext): Reading {
  const named = swap(message, context, whole)
  const reading = parseIntake(named.message, named.context)
  if (reading.status === 'confirm') return reading
  const answer: Reading = { ...reading, question: named.restore(reading.question) }
  if (named.message !== message || !han.test(message)) return answer
  // Part of a name is a good guess and never more than a question.
  const best = Math.max(0, ...context.sites.map(site => needsHelp(site.name) ? shared(normalize(site.name), normalize(message))?.length ?? 0 : 0))
  const guess = swap(message, { ...context, sites: context.sites.filter(site => needsHelp(site.name) && shared(normalize(site.name), normalize(message))?.length === best) }, shared)
  const [site, ...others] = guess.context.sites
  if (!site || others.length) return answer
  const second = parseIntake(guess.message, { ...context, sites: context.sites.map(item => item.id === site.id ? site : item) })
  if (second.status === 'clarify') return { ...second, question: guess.restore(second.question) }
  const { name } = context.sites.find(item => item.id === site.id)!
  return { status: 'clarify', question: `是指「${name}」嗎？`, choices: [second.change] }
}

/** The server's check of a change a model proposed, for the same names. */
export function supportsChange(message: string, change: Disruption, context: IntakeContext) {
  const named = swap(message, context, whole)
  return matchesMessage(named.message, change, named.context)
}
export function isRough(message: string, context: IntakeContext) {
  const named = swap(message, context, whole)
  return isApproximate(named.message, named.context)
}
