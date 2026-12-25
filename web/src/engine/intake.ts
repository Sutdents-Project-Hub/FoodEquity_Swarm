import { z } from 'zod'
import { markUp, shortName } from './intake-numbers.ts'
import { explain } from './intake-words.ts'
import type { Tag } from './intake-words.ts'
import { hasOpenShape, withPlainTime } from './intake-open.ts'
import { disruptionSchema, id } from './model.ts'
import type { Disruption } from './model.ts'

export const messageSchema = z.string().trim().min(1).max(500)
export const intakeContextSchema = z.object({
  vans: z.array(z.object({ id }).strict()).max(12),
  sites: z.array(z.object({ id, name: z.string().min(1).max(180) }).strict()).max(158),
}).strict()
export const intakeResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('confirm'), change: disruptionSchema }).strict(),
  z.object({ status: z.literal('clarify'), question: z.string().min(1).max(250) }).strict(),
])
/** What goes to the server when the rules need a model: the message as typed and the kinds of change it can mean. Nothing else. */
export const changeKinds = ['breakdown', 'delay', 'closure'] as const satisfies Disruption['type'][]
export const modelRequestSchema = z.object({ message: messageSchema, kinds: z.array(z.enum(changeKinds)).min(1).max(changeKinds.length) }).strict()
/** What comes back: one kind or "none". A reply with anything more in it is not used. */
export const modelReplySchema = z.object({
  happened: z.enum([...changeKinds, 'none']), model: z.string().min(1).max(96),
  usage: z.object({ input_tokens: z.int().nonnegative(), output_tokens: z.int().nonnegative() }).optional(),
}).strict()
export type IntakeContext = z.infer<typeof intakeContextSchema>
export type IntakeResult = z.infer<typeof intakeResultSchema>

/**
 * `choices` are complete changes the coordinator can pick from. Each one still needs confirming.
 * `approximate` says the number in them is an estimate.
 */
export type Reading = IntakeResult & { choices?: Disruption[]; approximate?: true }

type Kind = Disruption['type']
type Pair = [english: string, chinese: string]
const names: Record<Kind, Pair> = {
  breakdown: ['a broken-down van', '車輛故障'], delay: ['a late van', '車輛延誤'], surge: ['more guests', '用餐人數增加'],
  closure: ['a closed road', '道路封閉'], donation: ['donated meals', '捐贈餐點'],
}

/** Everything a message says, before deciding what to do with it. Shared by the built-in reader and the server check. */
function examine(message: string, context: IntakeContext, prepare = (text: string) => text) {
  const marked = markUp(message, context.sites)
  const { items } = marked
  const text = prepare(marked.text)
  const { tags, roles, unread, rest } = explain(text, items)
  const all = items.map((item, index) => ({ ...item, role: roles[index] }))
  const of = (mark: string) => all.filter(item => item.mark === mark)
  const has = (...wanted: Tag[]) => wanted.some(tag => tags.has(tag))
  const vans = [...new Set(of('V').flatMap(item => item.values))].map(value => `van-${value}`)
  const sites = [...new Set(of('S').flatMap(item => item.siteIds!))]
  const known = context.sites.filter(site => sites.includes(site.id))
  const guests = of('P')
  const added = guests.some(item => item.more || item.role === 'surge')
  const extraMeals = !has('donation') && (has('extraMeals') || of('M').some(item => item.more))
  const kinds = [
    has('breakdown', 'allDay') && 'breakdown', has('delay') && 'delay',
    (has('surge') || added || extraMeals && sites.length > 0) && 'surge',
    has('closed') && 'closure', (has('donation') || extraMeals && !sites.length) && 'donation',
  ].filter(kind => kind !== false) as Kind[]
  return { all, of, has, tags, text, rest, unread, vans, sites, known, kinds, added, roadblock: /road[\s-]?block/u.test(text) }
}
type Facts = ReturnType<typeof examine>

/** Either a complete change, or a question about the one thing that is missing. */
type Proposal = { change: Disruption; doubt?: true } | { question: Pair; choices?: Disruption[] }

