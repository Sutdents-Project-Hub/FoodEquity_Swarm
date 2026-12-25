/**
 * Finds vans, sites, times and counts in a report and swaps each for a one-letter mark.
 * The built-in reader and the server check both use this file, so they cannot disagree about a number.
 */
export type Mark =
  | 'V' // van
  | 'S' // site
  | 'T' // length of time, in minutes
  | 'D' // the whole day
  | 'C' // clock time
  | 'P' // people
  | 'M' // meals

export type Item = {
  mark: Mark
  /** One value when the message is exact, two when it names two, none when it cannot be read. */
  values: number[]
  /** Said as an addition, such as "20 more people" or "20 extra meals". */
  more?: boolean
  /** Likely, but worth a question: "2 號" without 車, or half of a site name. */
  loose?: boolean
  siteIds?: string[]
}
type Place = { id: string; name: string }

// Each simplified character is followed by its traditional form, so the word list needs only one of them.
const pairs = [...('车車号號辆輛钟鐘时時点點后後抛拋锚錨坏壞挂掛迟遲误誤开開动動发發没沒会會来來办辦经經复復预預计計赠贈达達个個两兩余餘' +
  '现現约約过過还還变變闭閉维維轮輪电電头頭说說认認确確请請问問题題听聽据據应應该該况況间間内內长長几幾万萬这這边邊里裡裏裡么麼吗嗎' +
  '让讓给給们們谢謝马馬门門关關无無机機气氣灯燈镜鏡导導线線进進远遠运運连連须須与與从從对對错錯讲講将將暂暫继繼续續规規则則员員师師' +
  '处處务務东東饭飯热熱帮幫试試种種场場严嚴伤傷险險损損毁毀报報废廢总總数數设設备備冻凍温溫领領单單礼禮节節顺順临臨涌湧满滿众眾' +
  '驶駛驾駕较較压壓传傳声聲响響周週臺台当當买買卖賣厂廠厅廳麦麥华華张張学學网網图圖统統订訂货貨厢廂离離减減额額紧緊桥橋断斷积積绕繞测測练練习習拟擬划劃检檢养養验驗够夠临臨阵陣阶階')]
const traditional = new Map(pairs.flatMap((from, index) => index % 2 ? [] : [[from, pairs[index + 1]] as const]))
const fractions = new Map([...'½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅐⅛⅜⅝⅞⅑⅒'].map(character => {
  const [part, parts] = character.normalize('NFKC').split('⁄').map(Number)
  return [character, part / parts] as const
}))

export function normalize(message: string) {
  return [...message
    // "1½" would turn into "11⁄2" below.
    .replace(/(?:([0-9０-９]+) ?)?([½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅐⅛⅜⅝⅞⅑⅒])/gu, (_, whole: string | undefined, part: string) => `${Number(whole?.normalize('NFKC') ?? 0) + fractions.get(part)!}`)
    // A full-width comma only groups thousands when three digits follow it.
    .replace(/，(?![0-9０-９]{3}(?![0-9０-９]))/gu, ', ')
    .normalize('NFKC').replace(/[\u200b-\u200f\u2060\ufeff\ue000-\uf8ff]/gu, '').replace(/[’‘´]/gu, "'").replaceAll('⁄', '/').toLowerCase()]
    .map(character => traditional.get(character) ?? character).join('')
    .replace(/\b(won|can|isn|aren|wasn|weren|doesn|didn|don|hasn|haven|hadn|couldn|wouldn|shouldn)t\b/gu, "$1't")
    .replace(/(^|[\s,])[-−](?=\d)/gu, '$1minus ')
    .replace(/([一二兩三四五六七八九])點([一二三四五六七八九])(?=個?(?:小時|鐘頭))/gu, (_, whole: string, part: string) => `${digit(whole)}.${digit(part)}`)
}

const digit = (character: string) => character === '兩' ? 2 : character === '零' ? 0 : '〇一二三四五六七八九'.indexOf(character)
const places: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }

