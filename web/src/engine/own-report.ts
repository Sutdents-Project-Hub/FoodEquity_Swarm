import { amounts, markUp, normalize as readable, shortName } from './intake-numbers.ts'
import { explain } from './intake-words.ts'
import { askWhether, describedChanges, hasUnread, isApproximate, matchesMessage, modelReplySchema, parseIntake } from './intake.ts'
import type { IntakeContext, Reading } from './intake.ts'
import { disruptionSchema } from './model.ts'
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

type Site = IntakeContext['sites'][number]
/** What is left of a name for the reader. 社区中心 and 社區中心 are one word to it, and so are "St. Mary" and "St Mary". */
const heard = (name: string) => normalize(shortName(name)).split(/[\s.-]+/u).join('')
export const soundsLike = (one: string, other: string) => heard(one) === heard(other)

/**
 * Sites the reader cannot tell apart. A name written exactly as in the list settles it, and the others step aside.
 * Otherwise the first one stands for all of them, and `twins` says who else it could be.
 */
function tellApart(message: string, context: IntakeContext) {
  const text = message.toLowerCase()
  const twins = new Map<string, Site[]>()
  const aside = new Set<Site>()
  const groups = new Map<string, Site[]>()
  for (const site of context.sites) groups.set(heard(site.name), [...groups.get(heard(site.name)) ?? [], site])
  for (const alike of groups.values()) {
    if (alike.length < 2) continue
    const written = alike.filter(({ name }) => text.includes(name.trim().toLowerCase()))
    const [kept] = written.length === 1 ? written : alike
    if (written.length !== 1) twins.set(kept.id, alike)
    for (const other of alike) if (other !== kept) aside.add(other)
  }
  return { twins, context: aside.size ? { ...context, sites: context.sites.filter(site => !aside.has(site)) } : context }
}

const changesOf = (reading: Reading) => reading.status === 'confirm' ? [reading.change] : reading.choices ?? []
const placeOf = (change: Disruption) => 'vanId' in change ? change.vanId : 'siteId' in change ? change.siteId : ''
const amountOf = (change: Disruption) => 'added' in change ? change.added : 'minutes' in change ? change.minutes : undefined

/** Every count of people or minutes in a message, and whether it comes after the words that take something back. */
function numbersIn(message: string, context: IntakeContext, people: boolean) {
  const { text, items } = markUp(message, context.sites)
  const takesBack = (end: number, count: number) => explain(text.slice(0, end), items.slice(0, count)).tags.has('correction')
  if (!takesBack(text.length, items.length)) return undefined
  const marked = [...text.matchAll(/[VSTDCPM]/gu)].flatMap(({ index }, at) => (people ? ['P', 'M'] : ['T']).includes(items[at].mark)
    ? items[at].values.map(value => ({ value, after: takesBack(index + 1, at + 1) })) : [])
  // "Sorry, 30" has a number without a unit. It counts whatever is being corrected.
  const { unread } = explain(text, items)
  const bare = unread.length ? markUp(`${unread.join(' ')} people`, []).items.flatMap(item => item.mark === 'P' ? item.values : []) : []
  return [...marked, ...bare.map(value => ({ value, after: true }))]
}

/**
 * "20 more, sorry, 30" gives the old number and the new one. The question offers both, the latest one first, and neither when
 * only the old one is there. The reader itself belongs to the recorded reading check, so this works on its answer.
 */