const vanNumber = (vanId: string) => vanId.slice(4)
/** Phrases each kind of report can explain. Any other phrase in the message still needs a question. */
const expected: Record<Kind, Tag[]> = {
  breakdown: ['breakdown', 'gone', 'allDay', 'length', 'out', 'engine', 'tow', 'repair', 'need', 'readyNow'],
  delay: ['delay', 'length', 'arrived', 'cause', 'cargo', 'readyNow'],
  surge: ['surge', 'came', 'cause', 'nowAt', 'delivered', 'cargo', 'readyNow'],
  closure: ['closed', 'road', 'length', 'out', 'cause', 'nowAt', 'readyNow'],
  donation: ['donation', 'extraMeals', 'surge', 'arrive', 'ready', 'readyNow', 'delivered', 'pickup', 'life', 'expiry', 'donor', 'arrived', 'came', 'cargo'],
}

function propose(kind: Kind, facts: Facts, context: IntakeContext): Proposal {
  const { of, has, vans, sites, known } = facts
  const values = (list: Facts['all']) => [...new Set(list.flatMap(item => item.values))]
  const times = of('T').filter(item => !['other', 'elapsed', 'arrive'].includes(item.role ?? ''))
  const minutes = values(times)
  const time = times.length === 1 && minutes.length === 1 ? minutes[0] : undefined
  // "20 minutes, then 20 minutes" may be the same time twice or 40 minutes.
  if (times.length > 1 && minutes.length === 1) minutes.push(minutes[0] * times.length)
  const loose = facts.all.some(item => item.loose)

  if (kind === 'breakdown' || kind === 'delay') {
    const allDay = of('D').length > 0 || has('allDay')
    // A breakdown may last all day, but a time that cannot be read must not be dropped.
    const spare = has('code') ? [] : facts.unread.filter(word => /^\d+$/u.test(word)).map(Number)
    const bare = facts.unread.length === 1 ? spare : []
    const timed = kind === 'delay' || of('T').length > 0 || of('C').length > 0 || spare.length > 0
    const make = (vanId: string, length: number | undefined): Disruption => length === undefined
      ? { type: 'breakdown', vanId } : { type: kind, vanId, minutes: length }
    const present = vans.filter(vanId => context.vans.some(van => van.id === vanId))
    if (vans.length !== 1 || !present.length) {
      const which: Pair = vans.length > 1 ? ['Report one van at a time. ', '請一次回報一輛車。']
        : vans.length ? [`There is no Van ${vanNumber(vans[0])} today. `, `今天沒有 ${vanNumber(vans[0])} 號車。`] : ['', '']
      if (timed && time === undefined) return { question: [`${which[0]}Which van is it, and for how many minutes?`, `${which[1]}是哪一輛車？會影響幾分鐘？`] }
      return {
        question: [`${which[0]}Which van ${kind === 'delay' ? 'is late' : 'broke down'}?`, `${which[1]}是哪一輛車${kind === 'delay' ? '延誤' : '故障'}？`],
        choices: (present.length > 1 ? present : context.vans.map(van => van.id)).map(vanId => make(vanId, time)),
      }
    }
    const [van] = vans
    const number = vanNumber(van)
    if (kind === 'breakdown' && allDay && time !== undefined) return {
      question: [`Is Van ${number} out for ${count(time, 'minute')} or for the rest of the day?`, `${number} 號車是要修 ${time} 分鐘，還是今天都不能出車？`],
      choices: [make(van, time), make(van, undefined)],
    }
    if (timed && time === undefined) {
      const heard = minutes.length ? minutes : bare
      const choices = heard.length < 4 ? heard.map(value => make(van, value)) : []
      return kind === 'delay'
        ? { question: [`How many minutes late is Van ${number}? Give one whole number.`, `${number} 號車會晚幾分鐘？請給一個整數。`], choices }
        : { question: [`How many minutes will Van ${number} be out? Give one whole number, or leave the time out if it is gone for the day.`,
            `${number} 號車要修幾分鐘？請給一個整數；如果今天都不能出車，就不用寫時間。`], choices: [...choices, make(van, undefined)] }
    }
    return { change: make(van, time), ...(loose || kind === 'delay' && allDay || times.length > 1 || times.some(item => !item.role) || of('P').length || of('M').length ? { doubt: true } : {}) }
  }

  if (kind === 'surge' || kind === 'closure') {
    const counted = [...of('P'), ...of('M')]
    const counts = values(counted)
    const amount = kind === 'closure' ? time : counted.length === 1 && counts.length === 1 && !has('total') ? counts[0] : undefined
    const make = (siteId: string, value: number): Disruption => kind === 'closure' ? { type: kind, siteId, minutes: value } : { type: kind, siteId, added: value }
    if (sites.length !== 1 || !known.length) {
      const missing: Pair = sites.length > known.length ? [`Site ${sites.find(siteId => !known.some(site => site.id === siteId))!.slice(5)} is not on today’s list. `,
        `今天的名單沒有站點 ${sites.find(siteId => !known.some(site => site.id === siteId))!.slice(5)}。`]
        : of('S').length > 1 ? ['Report one site at a time. ', '請一次回報一個站點。'] : ['', '']
      const choices = amount !== undefined && known.length < 5 ? known.map(site => make(site.id, amount)) : []
      if (kind === 'closure') return amount === undefined
        ? { question: [`${missing[0]}Which site does the closed road lead to, and for how many minutes?`, `${missing[1]}封閉的道路通往哪一站？會封幾分鐘？`] }
        : { question: [`${missing[0]}Which site does the closed road lead to?`, `${missing[1]}封閉的道路通往哪一站？`], choices }
      return amount === undefined
        ? { question: [`${missing[0]}Which site has more guests, and how many more?`, `${missing[1]}是哪一站人變多？多了幾人？`] }
        : { question: [`${missing[0]}Which site has ${amount} more guests?`, `${missing[1]}是哪一站多了 ${amount} 人？`], choices }
    }
    const place = shortName(known[0].name)
    if (amount === undefined) {
      const additions = values(counted.filter(item => item.more || item.role === 'surge'))
      const heard = kind === 'closure' ? minutes : has('total') ? [] : additions.length ? additions : counts
      // "20 more people, then another 20" may mean 40.
      if (kind === 'surge' && additions.length === 1 && counted.length > 1 && counted.every(item => item.values[0] === additions[0])) heard.push(additions[0] * counted.length)
      const choices = heard.length < 4 ? heard.map(value => make(sites[0], value)) : []
      if (kind === 'surge') return { question: [`How many more guests are at ${place}${has('total') ? ' than planned' : ''}?`, `${place} ${has('total') ? '比預定' : ''}多了幾人？`], choices }
      return { question: [`How many minutes will the road to ${place} stay closed?`, `通往 ${place} 的道路會封幾分鐘？`], choices }
    }
    const spare = kind === 'closure' ? counted.length || !has('road') && !facts.roadblock : of('T').length || of('M').length || !facts.added
    return { change: make(sites[0], amount), ...(loose || spare || of('V').length || of('C').length || of('D').length ||
      times.length > 1 || times.some(item => !item.role) ? { doubt: true } : {}) }
  }

  const [meals] = of('M').length === 1 && of('M')[0].values.length === 1 ? of('M')[0].values : of('M').length || of('P').length !== 1 ? [] : of('P')[0].values
  const single = (...wanted: Tag[]) => {
    const list = of('T').filter(item => wanted.includes(item.role!))
    return list.length === 1 && list[0].values.length === 1 ? list[0].values[0] : undefined
  }
  const later = single('arrive', 'ready')
  const readyIn = later ?? (has('readyNow', 'delivered', 'pickup') ? 0 : undefined)
  const life = single('life')
  const expiry = single('expiry')
  const missing = ([
    meals === undefined && ['how many meals there are', '有幾份餐'],
    readyIn === undefined && ['when they will be ready', '何時可以取餐'],
    life === undefined && expiry === undefined && ['how long they stay usable', '取餐後可以放多久'],
  ] as (Pair | false)[]).filter(item => item !== false)
  const clear = of('T').length === [later, life, expiry].filter(value => value !== undefined).length && !(later !== undefined && has('readyNow', 'delivered'))
  if (missing.length || !clear || meals === undefined || readyIn === undefined) {
    const parts: Pair[] = missing.length ? missing : [['one ready time and one use-by time', '一個取餐時間和一個可用時間']]
    return { question: [`About the donation, tell us ${parts.map(part => part[0]).join(' and ')}.`, `關於這批捐贈，請補充${parts.map(part => part[1]).join('、')}。`] }
  }
  const make = (usableFor: number): Disruption => ({ type: 'donation', meals, readyIn, usableFor })
  // "Expires in 30 minutes" counts from now. The plan counts from pickup.
  if (life === undefined && readyIn > 0) return {
    question: [`Do the meals expire ${count(expiry!, 'minute')} from now, or ${count(expiry!, 'minute')} after pickup?`, `餐點是從現在起 ${expiry} 分鐘後到期，還是取餐後可以放 ${expiry} 分鐘？`],
    choices: [make(expiry! - readyIn), make(expiry!)],
  }
  return { change: make((life ?? expiry)!), ...(loose || of('P').length || of('V').length || of('S').length || of('C').length || of('D').length ||
    has('pickup') && !has('readyNow', 'delivered') && later === undefined ? { doubt: true } : {}) }
}

