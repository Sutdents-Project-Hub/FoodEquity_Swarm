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

const terms = {
  breakdown: /\b(?:broke down|broken|breakdown|disabled|breaks down)\b|故障|拋錨|抛锚|壞了|坏了/,
  delay: /\b(?:late|delay|delayed|running behind)\b|遲到|迟到|延誤|延误|晚到/,
  surge: /\b(?:surge|more (?:people|guests|requests)|extra (?:people|guests|requests))\b|人變多|人变多|多了|增加|超出預期|超出预期|臨時增加/,
  closure: /\b(?:closure|closed road|road closed|road closure|roadblock|road .* closed)\b|封路|道路封閉|道路封闭/,
  donation: /\b(?:donate|donated|donation)\b|捐贈|捐赠|捐了|捐餐|捐款/,
} as const

export function parseIntake(message: unknown, rawContext: unknown): IntakeResult {
  const text = messageSchema.safeParse(message)
  const context = intakeContextSchema.safeParse(rawContext)
  const chinese = typeof message === 'string' && /\p{Script=Han}/u.test(message)
  const ask = (english: string, translated: string): IntakeResult => ({
    status: 'clarify', question: chinese ? translated : english,
  })
  if (!text.success || !context.success) return ask('Enter one message of 1–500 characters.', '請輸入 1 至 500 字的單一狀況。')
  const normalized = text.data.normalize('NFKC').toLowerCase()
  const candidates = (Object.keys(terms) as (keyof typeof terms)[]).filter(type => terms[type].test(normalized))
  if (candidates.length !== 1 || /\b(?:maybe|approx(?:imately)?|not sure|between|or|around|no longer|at least|up to|less than|more than|not|no)\b|大概|可能|不確定|不确定|大約|大约|或者|原本|至少|最多|並非|并非|沒有|没有/.test(normalized)) {
    return ask('Which single disruption should be recorded? Include the exact quantity or duration.',
      '要記錄哪一種狀況？請一次輸入一項，並提供確切數量或時間。')
  }
  if (new RegExp(`${numbered}\\s*(?:to|–|~|至|到)\\s*${numbered}`).test(normalized)) {
    return ask('Please provide a single exact value.', '請提供一個確切數值。')
  }
  const type = candidates[0]
  const vanMatches = [...normalized.matchAll(new RegExp(
    `(?:\\bvan\\s*[-#]?\\s*(${numbered})\\b|(?:車輛?|车辆?)\\s*(${numbered})|(${numbered})\\s*號車|(${numbered})\\s*号车)`, 'g'))]
  const vans = [...new Set(vanMatches.map(match => `van-${numberOf(match[1] ?? match[2] ?? match[3] ?? match[4])}`))]
  const durations = [...normalized.matchAll(new RegExp(
    `(?<![.\\d-])(${numbered})\\s*(min(?:ute)?s?\\b|hours?\\b|hrs?\\b|分鐘|分钟|小時|小时)`, 'g'))]
    .map(match => numberOf(match[1]) * (/^h|^小/.test(match[2]) ? 60 : 1))
  const numberedSites = [...normalized.matchAll(new RegExp(
    `(?:\\bsite\\s*[-#]?\\s*(${numbered})\\b|(?:站點|站点)\\s*(${numbered})|(${numbered})\\s*(?:號|号)站)`, 'g'))]
    .map(match => `site-${numberOf(match[1] ?? match[2] ?? match[3])}`)
  const matchingSites = context.data.sites.filter(site =>
    numberedSites.includes(site.id) || normalized.includes(site.name.toLowerCase().split(' · ').at(-1)!))
  const unknownSite = numberedSites.some(siteId => !context.data.sites.some(site => site.id === siteId))
  const meals = [...normalized.matchAll(new RegExp(
    `(?<![.\\d-])(${numbered})\\s*(?:(?:extra|more)\\s+)?(meals?\\b|people\\b|guests?\\b|requests?\\b|人|份|餐)`, 'g'))]
    .map(match => numberOf(match[1]))
  let suggestion: unknown
  if (type === 'delay' || type === 'breakdown') {
    if (vans.length !== 1 || (type === 'delay' ? durations.length !== 1 : durations.length > 1)) {
      return ask('Which van is affected, and for how many minutes?', '是哪一台車？確切會影響幾分鐘？')
    }
    if (type === 'breakdown' && !durations.length) {
      let remainder = normalized
      for (const match of vanMatches) remainder = remainder.replace(match[0], '')
      if (new RegExp(numbered).test(remainder)) {
        return ask('Give the repair duration in minutes, or report the van out for the day.',
          '請提供維修所需分鐘數，或說明車輛今天不再出車。')
      }
    }
    suggestion = durations.length ? { type, vanId: vans[0], minutes: durations[0] } : { type, vanId: vans[0] }
  } else if (type === 'closure') {
    if (unknownSite || matchingSites.length !== 1 || durations.length !== 1) {
      return ask('Which site does the closure affect, and for how many minutes?', '封路影響哪一個站點？確切會影響幾分鐘？')
    }
    suggestion = { type, siteId: matchingSites[0].id, minutes: durations[0] }
  } else if (type === 'surge') {
    if (unknownSite || matchingSites.length !== 1 || meals.length !== 1) {
      return ask('Which site, and exactly how many extra people?', '是哪一個站點？確切多了幾人？')
    }
    suggestion = { type, siteId: matchingSites[0].id, added: meals[0] }
  } else {
    const now = /\b(?:now|immediate|immediately)\b|現在|现在|立即/.test(normalized)
    const timeUnit = '(min(?:ute)?s?\\b|hours?\\b|hrs?\\b|分鐘|分钟|小時|小时)'
    const timeValue = `(${numbered})\\s*${timeUnit}`
    const arrive = normalized.match(new RegExp(`(?:\\b(?:ready|arrives?|available) in\\s+|(?:預計|预计)\\s*)${timeValue}`)) ??
      normalized.match(new RegExp(`${timeValue}\\s*(?:後|后)(?:到|送到)`))
    const use = normalized.match(new RegExp(
      `(?:\\b(?:usable for|expires in|good for|keeps for|use within)\\s+|可用|有效|保存)${timeValue}`))
    if (meals.length !== 1 || !use || (now && arrive) ||
      (arrive ? durations.length !== 2 : !now || durations.length !== 1)) {
      return ask('How many meals, when are they ready, and how long will they be usable?',
        '捐贈幾份餐？何時可取？到貨後可使用幾分鐘？')
    }
    const minutesOf = (match: RegExpMatchArray) => numberOf(match[1]) * (/^h|^小/.test(match[2]) ? 60 : 1)
    suggestion = { type, meals: meals[0], readyIn: arrive ? minutesOf(arrive) : 0, usableFor: minutesOf(use) }
  }
  const parsed = disruptionSchema.safeParse(suggestion)
  if (!parsed.success || !isKnownDisruption(parsed.data, context.data)) {
    return ask('Please check the van, site, quantity, or duration against the current day.', '請核對當天的車輛、站點、數量或時間。')
  }
  return { status: 'confirm', change: parsed.data }
}

const small = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const words = [...small, ...tens.slice(2)].join('|')
const english = `(?:${tens.slice(2).join('|')})(?:[- ](?:${small.slice(1, 10).join('|')}))?|(?:${words})`
const spoken = `(?:${numbered}|${english})`

function spokenNumber(text: string) {
  const parts = text.split(/[- ]/)
  const base = tens.indexOf(parts[0])
  return base >= 2 ? base * 10 + (parts[1] ? small.indexOf(parts[1]) : 0)
    : small.includes(text) ? small.indexOf(text) : numberOf(text)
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
