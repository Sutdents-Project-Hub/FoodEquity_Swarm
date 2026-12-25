import { z } from 'zod'
import { normalize, numbersIn, shortName } from './intake-numbers.ts'
import { askWhether, messageSchema } from './intake.ts'
import type { IntakeContext, Reading } from './intake.ts'
import { leavesWords, openChanges, readReport, spoilsFood } from './own-report.ts'
import { disruptionSchema } from './model.ts'
import type { Disruption } from './model.ts'

/**
 * Help from a model with a report that leaves the rules without a single answer to tap, such as "Dave's truck conked out, he
 * drives number 3". The model says what happened, to which van or place, for how long and how many. Everything it says is
 * checked against the message here, and it only ever becomes a question with answers. Nothing is applied without two taps.
 */
export const suggestedKinds = ['breakdown', 'delay', 'closure', 'surge', 'donation'] as const satisfies Disruption['type'][]
/** What goes to the server: the message as typed. The list of sites never leaves the browser. */
export const suggestRequestSchema = z.object({ message: messageSchema, suggest: z.literal(true) }).strict()
export const suggestionSchema = z.object({
  happened: z.enum([...suggestedKinds, 'none']).describe('The one change the report states as a fact that holds now, or none.'),
  van: z.int().min(1).max(12).nullable().describe('The number of the van in the report. Null when no number is given.'),
  place: z.string().max(120).nullable().describe('For closure and surge: the name of the site, copied from the report. Null otherwise.'),
  minutes: z.int().min(1).max(480).nullable().describe('For breakdown, delay and closure: how long it lasts, in minutes. For donation: how long the food stays good. Null when not stated.'),
  count: z.int().min(1).max(5000).nullable().describe('For surge: how many more people. For donation: how many meals. Null when not stated.'),
}).strict()
export const suggestReplySchema = z.object({
  suggestion: suggestionSchema, model: z.string().min(1).max(96),
  usage: z.object({ input_tokens: z.int().nonnegative(), output_tokens: z.int().nonnegative() }).optional(),
}).strict()
export type Suggestion = z.infer<typeof suggestionSchema>

const han = /\p{Script=Han}/u
const timed = /hour|half|quarter|\bhrs?\b|小時|鐘頭|點鐘|半|刻/iu
const lasts = /\bmin(?:ute)?s?\b|\bhours?\b|分鐘|小時|鐘頭/iu
/** Words that many site names share. */
const common = new Set(['the', 'park', 'north', 'south', 'east', 'west', 'city', 'centre', 'center', 'village', 'heights', 'church', 'kitchen', 'school', 'community', 'food', 'bank', 'site', 'street', 'avenue', 'road'])
const wordsOf = (name: string): string[] => normalize(name).match(/[\p{Ll}\p{Lo}\d]+/gu) ?? []

/** The sites a place can mean: the ones with exactly that name, or else the ones that share a telling word with it. */
function sitesFor(place: string, message: string, sites: IntakeContext['sites']) {
  const [said, text] = [normalize(place).trim(), normalize(message)]
  if (!said || !text.includes(said)) return []
  const named = sites.filter(site => [site.name, shortName(site.name)].some(name => { const plain = normalize(name).trim(); return plain === said || said.includes(plain) }))
  if (named.length) return named
  const words = wordsOf(place).filter(word => word.length >= (han.test(word) ? 2 : 4) && !common.has(word))
  return sites.filter(site => words.some(word => han.test(word) ? normalize(site.name).includes(word) : wordsOf(site.name).includes(word)))
}

/** Whether a model is worth asking: the rules have a question without an answer to go with it, or guess past words they do not know. */
export function needsSuggestion(message: string, context: IntakeContext) {
  const rules = readReport(message, context)
  return rules.status === 'clarify' && (!rules.choices?.length || leavesWords(message, context)) && !spoilsFood(message) && !openChanges(message, context).length
}