function section(text: string, unitAbove: number) {
  let total = 0
  let held: number | undefined
  let above = unitAbove
  let zero = false
  for (const character of text) {
    const place = places[character]
    if (place) {
      if (place >= above || (held === undefined && place !== 10)) return NaN
      total += (held ?? 1) * place
      above = place
      held = undefined
      zero = false
    } else if (digit(character) === 0) zero = true
    else held = digit(character)
  }
  // 一百五 is 150 and 一百零五 is 105.
  return total + (held ?? 0) * (zero || above === 10 || above === Infinity ? 1 : above / 10)
}

function chinese(run: string): number[] {
  const decimal = run.match(/^(\d+(?:\.\d+)?)萬$/u)
  if (decimal) return [Math.round(Number(decimal[1]) * 10_000)]
  if (/\d\d|\./u.test(run)) return []
  const text = run.replace(/[1-9]/gu, value => '〇一二三四五六七八九'[Number(value)]).replaceAll('廿', '二十').replaceAll('卅', '三十')
  // Neighbouring digits are "two or three", not 23.
  const pair = /([一二兩三四五六七八九])、?([一二兩三四五六七八九])/u.exec(text)
  if (pair) {
    const rest = text.slice(pair.index + pair[0].length)
    return [pair[1], pair[2]].flatMap(value => chinese(text.slice(0, pair.index) + value + rest))
  }
  if (!/[十百千萬]/u.test(text)) return [Number([...text].map(digit).join(''))]
  const [high, low, extra] = text.split('萬')
  if (extra !== undefined) return []
  const value = low === undefined ? section(high, Infinity) : high ? section(high, Infinity) * 10_000 + section(low, 10_000) : NaN
  return Number.isNaN(value) ? [] : [value]
}

const small = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']

function english(run: string): number[] {
  let thousands = 0
  let group = 0
  let open = Infinity
  for (const word of run.split(/[\s-]+/u).filter(part => part !== 'and')) {
    if (word === 'a' || word === 'an') { group = 1; open = 0; continue }
    if (word === 'hundred' || word === 'dozen') {
      if (!group || group > 99) return []
      group *= word === 'dozen' ? 12 : 100
      open = word === 'dozen' ? 0 : 100
      continue
    }
    if (word === 'thousand') {
      if (!group || thousands) return []
      thousands = group * 1000
      group = 0
      open = Infinity
      continue
    }
    const ten = tens.indexOf(word)
    const value = ten >= 2 ? ten * 10 : small.indexOf(word)
    if (value >= open) return []
    group += value
    open = ten >= 2 ? 10 : 0
  }
  return [thousands + group]
}

const words = [...small, ...tens.slice(2), 'hundred', 'thousand', 'dozen'].join('|')
const arabic = '\\d(?:[\\d,.]*\\d)?'
const number = `(?:\\d+(?:\\.\\d+)?[百千萬][\\d零百千十]*|${arabic}|[〇零一二兩三四五六七八九十廿卅百千萬]+(?:、[一二兩三四五六七八九][十百千萬]*)?|` +
  `\\b(?:an?\\s+(?=hundred|thousand|dozen))?(?:${words})(?:(?:[\\s-]+|(?<=hundred|thousand)\\s+and\\s+)(?:${words}))*\\b)`

/** Reads "1,200", "forty-five", "一百二十" and "3百". Two neighbouring Chinese digits give both readings. */
export function amounts(text: string | undefined): number[] {
  if (text === undefined) return []
  if (text === 'a' || text === 'an') return [1]
  if (/^[\d,.]+$/u.test(text)) return /^(?:\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)$/u.test(text) ? [Number(text.replaceAll(',', ''))] : []
  return /[〇零一二兩三四五六七八九十廿卅百千萬]/u.test(text) ? chinese(text) : english(text)
}