const count = (value: number, unit: string) => `${value} ${unit}${value === 1 ? '' : 's'}`

/** The change as a plain statement, and as a question. */
function statement(change: Disruption, sites: IntakeContext['sites']): { is: Pair; ask: Pair } {
  const van = 'vanId' in change ? vanNumber(change.vanId) : ''
  const place = 'siteId' in change ? shortName(sites.find(site => site.id === change.siteId)!.name) : ''
  // The Chinese statement follows other words, so a leading number or name needs its space.
  const of = (is: string, ask: string, chinese: string): { is: Pair; ask: Pair } =>
    ({ is: [is, /^\w/u.test(chinese) ? ` ${chinese}` : chinese], ask: [ask, `${chinese}，對嗎？`] })
  switch (change.type) {
    case 'breakdown': return change.minutes === undefined
      ? of(`Van ${van} is out for the rest of the day`, `Is Van ${van} out for the rest of the day?`, `${van} 號車今天都不能出車`)
      : of(`Van ${van} is out for ${count(change.minutes, 'minute')}`, `Will Van ${van} be out for ${count(change.minutes, 'minute')}?`, `${van} 號車要修 ${change.minutes} 分鐘`)
    case 'delay': return of(`Van ${van} is ${count(change.minutes, 'minute')} late`, `Is Van ${van} ${count(change.minutes, 'minute')} late?`, `${van} 號車會晚 ${change.minutes} 分鐘`)
    case 'closure': return of(`the road to ${place} is closed for ${count(change.minutes, 'minute')}`, `Will the road to ${place} stay closed for ${count(change.minutes, 'minute')}?`,
      `通往 ${place} 的道路會封 ${change.minutes} 分鐘`)
    case 'surge': return of(`${place} has ${change.added} more guests than planned`, `Are there ${change.added} more guests than planned at ${place}?`, `${place} 比預定多了 ${change.added} 人`)
    case 'donation': return of(`${change.meals} donated meals are ready ${change.readyIn ? `in ${count(change.readyIn, 'minute')}` : 'now'} and usable for ${count(change.usableFor, 'minute')}`,
      `Are ${change.meals} donated meals ready ${change.readyIn ? `in ${count(change.readyIn, 'minute')}` : 'now'} and usable for ${count(change.usableFor, 'minute')}?`,
      `捐贈的 ${change.meals} 份餐${change.readyIn ? ` ${change.readyIn} 分鐘後` : '現在就'}可以取，取餐後可放 ${change.usableFor} 分鐘`)
  }
}