function corrected(message: string, context: IntakeContext, reading: Reading): Reading {
  if (reading.status === 'confirm' || !reading.choices || reading.choices[0].type === 'donation') return reading
  const [first] = reading.choices
  const numbers = numbersIn(message, context, first.type === 'surge')
  const values = [...new Set([...numbers?.filter(({ after }) => after).reverse() ?? [], ...numbers?.filter(({ after }) => !after) ?? []].map(({ value }) => value))]
  const offered = reading.choices.map(amountOf).filter(amount => amount !== undefined)
  if (!numbers || !offered.length) return reading
  const [ask, choose] = han.test(message)
    ? [(old: string) => `訊息說 ${old} 不對，正確的數字是多少？`, `訊息中間有更正，到底${first.type === 'surge' ? '多了幾人' : '是幾分鐘'}？`]
    : [(old: string) => `The message takes back ${old}. What is the right number?`,
      `The message corrects itself. ${first.type === 'surge' ? 'How many more guests are there' : 'How many minutes is it'}?`]
  const same = reading.choices.every(choice => choice.type === first.type && placeOf(choice) === placeOf(first))
  // What was taken back may be the site, the van or how long a repair takes. That question is already asked.
  if (same && offered.length === reading.choices.length && numbers.length && numbers.every(({ after }) => !after)) return { status: 'clarify', question: ask(values.join(', ')) }
  const rank = (choice: Disruption) => { const at = values.indexOf(amountOf(choice) ?? NaN); return at < 0 ? values.length : at }
  if (values.every(value => offered.includes(value))) return same ? { ...reading, choices: reading.choices.toSorted((a, b) => rank(a) - rank(b)) } : reading
  if (!same || values.length > 4) return { status: 'clarify', question: same ? choose : reading.question }
  return { ...reading, question: choose, choices: [
    ...values.map(value => ({ ...first, [first.type === 'surge' ? 'added' : 'minutes']: value }) as Disruption),
    ...reading.choices.filter(choice => amountOf(choice) === undefined),
  ] }
}

