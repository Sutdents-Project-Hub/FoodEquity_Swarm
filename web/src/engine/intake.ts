import { z } from 'zod'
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
export type IntakeContext = z.infer<typeof intakeContextSchema>
export type IntakeResult = z.infer<typeof intakeResultSchema>
const numbered = '(?:[0-9]+|[零〇一二兩两三四五六七八九十百千]+)'
const literalDigits: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
}
const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }

function numberOf(value: string) {
  if (/^[0-9]+$/.test(value)) return Number(value)
  if (![...value].some(character => character in units)) {
    return Number([...value].map(character => literalDigits[character]).join(''))
  }
  let count = 0
  let digit: number | undefined
  let previousUnit = Infinity
  for (const character of value) {
    if (character in units) {
      const unit = units[character]
      if (unit >= previousUnit) return NaN
      count += (digit ?? 1) * unit
      previousUnit = unit
      digit = undefined
    } else {
      if (digit) return NaN
      digit = literalDigits[character]
    }
  }
  return count + (digit ?? 0)
}

export function isKnownDisruption(change: Disruption, context: IntakeContext) {
  return (!('vanId' in change) || context.vans.some(van => van.id === change.vanId)) &&
    (!('siteId' in change) || context.sites.some(site => site.id === change.siteId))
}

const small = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const words = [...small, ...tens.slice(2)].join('|')
const english = `(?:${tens.slice(2).join('|')})(?:[- ](?:${small.slice(1, 10).join('|')}))?|(?:${words})`
const spoken = `(?:${numbered}|${english})`
const ordinals = ['first', 'second', 'third', 'fourth', 'fifth']

function spokenNumber(text: string) {
  const parts = text.split(/[- ]/)
  const base = tens.indexOf(parts[0])
  return base >= 2 ? base * 10 + (parts[1] ? small.indexOf(parts[1]) : 0)
    : small.includes(text) ? small.indexOf(text) : numberOf(text)
}