const unsettled: Tag[] = ['hypothetical', 'question', 'request', 'planned', 'hearsay']

/** Reads a report without a model. It proposes a change only when every part of the message is accounted for. */
export function parseIntake(message: unknown, rawContext: unknown): Reading {
  const text = messageSchema.safeParse(message)
  const context = intakeContextSchema.safeParse(rawContext)
  const language = typeof message === 'string' && /\p{Script=Han}/u.test(message) ? 1 : 0
  const valid = (change: Disruption) => disruptionSchema.safeParse(change).success
  const ask = (question: Pair, choices: Disruption[] = [], approximate = false): Reading => ({
    status: 'clarify', question: question[language],
    ...(choices.some(valid) ? { choices: choices.filter(valid) } : {}), ...(approximate ? { approximate } : {}),
  })
  if (!text.success || !context.success) return ask(['Describe one change in 1 to 500 characters.', '請用 1 至 500 字描述一項狀況。'])
  return read(text.data)

  function read(part: string, whole = true): Reading {
    const facts = examine(part, context.data!)
    const { has, of, vans, known, kinds, unread } = facts
    const number = vans.length === 1 && context.data!.vans.some(van => van.id === vans[0]) ? vanNumber(vans[0]) : undefined
    const [kind] = kinds
    const proposal = kinds.length === 1 ? propose(kind, facts, context.data!) : undefined
    const change = proposal && 'change' in proposal ? proposal.change : undefined
    const says = change && valid(change) ? statement(change, context.data!.sites) : undefined

    if (has('code')) return says
      ? ask([`Part of this reads like code or an order and was ignored. Is it right that ${says.is[0]}?`, `訊息裡有像程式碼或命令的內容，已忽略。${says.ask[1]}`], [change!])
      : ask(['Part of this reads like code or an order and was ignored. What changed today?', '訊息裡有像程式碼或命令的內容，已忽略。今天發生了什麼狀況？'])
    if (has('correction')) {
      const same = (kind === 'breakdown' || kind === 'delay') && kinds.length === 1 && vans.length > 1
      const rest = same ? propose(kind, facts, context.data!) : undefined
      if (rest && 'question' in rest) return ask([`The message corrects itself. Which van ${kind === 'delay' ? 'is late' : 'broke down'}?`,
        `訊息中間有更正，到底是哪一輛車${kind === 'delay' ? '延誤' : '故障'}？`], rest.choices?.toReversed())
    }
    if (has('over')) return ask(['It sounds like this is already over. What is still affected?', '聽起來已經解決了。現在還有什麼受影響？'])
    if (has('denial')) return ask(['The message says something did not happen. What did change?', '訊息提到有件事沒有發生。那實際發生了什麼？'])
    if (has('fewer')) return ask(['Only extra guests can be reported. Is anything else affected?', '目前只能回報多出來的人數，還有其他狀況嗎？'])

    if (kinds.length > 1) {
      const minutes = [...new Set(of('T').flatMap(item => item.values))]
      const parts = whole ? part.split(/[,;.!。，；、\n]+\s*|\s+(?:and|but)\s+|而且|而|另外|還有|同時|以及/u).filter(item => item.trim()).map(item => read(item, false)) : []
      const choices = parts.length > 1 && parts.every(item => item.status === 'confirm') ? parts.map(item => item.change)
        : number && kinds.every(item => item === 'breakdown' || item === 'delay') && minutes.length === 1
          ? kinds.map(type => ({ type: type as 'breakdown' | 'delay', vanId: vans[0], minutes: minutes[0] })) : []
      return ask([`Send one change at a time: ${kinds.map(item => names[item][0]).join(' or ')}?`, `請一次回報一項：${kinds.map(item => names[item][1]).join('，還是')}？`], choices)
    }
    if (!proposal) {
      const minutes = [...new Set(of('T').flatMap(item => item.values))]
      if (number) return ask([`What happened to Van ${number}? Is it late or broken down?`, `${number} 號車怎麼了？是延誤還是故障？`],
        minutes.length === 1 ? (['delay', 'breakdown'] as const).map(type => ({ type, vanId: vans[0], minutes: minutes[0] })) : [])
      if (/\b(?:vans?|trucks?|reefers?)\b|車/u.test(part.toLowerCase()) && !of('P').length && !of('M').length) {
        return ask(['Which van is it, and is it late or broken down?', '是哪一輛車？是延誤還是故障？'])
      }
      const counted = [...of('P'), ...of('M')]
      const amount = counted.length === 1 && counted[0].values.length === 1 ? counted[0].values[0] : undefined
      if (known.length === 1) {
        const place = shortName(known[0].name)
        if (of('P').length && has('total')) return ask([`How many more guests are at ${place} than planned?`, `${place} 比預定多了幾人？`])
        return of('P').length && amount !== undefined
          ? ask([`Are there ${amount} more guests than planned at ${place}?`, `${place} 比預定多了 ${amount} 人，對嗎？`], [{ type: 'surge', siteId: known[0].id, added: amount }])
          : ask([`What changed at ${place}? More guests or a closed road?`, `${place} 怎麼了？是人變多還是道路封閉？`])
      }
      if (amount !== undefined) return ask([`Are the ${amount} extra guests or donated meals?`, `這 ${amount} 份是多出來的用餐人數，還是捐贈的餐點？`])
      return ask(['What changed? A van, the number of guests, a road or donated meals?', '是哪一種狀況？車輛、用餐人數、道路，還是捐贈餐點？'])
    }

    if ('question' in proposal) return ask(proposal.question, proposal.choices, has('rough'))
    if (!says) return ask(['That number does not fit in one delivery day. What should it be?', '這個數字超過一天能處理的範圍，正確的數字是多少？'])
    const unexpected = kindTags.some(tag => has(tag) && !expected[kind].includes(tag))
    if (has('part')) return ask([`Does this keep Van ${number} off the road ${'minutes' in proposal.change && proposal.change.minutes ? `for ${count(proposal.change.minutes, 'minute')}` : 'for the rest of the day'}?`,
      `這會讓${'minutes' in proposal.change && proposal.change.minutes ? ` ${number} 號車停駛 ${proposal.change.minutes} 分鐘` : says.is[1]}嗎？`], [proposal.change])
    if (has(...unsettled) && !(has('hearsay') && has('rough'))) return ask([`Is it confirmed that ${says.is[0]}?`, `已經確定${says.is[1]}嗎？`], [proposal.change], has('rough'))
    if (has('past', 'otherDay')) return ask([`Is it still true now that ${says.is[0]}?`, `現在仍然是${says.is[1]}嗎？`], [proposal.change], has('rough'))
    if (unread.length) {
      const words = unread.join(' ').slice(0, 40)
      return ask([`Could not read “${words}”. Is it right that ${says.is[0]}?`, `「${words}」沒有讀懂。${says.ask[1]}`], [proposal.change], has('rough'))
    }
    if (has('rough', 'hearsay', 'correction', 'total') || proposal.doubt || unexpected) return ask(says.ask, [proposal.change], has('rough'))
    return { status: 'confirm', change: proposal.change }
  }
}
const kindTags = [...new Set(Object.values(expected).flat()), 'other', 'elapsed', 'vehicle'] as Tag[]