/** Every number written anywhere in a text, as digits, words, 中文 or "the third". */
export function numbersIn(text: string): number[] {
  const plain = normalize(text)
  const named = ordinals.flatMap((word, index) => new RegExp(`\\b${word}\\b`, 'u').test(plain) ? [index + 1] : [])
  return [...new Set([...[...plain.matchAll(new RegExp(number, 'gu'))].flatMap(match => amounts(match[0])), ...named])]
}

const whole = (values: number[]) => values.every(value => Math.abs(value - Math.round(value)) < 1e-6) ? [...new Set(values.map(Math.round))] : []
/** `(first to)? number (or so)?`, where the first number is not the number of a van or a site. */
const span = `(?<![\\d.,〇零一二兩三四五六七八九十廿卅百千萬])(?:(?<!(?:vans?|trucks?|vehicles?|sites?|車|站|站點|#)\\s*)(${number})\\s*(?:to|through|or|(?<=\\bbetween\\s.*)and|(?<![a-z])-|–|—|~|/|至|到|或)\\s*)?(${number})`
/** "20-odd" and 二十多 are somewhere above 20, so they give no value at all. */
const loosely = '((?:[幾多來餘]|[\\s-]?ish|-odd|\\s*\\+)?)'
const between = (first: string | undefined, last: string, rough: string | undefined, scale = 1) => {
  const [low, high] = [amounts(first), amounts(last)]
  return /[幾多餘]|odd/u.test(rough ?? '') || first !== undefined && !low.length || !high.length ? [] : whole([...low, ...high].map(value => value * scale))
}

const people = '(?:people|persons?|guests?|requests?|visitors?|clients?|diners?|folks|adults?|kids|children|seniors|walk-ins?)\\b|' +
  '(?:個|位|名)?(?:人(?![份數潮員])|客人|民眾|長者|老人|小孩|孩子|街友|居民|訪客|來賓)|位(?![於置子])|名(?![字單])|份(?:需求|訂單)'
const meals = '(?:meals?|lunches|dinners|breakfasts|portions?|servings?|meal\\s+boxes|lunch\\s+boxes|bentos?)\\b|' +
  '(?:人份|份|盒|個|客)的?[熱冷素葷]?(?:食物|餐點|餐盒|便當|熱食|午餐|晚餐|早餐|餐食|餐|飯)|人份|份|餐(?![廳盒])'
const adding = 'more|extra|additional|unexpected|spare|surplus|leftover|donated'
const describing = `(?:[\\s-]+(?:${adding}|new|hungry|hot|cold|frozen|fresh|boxed|packed|prepared|cooked|free|vegetarian|halal))*`
const vehicle = '(?:冷藏|冷凍|廂型|送餐|配送|小?貨)?車子?'
const ordinals = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth']
const parts = ['half', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth']
const common = new Set(['park', 'north', 'south', 'east', 'west', 'city', 'centre', 'village', 'little', 'heights', 'glen', 'site', 'fictional'])
const escape = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/gu, '\\$&')
export const shortName = (name: string) => name.split(' · ').at(-1)!

// The number pattern is long, so each pattern is compiled once.
const compiled = new Map<string, RegExp>()
function pattern(source: string) {
  const known = compiled.get(source)
  if (known) return known
  const made = new RegExp(source, 'gu')
  compiled.set(source, made)
  return made
}