const sign = /(?<![\p{L}\p{N}])(?:minus|negative)(?![\p{L}\p{N}])|[負減]|[-−–—]+/gu
/** "20-30", "20 people - 30 people": the number after the dash ends a range. The number of a van or a site does not start one. */
const range = /(?<!(?:vans?|trucks?|vehicles?|reefers?|sites?|stops?|站點?|車|#|第)\s*)(?<![\d.,])(?:\d[\d.,]*|[〇零一二兩三四五六七八九十百千]+)\s*(?:(?:more|extra)\s+)?(?:(?:people|persons?|guests?|requests?|visitors?|clients?|meals?|minutes?|mins?|hours?|hrs?|[mh])(?:\s+more)?|[個位名]?人|[位名份分]|分鐘|個?小時)?$/u
/** A dash after one of these is a minus: "late by - 20", 多了 - 5. After any other word it may only divide the sentence. */
const leading = /(?:(?<![\p{L}])(?:by|of|is|are|was|were|be|has|have|had|got|about|only)|[了是為有加增約晚慢遲])$/u

/** So is a hyphen after "sorry" or 更正, unless a dash also comes before the word. */
const takesBack = /(?<![-–—]\s*)(?:(?<![\p{L}])(?:sorry|correction|wait|no|actually|rather|oops|instead|i mean|i meant|make (?:it|that)|scratch that)|更正|不對|[說講打搞弄寫記]錯了?|我是說|改成|才對)$/u

/** Numbers with a minus in front. The reader finds the number and leaves the sign out. `unsure` ones follow a dash that may divide the sentence. */
function belowZero(message: string) {
  const text = readable(message)
  const found = { sure: [] as number[], unsure: [] as number[] }
  for (const { 0: mark, index } of text.matchAll(sign)) {
    const [before, after] = [text.slice(0, index), text.slice(index + mark.length)]
    const end = before.trimEnd()
    const { text: marked, items } = markUp(after, [])
    const values = /^[TPM]/u.test(marked) ? items[0].values : /^[VSCD]/u.test(marked) ? []
      : amounts(/^\s*(\d[\d,]*|[〇零一二兩三四五六七八九十百]+|[a-z]+(?:-[a-z]+)?)/u.exec(after)?.[1])
    const dash = /^[-−–—]/u.test(mark)
    if (dash && (range.test(end) || /(?:van|truck|vehicle|reefer|site|stop)$/u.test(before))) continue
    const joined = han.test(end.at(-1) ?? '') && end === before && !/^\s/u.test(after)
    const divides = dash && !mark.includes('−') && !joined && /[\p{L}\p{N})]$/u.test(end) && !leading.test(end) && (mark.includes('—') || !takesBack.test(end))
    found[divides ? 'unsure' : 'sure'].push(...values)
  }
  return found
}
const numbersOf = (change: Disruption) => change.type === 'donation' ? [change.meals, change.readyIn, change.usableFor] : [amountOf(change) ?? NaN]

/** Offers only changes that can be applied, and none when a minus was left out. */
function usable(message: string, context: IntakeContext, reading: Reading): Reading {
  const changes = changesOf(reading)
  if (!changes.length) return reading
  const { sure, unsure } = belowZero(message)
  const chinese = han.test(message)
  const minus = changes.some(change => numbersOf(change).some(value => sure.includes(value)))
  if (minus || !changes.every(change => disruptionSchema.safeParse(change).success)) {
    const kinds = new Set(changes.map(({ type }) => type))
    const [why, ask] = chinese
      ? ['數字前面有負號。', kinds.has('surge') ? '只能回報比預定多出來的人數，最少 1 人。到底多了幾人？' : kinds.has('donation') ? '到底有幾份餐，可以放多久？' : '時間最少要 1 分鐘，最多 480 分鐘。到底是幾分鐘？']
      : ['There is a minus in front of a number. ', kinds.has('surge') ? 'Only extra guests can be reported, and at least 1. How many are there?'
        : kinds.has('donation') ? 'How many meals are there, and how long do they keep?' : 'It has to be from 1 to 480 minutes. How many minutes is it?']
    return { status: 'clarify', question: `${minus ? why : ''}${ask}` }
  }
  // "North Hall - 5 more people" is most likely 5 more, and worth a question.
  if (reading.status === 'confirm' && reading.change.type === 'surge' && unsure.includes(reading.change.added)) {
    const { siteId, added } = reading.change
    const place = shortName(context.sites.find(({ id }) => id === siteId)!.name)
    return { status: 'clarify', question: chinese ? `${place} 比預定多了 ${added} 人，對嗎？` : `Are there ${added} more guests than planned at ${place}?`, choices: [reading.change] }
  }
  return reading
}

/** 等等 on its own takes something back, like "wait". The reader knows 不對. */
const hold = /(?<=^|[,，。.;；、!！…\s])(?:等等|等一下|等下|慢著|慢着)(?=\s*(?:[-−–—,，。.;；、!！…]|是|應該|应该|$))/gu

/** What was said of the food, not of the van. It also finds which van the food is on. A subject that includes the van does not match. */
const saidOfFood = (english: string, chinese: string) => {
  const people = { en: '(?:driver|crew|everyone|everybody)', zh: '(?:司[机機]|人[员員]?|大家)' }
  const food = { en: '(?:food|meals?|lunch(?:es)?|dinners?|cargo)', zh: '(?:餐[点點盒食]?|便[当當]|食物|[饭飯]菜?|[热熱]食|[货貨]物?|食材)' }
  return [
    new RegExp(`(?<![\\p{L}\\p{N}])(?<!(?:van|truck|vehicle|it|\\d)\\s*(?:and|&)\\s*(?:(?:the|its|our|all)\\s+)*)((?:the\\s+)?(?:van|truck|vehicle)\\s*#?\\d+(?:['’]s)?\\s+)?(?:(?:the|our|its|all|some|any)\\s+)*(?:${people.en}\\s+and\\s+(?:the\\s+)?)?` +
      `(?:(?<!(?:van|truck|vehicle|site|stop)\\s*#?)\\d+\\s+)?${food.en}(?:\\s+and\\s+(?:the\\s+)?${people.en})?(\\s+(?:in|on|inside)\\s+(?:(?:the\\s+)?(?:van|truck)(?:\\s*#?\\d+)?|board|it))?` +
      `(?:['’]s|\\s+(?:is|are|was|were|has|have|got|all|still|also|already|just|probably|may|might|be|been|will|looks?|seems?))*\\s+(?:${english})(?![\\p{L}\\p{N}])(?!\\s*(?:for|in|within|after|before|by|at|until|till?|to|if|\\d))`, 'giu'),
    new RegExp(`(?<![送载載运運带帶发發装裝拿][着著]?\\s*|[和跟与與及、]\\s*)((?:\\d+|[一二兩两三四五六七八九十]+)\\s*[號号]\\s*[車车]\\s*[上里裡内內]?\\s*的?\\s*)?(?:${people.zh}\\s*[和跟与與及、]\\s*)?(?:[\\d〇一二兩两三四五六七八九十百]+\\s*[份個个盒]\\s*的?\\s*)?${food.zh}(?:\\s*[和跟与與及、]\\s*${people.zh})?` +
      `(\\s*在[^,，。;；]{0,10}?[上里裡内內])?(?:\\s|目前|[剛刚][剛刚才]?|突然|[现現]在|都|也|[还還]|全部?|整批|已[经經]?|好像|可能|大概|[应應][该該]|有些|有[点點]|部分|是|快|要|[会會]|[开開]始)*(?:${chinese})`, 'gu'),
  ]
}
const fine = saidOfFood("fine|ok(?:ay)?|good|safe|intact|all\\s*right|unaffected|undamaged|unharmed|(?:not|(?:is|are|was|were)n['’]t)\\s+(?:affected|damaged)", '(?:[没沒]事|[没沒][问問][题題]|[没沒][坏壞]|[没沒]有?受?影[响響]|未受影[响響]|[还還]好|完好|正常|安全|ok)了?')
const spoiled = saidOfFood('(?:went|gone|going|go|goes)\\s+(?:bad|off)|bad|spoil(?:s|ed|t|ing)?|rotten|rotted|ruined|expired|broken|dead', '(?:[坏壞]|[餿馊]|酸|臭|[变變][质質]|[发發]霉|[过過]期(?![时時前日])|不能吃|[报報][废廢])(?:掉|了)*')
/** The van the food is on stays in the message, unless the message is about another one: "the food on van 1 is fine, van 2 broke down". */
const without = (message: string, said: RegExp[]) => {
  const strip = (keep: boolean) => said.reduce((text, pattern) => text.replace(pattern, (_, owner = '', place = '') => keep ? owner + place : ''), message)
  const bare = strip(false)
  const rest = markUp(bare, []).items.some(({ mark }) => mark === 'V') ? bare : strip(true)
  return /[\p{L}\p{N}]/u.test(rest) ? rest : message
}
/** Whether the message says that food went bad, for which the rules have their own question. */
export const spoilsFood = (message: string) => { const text = settled(message); return spoiled.some(pattern => text.search(pattern) >= 0) }
/** "Van 2 broke down, food is fine" is a report about the van. */
const settled = (message: string) => without(message.replace(hold, '不對'), fine)

/**
 * `parseIntake` for a list with any site names. Names it can already find are read exactly as before.
 * Food that went bad is not one of the changes, and no reason to take a van off the road, so it always leads to a question.
 */
export function readReport(message: string, context: IntakeContext): Reading {
  const text = settled(message)
  const read = (part: string) => usable(part, context, readTwins(part, context))
  if (!spoiled.some(pattern => text.search(pattern) >= 0)) return read(text)
  const rest = without(text, spoiled)
  const other = rest === text ? undefined : read(rest)
  const [changes, before] = [other ? changesOf(other) : [], changesOf(read(text)).map(change => JSON.stringify(change))]
  if (other?.status === 'confirm') return read(`${rest}?`)
  if (other && changes.length && changes.every(change => change.type === changes[0].type && before.includes(JSON.stringify(change)))) return other
  return { status: 'clarify', question: han.test(message) ? '訊息說的是餐點壞了。車輛、人數或道路也有狀況嗎？'
    : 'The message says food went bad. Is there also a problem with a van, the number of guests or a road?' }
}

function readTwins(message: string, context: IntakeContext): Reading {
  const { twins, context: known } = tellApart(message, context)
  const reading = readNamed(message, known)
  const changes = changesOf(reading)
  if (!changes.some(change => twins.has(placeOf(change)))) return reading
  const chinese = han.test(message)
  const rough = reading.status === 'clarify' && reading.approximate ? { approximate: true as const } : {}
  if (new Set(changes.map(amountOf)).size > 1) return { status: 'clarify', ...rough, question: chinese
    ? '名單上有站點的名稱幾乎一樣。請照名單寫出站名，並只留一個數字。' : 'Some sites on the list have almost the same name. Write the name as it is on the list, with one number.' }
  return {
    status: 'clarify', ...rough,
    question: chinese ? '名單上有站點的名稱幾乎一樣，是哪一站？' : 'Some sites on the list have almost the same name. Which one is it?',
    choices: changes.flatMap(change => twins.get(placeOf(change))?.map(({ id }) => ({ ...change, siteId: id }) as Disruption) ?? [change]),
  }
}

function readNamed(message: string, context: IntakeContext): Reading {
  const read = (text: string, sites: IntakeContext) => corrected(text, sites, parseIntake(text, sites))
  const named = swap(message, context, whole)
  const reading = read(named.message, named.context)
  if (reading.status === 'confirm') return reading
  const answer: Reading = { ...reading, question: named.restore(reading.question) }
  if (named.message !== message || !han.test(message)) return answer
  // Part of a name is a good guess and never more than a question.
  const best = Math.max(0, ...context.sites.map(site => needsHelp(site.name) ? shared(normalize(site.name), normalize(message))?.length ?? 0 : 0))
  const guess = swap(message, { ...context, sites: context.sites.filter(site => needsHelp(site.name) && shared(normalize(site.name), normalize(message))?.length === best) }, shared)
  const [site, ...others] = guess.context.sites
  if (!site || others.length) return answer
  const second = read(guess.message, { ...context, sites: context.sites.map(item => item.id === site.id ? site : item) })
  if (second.status === 'clarify') return { ...second, question: guess.restore(second.question) }
  const { name } = context.sites.find(item => item.id === site.id)!
  return { status: 'clarify', question: `是指「${name}」嗎？`, choices: [second.change] }
}

/** Whether the message states a change, for the same names. */
export function supportsChange(message: string, change: Disruption, context: IntakeContext) {
  const text = settled(message)
  const { sure, unsure } = belowZero(text)
  if (spoiled.some(pattern => text.search(pattern) >= 0) || numbersOf(change).some(value => sure.includes(value) || change.type === 'surge' && unsure.includes(value))) return false
  const { twins, context: known } = tellApart(text, context)
  if ('siteId' in change && twins.has(change.siteId)) return false
  const named = swap(text, known, whole)
  return matchesMessage(named.message, change, named.context)
}

/**
 * The changes a model may choose from when the rules know everything in a message except the words for what happened.
 * Empty when the rules read the message, see a reason to ask, or already offer one complete answer to tap.
 */
export function openChanges(message: string, context: IntakeContext): Disruption[] {
  const rules = readReport(message, context)
  if (rules.status === 'confirm' || new Set(rules.choices?.map(choice => choice.type)).size === 1) return []
  const named = swap(message, tellApart(message, context).context, whole)
  return describedChanges(named.message, named.context).filter(change => supportsChange(message, change, context))
}

/**
 * The reading after a model named what happened. It is always a question, never a change that is ready to apply,
 * because no check of ours can prove that a model understood a sentence the rules do not. The other answers stay.
 * `undefined` keeps the question of the rules: the model found nothing, or the reply holds anything but one open kind.
 */
export function askAfterModel(message: string, context: IntakeContext, reply: unknown): { result: Reading & { status: 'clarify' }; model: string } | undefined {
  const { data } = modelReplySchema.safeParse(reply)
  const open = openChanges(message, context)
  const change = open.find(({ type }) => type === data?.happened)
  if (!data || !change) return undefined
  return { model: data.model, result: {
    status: 'clarify', question: askWhether(change, context.sites, han.test(message)), choices: [change, ...open.filter(other => other !== change)],
    ...(isRough(message, context) ? { approximate: true } : {}),
  } }
}

function isRough(message: string, context: IntakeContext) {
  const named = swap(message, tellApart(message, context).context, whole)
  return isApproximate(named.message, named.context)
}

/** Whether the rules left words of the message unread, for a list with any site names. */
export function leavesWords(message: string, context: IntakeContext) {
  const named = swap(message, tellApart(message, context).context, whole)
  return hasUnread(named.message, named.context)
}