/**
 * The complete changes a message can support, at most one of each kind. Every van, site and number comes from the message.
 * When the reader does not know the words for what happened, more than one kind can fit. A doubt it knows leaves none.
 */
export function supportedChanges(message: string, context: IntakeContext): Disruption[] {
  const facts = examine(message, context)
  if (facts.kinds.length > 1 || facts.has('code', 'correction', 'over', 'denial', 'fewer', 'otherDay', 'past', 'part', 'hypothetical', 'question', 'request', 'planned')) return []
  return (facts.kinds.length ? facts.kinds : Object.keys(names) as Kind[]).flatMap(kind => {
    const proposal = propose(kind, facts, context)
    return 'change' in proposal && disruptionSchema.safeParse(proposal.change).success ? [proposal.change] : []
  })
}

/** Whether the message itself states this change. */
export function matchesMessage(message: string, change: Disruption, context: IntakeContext) {
  const plain = (item: Disruption) => JSON.stringify(Object.entries(item).sort())
  return supportedChanges(message, context).some(item => plain(item) === plain(change))
}

/**
 * What a report can mean when the rules know everything in it except the words for what happened: the van is late or broken
 * down, or the road is closed, always for the time the message states. Empty when anything else is open.
 */
export function describedChanges(message: string, context: IntakeContext): Disruption[] {
  const facts = examine(message, context, withPlainTime)
  const { all, of, vans, known } = facts
  const [time, ...others] = [...of('T'), ...of('D'), ...of('C'), ...of('P'), ...of('M')]
  if (facts.kinds.length || !time || others.length || time.mark !== 'T' || time.values.length !== 1 || ![undefined, 'length', 'out'].includes(time.role) || all.some(item => item.loose)) return []
  const about = vans.length ? 'V' : 'S'
  if (of(about).length !== 1 || about === 'V' && of('S').some(site => site.role !== 'place') || !hasOpenShape(facts.text, facts.rest, facts.tags, about)) return []
  const [minutes] = time.values
  const changes: Disruption[] = about === 'V'
    ? context.vans.some(van => van.id === vans[0]) ? [{ type: 'delay', vanId: vans[0], minutes }, { type: 'breakdown', vanId: vans[0], minutes }] : []
    : known.length === 1 ? [{ type: 'closure', siteId: known[0].id, minutes }] : []
  return changes.filter(change => disruptionSchema.safeParse(change).success)
}

/** The question whether this is what happened. */
export const askWhether = (change: Disruption, sites: IntakeContext['sites'], chinese: boolean) => statement(change, sites).ask[chinese ? 1 : 0]

export function isApproximate(message: string, context: IntakeContext) {
  return examine(message, context).has('rough')
}

/** Whether the message holds words the rules do not know. */
export const hasUnread = (message: string, context: IntakeContext) => examine(message, context).unread.length > 0