const terms = {
  breakdown: /\b(?:broke down|broken(?: down)?|breakdown|disabled|breaks down|died|dead|(?:won't|can't) (?:start|move|run)|not (?:moving|starting)|conked out|toast|out of service|off the road)\b|故障|拋錨|抛锚|壞了|坏了|掛了|挂了|掛掉|不能動|不能动|發不動|发不动/,
  delay: /\b(?:late|delay|delayed|running behind|stuck in traffic)\b|遲到|迟到|延誤|延误|晚到|塞車/,
  surge: /\b(?:surge|more (?:people|guests|requests)|extra (?:people|guests|requests))\b|人變多|人变多|多了|增加|超出預期|超出预期|臨時增加/,
  closure: /\b(?:closure|closed road|road closed|road closure|roadblock|road .* closed)\b|封路|道路封閉|道路封闭/,
  donation: /\b(?:donate|donated|donation)\b|捐贈|捐赠|捐了|捐餐|捐款/,
} as const
type Kind = keyof typeof terms
const kinds: Record<Kind, [string, string]> = {
  breakdown: ['a broken-down van', '車輛故障'], delay: ['a late van', '車輛延誤'], surge: ['more guests', '用餐人數增加'],
  closure: ['a closed road', '道路封閉'], donation: ['donated meals', '捐贈餐點'],
}
const negative = /\b(?:not|no|never|(?:is|was|did|has|have|are|were|does|do)n't)\b|並非|并非|不是|沒有|没有|[沒没](?=遲到|迟到|延誤|延误|晚到|塞車|塞车|故障|拋錨|抛锚|壞|坏|掛|挂|封|增加|多)|不會(?=遲到|延誤|晚到)|不会(?=迟到|延误|晚到)/
/** These say the van is out of action, so their "not" is part of the report. */
const outOfAction = /\b(?:not|never|(?:is|are|wo)n't)\s+(?:be\s+|going\s+to\s+be\s+|going\s+)?(?:(?:coming|getting|making it)\s+)?(?:back|returning|returned|moving|starting|start|move|run|available)\b|\bno longer (?:moving|running|drivable)\b|[沒没]有?[辦办]法|不[會会]回[來来]|[沒没]有?回[來来]|不能(?:出車|出车|動|动|開|开)/g
const resolved = /\b(?:fixed now|(?:running|moving|working) again|back on the road|all good now|(?:already|been|is|it's|got)\s+(?:now\s+)?(?:fixed|repaired)(?!\s+(?:in|by|at)\b))\b|(?:已[經经]|已|都)修好|修好了|恢[復复]正常|[沒没]事了|解除了/
const inexact = /\b(?:maybe|approx(?:imately)?|between|or|around|about|roughly|at least|up to|less than|more than)\b|大概|可能|不確定|不确定|大約|大约|或者|原本|至少|最多/
const trouble = /\b(?:trouble|problem|issue|acting up|stopped)\b|狀況|状况|問題|问题|怪怪/
const vehicle = /\b(?:vans?|trucks?|reefers?)\b|車|车/

/** `choices` are complete changes the coordinator can pick from. Each one still needs confirming. */
export type Reading = IntakeResult & { choices?: Disruption[] }

/** Reads a report without a model. When something is missing it asks for that item and never fills it in. */
export function parseIntake(message: unknown, rawContext: unknown): Reading {
  const text = messageSchema.safeParse(message)
  const context = intakeContextSchema.safeParse(rawContext)
  const chinese = typeof message === 'string' && /\p{Script=Han}/u.test(message)
  const ask = (question: string, translated: string, choices?: Disruption[]): Reading => ({
    status: 'clarify', question: chinese ? translated : question, ...(choices?.length ? { choices } : {}),
  })
  if (!text.success || !context.success) return ask('Describe one change in 1 to 500 characters.', '請用 1 至 500 字描述一項狀況。')
  const { vans, sites } = context.data
  const normalized = text.data.normalize('NFKC').replaceAll('’', "'").toLowerCase()

  const vanMatches = [...normalized.matchAll(new RegExp(
    `(?:\\b(?:van|truck)\\s*[-#]?\\s*(${spoken})\\b(?!\\s*(?:min|hour|hr))|\\b(${ordinals.join('|')})\\s+(?:van|truck)\\b|(?:車輛?|车辆?)\\s*(${numbered})|(${numbered})\\s*(?:號|号)[車车]|第\\s*(${numbered})\\s*[台輛辆部])`, 'g'))]
  const vanIds = [...new Set(vanMatches.map(match => `van-${match[2] ? ordinals.indexOf(match[2]) + 1
    : spokenNumber(match[1] ?? match[3] ?? match[4] ?? match[5])}`))]
  const knownVans = vanIds.filter(vanId => vans.some(van => van.id === vanId))
  const unknownVan = vanIds.find(vanId => !knownVans.includes(vanId))
  const van = vanIds.length === 1 ? knownVans[0] : undefined
  const numberIn = (vanId: string) => vanId.slice(4)

  const siteIds = [...new Set([...normalized.matchAll(new RegExp(
    `(?:\\bsite\\s*[-#]?\\s*(${numbered})\\b|(?:站點|站点)\\s*(${numbered})|(${numbered})\\s*(?:號|号)站)`, 'g'))]
    .map(match => `site-${numberOf(match[1] ?? match[2] ?? match[3])}`))]
  const short = (name: string) => name.split(' · ').at(-1)!
  const matchingSites = sites.filter(site => siteIds.includes(site.id) || normalized.includes(short(site.name).toLowerCase()))
  const unknownSite = siteIds.find(siteId => !sites.some(site => site.id === siteId))
  const site = !unknownSite && matchingSites.length === 1 ? matchingSites[0] : undefined
  const place = site && short(site.name)

  const range = new RegExp(`${spoken}\\s*(?:to|through|–|~|至|到)\\s*${spoken}`).test(normalized)
  const durations = [...normalized.matchAll(new RegExp(
    `(?<![.\\d-])(${spoken})\\s*(min(?:ute)?s?\\b|hours?\\b|hrs?\\b|分鐘?|分钟?|小時|小时)`, 'g'))]
    .map(match => spokenNumber(match[1]) * (/^h|^小/.test(match[2]) ? 60 : 1))
  const minutes = !range && durations.length === 1 ? durations[0] : undefined
  const quantities = [...normalized.matchAll(new RegExp(
    `(?<![.\\d-])(${spoken})\\s*(?:(?:extra|more)\\s+)?(meals?\\b|people\\b|guests?\\b|requests?\\b|人|份|餐)`, 'g'))]
    .map(match => spokenNumber(match[1]))
  const quantity = !range && quantities.length === 1 ? quantities[0] : undefined

  const found = (Object.keys(terms) as Kind[]).filter(kind => terms[kind].test(normalized))
  if (found.length > 1) {
    return ask(`Send one change at a time: ${found.map(kind => kinds[kind][0]).join(' or ')}?`,
      `請一次回報一項：${found.map(kind => kinds[kind][1]).join('，還是')}？`)
  }
  if (!found.length) {
    if (van) return ask(`What happened to Van ${numberIn(van)}? Is it late or broken down?`, `${numberIn(van)} 號車怎麼了？是延誤還是故障？`)
    if (trouble.test(normalized) && vehicle.test(normalized)) {
      return ask('Which van is it, and is it late or broken down?', '是哪一輛車？是延誤還是故障？')
    }
    if (place) return ask(`What changed at ${place}? More guests or a closed road?`, `${place} 怎麼了？是人變多還是道路封閉？`)
    if (quantity !== undefined) {
      return ask(`Are the ${quantity} extra guests or donated meals?`, `這 ${quantity} 份是多出來的用餐人數，還是捐贈的餐點？`)
    }
    return ask('What changed? A van, the number of guests, a road or donated meals?', '是哪一種狀況？車輛、用餐人數、道路，還是捐贈餐點？')
  }

  const [kind] = found
  if (resolved.test(normalized)) {
    return ask('It sounds like this is already over. What is still affected?', '聽起來已經解決了。現在還有什麼受影響？')
  }
  if (negative.test(normalized.replace(outOfAction, ' '))) {
    return ask('The message says something did not happen. What did change?', '訊息提到有件事沒有發生。那實際發生了什麼？')
  }
  const settle = (change: Disruption, check: string, translated: string): Reading => {
    const parsed = disruptionSchema.safeParse(change)
    if (!parsed.success) return ask('That number does not fit in one delivery day. What should it be?', '這個數字超過一天能處理的範圍，正確的數字是多少？')
    return inexact.test(normalized) ? ask(check, translated, [parsed.data]) : { status: 'confirm', change: parsed.data }
  }

  if (kind === 'delay' || kind === 'breakdown') {
    let remainder = normalized
    for (const match of vanMatches) remainder = remainder.replace(match[0], '')
    // A breakdown may last all day, but a number that cannot be read as minutes must not be dropped.
    const timed = kind === 'delay' || durations.length > 0 || range || new RegExp(`${numbered}|\\b(?:${words})\\b`).test(remainder)
    const needsTime = timed && minutes === undefined
    if (!van) {
      const which = unknownVan && vanIds.length === 1 ? [`There is no Van ${numberIn(unknownVan)} today. `, `今天沒有 ${numberIn(unknownVan)} 號車。`]
        : vanIds.length > 1 ? ['Report one van at a time. ', '請一次回報一輛車。'] : ['', '']
      const choices = needsTime || inexact.test(normalized) ? [] : (knownVans.length > 1 ? knownVans : vans.map(item => item.id))
        .map(vanId => minutes === undefined ? { type: 'breakdown' as const, vanId } : { type: kind, vanId, minutes })
      return needsTime
        ? ask(`${which[0]}Which van is it, and for how many minutes?`, `${which[1]}是哪一輛車？會影響幾分鐘？`)
        : ask(`${which[0]}Which van ${kind === 'delay' ? 'is late' : 'broke down'}?`,
          `${which[1]}是哪一輛車${kind === 'delay' ? '延誤' : '故障'}？`, choices.filter(change => disruptionSchema.safeParse(change).success))
    }
    if (needsTime) {
      return kind === 'delay'
        ? ask(`How many minutes late is Van ${numberIn(van)}? Give one whole number.`, `${numberIn(van)} 號車會晚幾分鐘？請給一個整數。`)
        : ask(`How many minutes will Van ${numberIn(van)} be out? Give one whole number, or leave the time out if it is gone for the day.`,
          `${numberIn(van)} 號車要修幾分鐘？請給一個整數；如果今天都不能出車，就不用寫時間。`)
    }
    if (minutes === undefined) {
      return settle({ type: 'breakdown', vanId: van }, `Is Van ${numberIn(van)} out for the rest of the day?`, `${numberIn(van)} 號車今天都不能出車嗎？`)
    }
    return kind === 'delay'
      ? settle({ type: kind, vanId: van, minutes }, `Is Van ${numberIn(van)} exactly ${minutes} minutes late?`, `${numberIn(van)} 號車會晚 ${minutes} 分鐘，對嗎？`)
      : settle({ type: kind, vanId: van, minutes }, `Will Van ${numberIn(van)} be out for ${minutes} minutes?`, `${numberIn(van)} 號車要修 ${minutes} 分鐘，對嗎？`)
  }

  if (kind === 'closure' || kind === 'surge') {
    const amount = kind === 'closure' ? minutes : quantity
    if (!site || !place) {
      const missing = unknownSite ? [`Site ${unknownSite.slice(5)} is not on today’s list. `, `今天的名單沒有站點 ${unknownSite.slice(5)}。`]
        : matchingSites.length > 1 ? ['Report one site at a time. ', '請一次回報一個站點。'] : ['', '']
      if (kind === 'closure') return amount === undefined
        ? ask(`${missing[0]}Which site does the closed road lead to, and for how many minutes?`, `${missing[1]}封閉的道路通往哪一站？會封幾分鐘？`)
        : ask(`${missing[0]}Which site does the closed road lead to?`, `${missing[1]}封閉的道路通往哪一站？`)
      return amount === undefined
        ? ask(`${missing[0]}Which site has more guests, and how many more?`, `${missing[1]}是哪一站人變多？多了幾人？`)
        : ask(`${missing[0]}Which site has ${amount} more guests?`, `${missing[1]}是哪一站多了 ${amount} 人？`)
    }
    if (amount === undefined) return kind === 'closure'
      ? ask(`How many minutes will the road to ${place} stay closed?`, `通往 ${place} 的道路會封幾分鐘？`)
      : ask(`How many more guests are at ${place}?`, `${place} 多了幾人？`)
    return kind === 'closure' ? settle({ type: kind, siteId: site.id, minutes: amount },
        `Will the road to ${place} stay closed for ${amount} minutes?`, `通往 ${place} 的道路會封 ${amount} 分鐘，對嗎？`)
      : settle({ type: kind, siteId: site.id, added: amount }, `Are there ${amount} more guests at ${place}?`, `${place} 多了 ${amount} 人，對嗎？`)
  }

  const now = /\b(?:now|immediate|immediately)\b|現在|现在|立即/.test(normalized)
  const timeValue = `(${spoken})\\s*(min(?:ute)?s?\\b|hours?\\b|hrs?\\b|分鐘?|分钟?|小時|小时)`
  const minutesOf = (match: RegExpMatchArray) => spokenNumber(match[1]) * (/^h|^小/.test(match[2]) ? 60 : 1)
  const arrives = normalized.match(new RegExp(`(?:\\b(?:ready|arrives?|available) in\\s+|(?:預計|预计)\\s*)${timeValue}`)) ??
    normalized.match(new RegExp(`${timeValue}\\s*(?:後|后)(?:到|送到)`))
  const keeps = normalized.match(new RegExp(
    `(?:\\b(?:usable for|expires in|good for|keeps for|use within)\\s+|可用|有效|保存)${timeValue}`))
  const readyIn = arrives && !now ? minutesOf(arrives) : now && !arrives ? 0 : undefined
  const missing = [
    quantity === undefined && ['how many meals there are', '有幾份餐'],
    readyIn === undefined && ['when they will be ready', '何時可以取餐'],
    !keeps && ['how long they stay usable', '取餐後可以放多久'],
  ].filter(item => item !== false)
  // Another time in the message means one of them was not understood.
  if (missing.length || quantity === undefined || readyIn === undefined || !keeps || durations.length !== (arrives ? 2 : 1)) {
    const items = missing.length ? missing : [['one ready time and one use-by time', '一個取餐時間和一個可用時間']]
    return ask(`About the donation, tell us ${items.map(item => item[0]).join(' and ')}.`, `關於這批捐贈，請補充${items.map(item => item[1]).join('、')}。`)
  }
  return settle({ type: 'donation', meals: quantity, readyIn, usableFor: minutesOf(keeps) },
    `Are there ${quantity} donated meals?`, `捐贈的餐點是 ${quantity} 份，對嗎？`)
}

export function intakeAmountsMatch(message: string, change: Disruption) {
  const normalized = message.normalize('NFKC').toLowerCase()
  if (new RegExp(`${spoken}\\s*(?:to|through|–|~|至|到)\\s*${spoken}`).test(normalized)) return false
  const time = [...normalized.matchAll(new RegExp(
    `(?<![.\\d-])(${spoken})\\s*(minutes?\\b|min\\b|hours?\\b|hrs?\\b|分鐘?|分钟?|小時|小时)`, 'g'))]
    .map(match => spokenNumber(match[1]) * (/^h|^小/.test(match[2]) ? 60 : 1))
  const quantities = [...normalized.matchAll(new RegExp(
    `(?<![.\\d-])(${spoken})\\s*(?:(?:extra|more)\\s+)?(?:meals?\\b|people\\b|guests?\\b|requests?\\b|人|份|餐)`, 'g'))]
    .map(match => spokenNumber(match[1]))
  switch (change.type) {
    case 'breakdown': return change.minutes === undefined ? !time.length : time.length === 1 && time[0] === change.minutes
    case 'delay':
    case 'closure': return time.length === 1 && time[0] === change.minutes
    case 'surge': return quantities.includes(change.added)
    case 'donation': {
      const remaining = [...time]
      const lifespan = remaining.indexOf(change.usableFor)
      if (!quantities.includes(change.meals) || lifespan < 0) return false
      remaining.splice(lifespan, 1)
      return change.readyIn === 0 ? remaining.includes(0) || /\b(?:now|immediate|immediately)\b|現在|现在|立即/.test(normalized)
        : remaining.includes(change.readyIn)
    }
  }
}

export function intakeApproximate(message: string) {
  return /\b(?:about|maybe|roughly|approx\w*|around|probably|estimate\w*)\b|大概|大約|大约|約|约|可能|估計|估计/i.test(message)
}