/** Returns the message with marks in place of what was found, and the items in the order of their marks. */
export function markUp(message: string, sites: Place[]) {
  const found: Item[] = []
  let text = normalize(message)
  const put = (item: Item) => ` ${String.fromCharCode(0xe000 + found.push(item) - 1)} `
  const swap = (source: string, read: (...groups: (string | undefined)[]) => Item[]) => {
    text = text.replace(pattern(source), (...match) => {
      const groups = match.slice(1).filter((_, index) => index < match.findIndex(part => typeof part === 'number') - 1)
      return read(...groups).map(put).join('')
    })
  }
  const time = (values: number[], loose = false): Item[] => [{ mark: 'T', values, ...(loose ? { loose } : {}) }]

  for (const { id, name } of [...sites].sort((a, b) => b.name.length - a.name.length)) {
    const parts = shortName(name).toLowerCase().split(/[\s.-]+/u).filter(Boolean)
    if (parts.length && parts.every(part => text.includes(part))) swap(`(?<![\\p{L}\\p{N}])${parts.map(escape).join('[\\s.-]*')}(?![\\p{L}\\p{N}])`, () => [{ mark: 'S', values: [], siteIds: [id] }])
  }

  swap(`(?<!\\d)\\d{1,2}:\\d{2}(?:\\s*[ap]\\.?m\\b\\.?)?|(?<![\\d.])\\d{1,2}\\s*[ap]\\.?m\\b\\.?|\\b(?:noon|midday|midnight)\\b|中午|` +
    `(?:${number})\\s*o'clock|\\b(?:half|quarter)\\s+(?:past|to)\\s+(?:${number})|(?<!站)(?:${number})點(?:半|整|(?:${number})分?)?(?!鐘頭)`,
  () => [{ mark: 'C', values: [] }])

  const hours = '(?:hours?|hrs?|h)\\b|個?(?:小時|鐘頭)|個鐘'
  swap(`(?<![\\d.,])(${number}|\\ban?)[\\s-]*(?:hours?|hrs?|h|個?(?:小時|鐘頭))\\s*(?:and|又|零)?\\s*(${number})[\\s-]*(?:(?:minutes?|mins?|m)\\b|分鐘?)`,
    (hour, minute) => time(whole(amounts(hour).flatMap(h => amounts(minute).map(m => h * 60 + m)))))
  swap('(?<![\\d.,])(\\d{1,2})h(\\d{2})(?!\\w)', (hour, minute) => time([Number(hour) * 60 + Number(minute)]))
  swap(`(${number}|\\ban?)\\s+(?:(?:hours?|hrs?)\\s+and\\s+(?:a\\s+)?(half|quarter)|and\\s+a\\s+(half|quarter)\\s+(?:hours?|hrs?))\\b`,
    (hour, after, before) => time(whole(amounts(hour).map(h => h * 60 + ((after ?? before) === 'half' ? 30 : 15)))))
  swap(`(${number})(?:個半(?:小時|鐘頭|鐘)|個?(?:小時|鐘頭)半)`, hour => time(whole(amounts(hour).map(h => h * 60 + 30))))
  const part = ([above, ...more]: number[], [below, ...others]: number[]) => time(!more.length && !others.length && above < below ? whole([60 * above / below]) : [])
  swap(`(${number})\\s*分之\\s*(${number})個?(?:小時|鐘頭)`, (below, above) => part(amounts(above), amounts(below)))
  swap('(?<![\\d.,/])(\\d{1,2})\\s*/\\s*(\\d{1,2})\\s*(?:of\\s+)?(?:an?\\s+)?(?:hour|hr)\\b', (above, below) => part([Number(above)], [Number(below)]))
  swap(`\\b(?:(an?|one|two|three|four|five)[\\s-]+)?(${parts.slice(1).join('|')})s?\\s+of\\s+an\\s+hour\\b`, (above, below) => part(amounts(above ?? 'a'), [parts.indexOf(below!) + 2]))
  swap(`(?<![\\d.,/])(\\d+\\.\\d+)\\s+of\\s+an\\s+hour\\b`, value => time(whole([Number(value) * 60])))
  swap('\\bhalf[\\s-]+(?:of\\s+)?(?:an?[\\s-]+)?(?:hour|hr)\\b|半個?(?:小時|鐘頭|鐘)', () => time([30]))
  swap('\\bthree[\\s-]quarters\\s+of\\s+an\\s+hour\\b|三刻鐘', () => time([45]))
  swap('\\b(?:a\\s+)?quarter[\\s-]+(?:of\\s+an\\s+)?hour\\b|一刻鐘', () => time([15]))
  swap('\\b(?:a\\s+)?couple(?:\\s+of)?\\s+(minutes|mins|hours|hrs)\\b', unit => time([unit!.startsWith('h') ? 120 : 2], true))
  swap('\\b(?:a\\s+)?(?:few|several|some)\\s+(?:more\\s+)?(?:minutes|mins|hours|hrs)\\b|(?<![一二兩三四五六七八九十百])[幾數好]+十?(?:分鐘|個?(?:小時|鐘頭))|個把(?:小時|鐘頭)', () => time([], true))
  swap(`(?:${number})個多(?:小時|鐘頭)`, () => time([], true))
  const more = '(?:\\s*(?:more|extra|additional|full|whole|solid)\\s+)?'
  swap(`${span}${loosely}${more}[\\s-]*(?:${hours})`, (first, last, rough) => time(between(first, last!, rough, 60), !!rough))
  swap(`${span}${loosely}${more}[\\s-]*(?:(?:minutes?|mins?)\\b|分鐘|分(?=$|[^\\p{Script=Han}]|[後內左才就了到前可修以之的]))`,
    (first, last, rough) => time(between(first, last!, rough), !!rough))
  swap(`(?<![\\d.,])(${arabic})m\\b`, value => time(whole(amounts(value)), true))
  // "The better part of an hour" is not an hour.
  swap('(?<!(?:\\b(?:part|most|much|bulk|fraction|percent)|[\\d%])\\s+of\\s+)\\b(?:an?|another|(?:the\\s+)?next)\\s+(?:full\\s+|whole\\s+|solid\\s+)?(?:hour|hr)\\b', () => time([60]))
  swap('(?<!\\b(?:wait|just|hold\\s+on|hang\\s+on|give\\s+(?:me|us)|half)\\s+)\\b(?:an?|another|(?:the\\s+)?next)\\s+(?:full\\s+|whole\\s+)?(?:minute|min)\\b', () => time([1]))
  // "20 minutes plus 20 minutes" is 40. Without a word that adds them up, two times stay two times.
  const sum = /([\ue000-\uf8ff])\s*(?:(?:(?:plus|\+|and|then)\s+)?another|plus|\+|再加上?|加上?)\s*([\ue000-\uf8ff])/u
  for (let match = sum.exec(text); match; match = sum.exec(text)) {
    const both = [match[1], match[2]].map(character => found[character.charCodeAt(0) - 0xe000])
    const exact = both.every(item => item.mark === 'T' && item.values.length === 1 && !item.loose)
    text = text.replace(sum, exact ? put({ mark: 'T', values: [both[0].values[0] + both[1].values[0]] }) : `$1 $2 +`)
  }
  swap('\\b(?:for\\s+)?(?:(?:all|the\\s+whole|the\\s+entire|the\\s+full|a\\s+full)\\s+day(?:\\s+long)?|(?:the\\s+)?(?:rest|remainder)\\s+of\\s+(?:the\\s+day|today)|the\\s+day(?!\\s+(?:after|before)))\\b|' +
    '\\b(?:un)?till?\\s+(?:tomorrow|next\\s+week|(?:the\\s+)?end\\s+of\\s+(?:the\\s+)?day)\\b|一?整天|全天|整日|全日|到明天|明天才(?:能|會|可以)*(?:修好|好|回來|修)',
  () => [{ mark: 'D', values: [] }])

  const counted = (mark: 'P' | 'M', nouns: string) => swap(
    `((?:\\b(?:an?\\s+)?(?:extra|additional|another|plus)\\s+|\\+\\s*)?)(?<!(?:sites?|站點?)\\s*)${span}${loosely}(${describing})[\\s-]*(?:${nouns})((?:\\s+(?:more|extra)\\b)?)`,
    (before, first, last, rough, inside, after) => [{ mark, values: between(first, last!, rough),
      ...(before || after || new RegExp(adding, 'u').test(inside!) ? { more: true } : {}), ...(rough || /dozen/u.test(last!) ? { loose: true } : {}) }])
  counted('P', people)
  counted('M', meals)
  swap(`(?<![\\d.,])(${number})\\s+(?:more|extra)\\b`, value => [{ mark: 'P', values: whole(amounts(value)), more: true, loose: true }])

  const vans = (loose: boolean, ...values: (string | undefined)[]): Item[] => values.flatMap(value => value === undefined ? [] : amounts(value))
    .map(value => ({ mark: 'V' as const, values: [value], ...(loose ? { loose } : {}) }))
  const van = '(?:vans?|trucks?|vehicles?|reefers?|lorry|lorries)'
  swap(`(?<!\\btow\\s*)\\b${van}\\s*(?:#|no\\.?\\s|number\\s|-)?\\s*(${number})(?:\\s*(?:,|and|&|or|/)\\s*(${number}))?(?:\\s*(?:,|and|&|or|/)\\s*(${number}))?(?!\\w)`,
    (...values) => vans(false, ...values))
  swap(`\\b(${ordinals.join('|')}|\\d+(?:st|nd|rd|th))\\s+(?:refrigerated\\s+|delivery\\s+)?${van}\\b(?!\\s+(?:breakdown|delay|accident))`,
    value => [{ mark: 'V', values: [ordinals.indexOf(value!) + 1 || parseInt(value!)] }])
  swap(`(?:#|\\bno\\.?\\s|\\bnumber\\s)\\s*(${number})\\s+${van}\\b`, value => vans(false, value))
  swap(`(?:(${number})號?\\s*(?:[、,和跟與及或]|還是)\\s*)?(${number})\\s*號\\s*(?:[那這][台輛部])?${vehicle}`, (...values) => vans(false, ...values))
  swap(`第\\s*(${number})\\s*[台輛部](?:\\s*${vehicle})?`, value => vans(false, value))
  swap(`車輛?\\s*(\\d+)\\s*號?(?![\\d台輛部個天日次人份名位])|車輛?(${number})號`, (...values) => vans(false, ...values))

  const site = (loose: boolean, ...values: (string | undefined)[]): Item[] => values.flatMap(value => value === undefined ? [] : amounts(value))
    .map(value => ({ mark: 'S' as const, values: [value], siteIds: [`site-${value}`], ...(loose ? { loose } : {}) }))
  swap(`\\bsites?\\s*(?:#|no\\.?\\s|number\\s|-)?\\s*(${number})(?:\\s*(?:,|and|&|or|/)\\s*(${number}))?(?!\\w)`, (...values) => site(false, ...values))
  swap(`站點?\\s*(${number})(?:\\s*號)?|(${number})\\s*號\\s*站點?`, (...values) => site(false, ...values))
  swap(`第\\s*(${number})\\s*站`, value => site(true, value))
  swap(`(?<![\\d月])(${number})\\s*號(?![線門]|公路|出口|省道|國道|路)`, value => vans(true, value))

  // Half a site name still tells us which one to ask about.
  const named = new Map<string, string[]>()
  for (const { id, name } of sites) {
    for (const word of shortName(name).toLowerCase().split(/[^\p{L}]+/u)) {
      if (word.length > 3 && !common.has(word) && text.includes(word)) named.set(word, [...named.get(word) ?? [], id])
    }
  }
  for (const [word, siteIds] of named) swap(`(?<![\\p{L}\\p{N}])${escape(word)}(?![\\p{L}\\p{N}])`, () => [{ mark: 'S', values: [], siteIds, loose: true }])

  const items: Item[] = []
  text = text.replace(/[\ue000-\uf8ff]/gu, character => {
    const item = found[character.charCodeAt(0) - 0xe000]
    items.push(item)
    return item.mark
  }).replace(/\s+(?=\p{Script=Han})|(?<=\p{Script=Han})\s+/gu, '').replace(/\s+/gu, ' ').trim()
  return { text, items }
}