/** The reading after a model's suggestion. What the rules offer stays next to it, unless the model only settles which van they mean. */
export function askAfterSuggestion(message: string, context: IntakeContext, reply: unknown): ReturnType<typeof suggested> {
  const asked = suggested(message, context, reply)
  const rules = readReport(message, context)
  if (!asked || rules.status === 'confirm' || !rules.choices?.length) return asked
  const { choices = [] } = asked.result
  const [first] = choices
  if (rules.choices.every(({ type }) => type === first.type)) {
    // "Van 2 or van 3 broke down" is for the person to settle.
    const numbers = numbersIn(message)
    if (choices.length > 1 || rules.choices.length > 1 && rules.choices.every(choice => !('vanId' in choice) || numbers.includes(Number(choice.vanId.slice(4))))) return undefined
    return asked
  }
  // The model knows what happened and asks how long. That question has its own answers.
  if (choices.length > 1) return asked
  const plain = (change: Disruption) => JSON.stringify(Object.entries(change).sort())
  const others = rules.choices.filter(choice => !choices.some(change => plain(change) === plain(choice)))
  return { ...asked, result: { ...asked.result, question: askWhether(first, context.sites, han.test(message)), choices: [...choices, ...others].slice(0, 5) } }
}

function suggested(message: string, context: IntakeContext, reply: unknown): { result: Reading & { status: 'clarify' }; model: string } | undefined {
  const { data } = suggestReplySchema.safeParse(reply)
  if (!data || data.suggestion.happened === 'none' || !needsSuggestion(message, context)) return undefined
  const { happened: type, place } = data.suggestion
  const chinese = han.test(message)
  const say = (english: string, translated: string) => chinese ? translated : english
  const numbers = numbersIn(message)
  // A number the message does not hold is not used, and the person is asked for it.
  const held = (value: number | null) => value !== null && numbers.includes(value) ? value : undefined
  const minutes = held(data.suggestion.minutes) ??
    (data.suggestion.minutes !== null && timed.test(message) && data.suggestion.minutes % 15 === 0 ? data.suggestion.minutes : undefined)
  const count = held(data.suggestion.count)
  const van = held(data.suggestion.van)
  const vans = van !== undefined && context.vans.some(({ id }) => id === `van-${van}`) ? [`van-${van}`] : van === undefined ? context.vans.map(({ id }) => id) : []
  const sites = place ? sitesFor(place, message, context.sites) : []
  const times = minutes === undefined ? undefined : [minutes]
  const answer = (question: string, choices: Disruption[]) => {
    const valid = choices.filter(change => disruptionSchema.safeParse(change).success)
    if (!valid.length || valid.length > 6) return undefined
    return { model: data.model, result: { status: 'clarify' as const, question: valid.length === 1 ? askWhether(valid[0], context.sites, chinese) : question, choices: valid } }
  }
  if (type === 'breakdown' || type === 'delay') {
    // "25 minutes, or an hour" states a time that nobody can settle but the person.
    if (type === 'breakdown' && !times && vans.length === 1 && lasts.test(message)) return answer(say(`How long will Van ${van} be out?`, `${van} 號車大約會停多久？`),
      [{ type, vanId: vans[0], minutes: 30 }, { type, vanId: vans[0], minutes: 60 }, { type, vanId: vans[0], minutes: 120 }, { type, vanId: vans[0] }])
    if (type === 'breakdown') return answer(say('Which van broke down?', '是哪一輛車故障？'), vans.map(vanId => ({ type, vanId, ...(minutes === undefined ? {} : { minutes }) })))
    if (times) return answer(say('Which van is late?', '是哪一輛車延誤？'), vans.map(vanId => ({ type, vanId, minutes: times[0] })))
    return vans.length === 1 ? answer(say(`How late will Van ${van} be?`, `${van} 號車大約會晚多久？`), [15, 30, 60].map(length => ({ type, vanId: vans[0], minutes: length }))) : undefined
  }
  const [site, ...others] = sites
  if (type === 'donation') {
    if (count === undefined) return undefined
    return answer(say(`${count} donated meals, ready to pick up now? How long do they stay good?`, `有 ${count} 份捐贈餐點，現在就能取餐嗎？可以放多久？`),
      (times ?? [60, 120, 240]).map(usableFor => ({ type, meals: count, readyIn: 0, usableFor })))
  }
  if (!site) return undefined
  const name = shortName(site.name)
  if (type === 'surge') return count === undefined ? undefined : answer(say(`Which site has ${count} more guests?`, `是哪一站多了 ${count} 人？`), sites.map(({ id }) => ({ type, siteId: id, added: count })))
  if (times) return answer(say('Which site does the closed road lead to?', '封閉的道路通往哪一站？'), sites.map(({ id }) => ({ type, siteId: id, minutes: times[0] })))
  return others.length ? undefined : answer(say(`How long will the road to ${name} be closed?`, `往 ${name} 的路大約會封多久？`), [30, 60, 120].map(length => ({ type, siteId: site.id, minutes: length })))
}
