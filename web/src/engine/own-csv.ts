import type { Point } from './model'
import { area, cityShare, limits, nameKey, newPlace } from './own-day'
import type { Place, Setup } from './own-day'
import { readNumber } from './numbers'
import { neighbourhoods } from './world'

export const columns = ['name', 'neighbourhood', 'lat', 'lng', 'meals', 'opens', 'closes', 'low_income_percent'] as const
export type Column = typeof columns[number]

/** Column names people already use, in English and Chinese. Case, spaces and punctuation do not matter. */
const headings: Record<Column, string[]> = {
  name: ['name', 'site', 'site name', 'location', '站名', '站點', '站點名稱', '名稱', '地點', '据点', '站点', '名称'],
  neighbourhood: ['neighbourhood', 'neighborhood', 'area', 'community', '社區', '鄰里', '街區', '社区'],
  lat: ['lat', 'latitude', '緯度', '纬度'],
  lng: ['lng', 'lon', 'long', 'longitude', '經度', '经度'],
  meals: ['meals', 'meals needed', 'requests', 'people', 'portions', 'quantity', '份數', '需要份數', '餐數', '人數', '需求', '份数', '人数'],
  opens: ['opens', 'open', 'opens at', 'opening', 'from', 'start', '開始', '開放', '開門', '開始時間', '开始', '开门'],
  closes: ['closes', 'close', 'closes at', 'closing', 'to', 'until', 'end', '結束', '關門', '關閉', '結束時間', '结束', '关门'],
  low_income_percent: ['low income percent', 'low income', 'low income share', 'low income %', '低收入比例', '低收入', '低收入百分比'],
}
const chinese: Record<Column, string> = {
  name: '站名', neighbourhood: '社區', lat: '緯度', lng: '經度', meals: '份數', opens: '開始', closes: '結束', low_income_percent: '低收入比例',
}
const plain = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/\(\d+\)\s*$/u, '').replace(/[^\p{L}\p{N}]/gu, '')

function separatorOf(source: string) {
  const first = source.slice(0, source.search(/[\r\n]|$/u))
  return ['\t', ';', ','].reduce((best, mark) => first.split(mark).length > first.split(best).length ? mark : best)
}

/** Splits comma, tab or semicolon separated text. `quotes` says which cells had quotes, and `line` is the row number a spreadsheet shows. */
export function readTable(text: string) {
  const source = text.replace(/^\ufeff/u, '')
  const separator = separatorOf(source)
  const rows: { line: number; cells: string[]; quotes: boolean[] }[] = []
  let cells: string[] = []
  let quotes: boolean[] = []
  let cell = ''
  let quoted = false
  let hadQuotes = false
  let line = 1
  const endCell = () => {
    cells.push(cell.trim())
    quotes.push(hadQuotes)
    cell = ''
    hadQuotes = false
  }
  const endRow = () => {
    endCell()
    if (cells.some(Boolean)) rows.push({ line, cells, quotes })
    cells = []
    quotes = []
    line++
  }
  for (let index = 0; index < source.length; index++) {
    const character = source[index]
    if (quoted) {
      if (character !== '"') cell += character
      else if (source[index + 1] === '"') { cell += '"'; index++ }
      else quoted = false
    } else if (character === '"' && !cell.trim()) { quoted = hadQuotes = true; cell = '' }
    else if (character === separator) endCell()
    else if (character === '\n' || character === '\r') {
      if (character === '\r' && source[index + 1] === '\n') index++
      endRow()
    } else cell += character
  }
  if (cell || cells.length) endRow()
  return rows
}

/** Minutes after midnight from "8:30", "8:30 PM", "0830", "9", "下午1點半" or a spreadsheet's fraction of a day. */
export function readTime(text: string) {
  const value = text.normalize('NFKC').toLowerCase().replace(/[\s.](?!\d)|\s/gu, '').replace(/[點点時时]/u, ':').replace(/:半$/u, ':30').replace(/分$/u, '')
  if (/^0?\.\d+$/u.test(value)) {
    const minute = Math.round(Number(value) * 1440)
    // The last seconds of a day would round to midnight on the next one.
    return minute < 1440 ? minute : undefined
  }
  const parts = /^(上午|下午)?(\d{1,2}?)(?::?(\d{2}))?(?::[0-5]\d)?:?(am|pm)?$/u.exec(value)
  if (!parts || parts[1] && parts[4]) return undefined
  const half = parts[1] === '上午' ? 'am' : parts[1] === '下午' ? 'pm' : parts[4]
  const [hour, minutes] = [Number(parts[2]), Number(parts[3] ?? 0)]
  if (minutes > 59 || (half ? hour < 1 && half === 'pm' || hour > 12 : hour > 23)) return undefined
  return (half ? hour % 12 + (half === 'pm' ? 12 : 0) : hour) * 60 + minutes
}

const pairsOf = (text: string) => new Set(Array.from({ length: Math.max(0, text.length - 1) }, (_, index) => text.slice(index, index + 2)))

const wordsOf = (text: string) => text.toLowerCase().split(/[^\p{L}]+/u).filter(word => word.length > 3)

/** The neighbourhoods whose names look most like `text`, best first. Sharing a whole word counts most. */
export function closestAreas(text: string, count = 3) {
  const wanted = plain(text)
  const pairs = pairsOf(wanted)
  const words = wordsOf(text)
  return neighbourhoods.map(({ id, name }) => {
    const candidate = plain(name)
    const other = pairsOf(candidate)
    const shared = [...pairs].filter(pair => other.has(pair)).length
    return { id, score: 2 * shared / Math.max(1, pairs.size + other.size) + (wanted.length > 2 && candidate.includes(wanted) ? 1 : 0) +
      (wordsOf(name).some(word => words.includes(word)) ? .5 : 0) }
  }).filter(({ score }) => score > .5).sort((a, b) => b.score - a.score).slice(0, count).map(({ id }) => id)
}
export const findArea = (text: string) => neighbourhoods.find(item => plain(item.name) === plain(text))

export type Problem = {
  line: number; column: Column; value: string; name: string
  code: 'missing' | 'empty' | 'number' | 'percent' | 'time' | 'order' | 'unknown-area' | 'coordinates' | 'outside' | 'long' | 'repeated' | 'twice' | 'split'
  /** Neighbourhoods to choose from, and the site to add once one is chosen. */
  areas?: number[]; draft?: Omit<Place, 'neighbourhoodId' | 'point' | 'id'>
}
export type Imported = { setup: Setup; added: number; updated: number; full: number[]; problems: Problem[] }

/**
 * Adds the sites in a table to `setup`. A row whose name is already on the list updates that site and leaves its
 * empty cells as they were. A row with a problem is left out and explained, and the others still go in.
 */
export function importSites(text: string, setup: Setup, locate: (point: Point) => number | undefined): Imported {
  const [header, ...rows] = readTable(text)
  const position = Object.fromEntries(columns.map(column => [column,
    header?.cells.findIndex(cell => headings[column].some(heading => plain(heading) === plain(cell))) ?? -1])) as Record<Column, number>
  const has = (...wanted: Column[]) => wanted.every(column => position[column] >= 0)
  const result: Imported = { setup: { ...setup, sites: [...setup.sites] }, added: 0, updated: 0, full: [], problems: [] }
  const lacking = [!has('name') && 'name', !has('meals') && 'meals'].filter(Boolean) as Column[]
  if (lacking.length) {
    return { ...result, problems: lacking.map(column => ({ line: header?.line ?? 1, column, value: '', name: '', code: 'missing' })) }
  }
  const twice = columns.flatMap<Problem>(column => {
    const alike = header.cells.filter(cell => headings[column].some(heading => plain(heading) === plain(cell)))
    return alike.length > 1 ? [{ line: header.line, column, value: alike.join(' / '), name: '', code: 'twice' }] : []
  })
  if (twice.length) return { ...result, problems: twice }
  const commas = separatorOf(text) === ','
  const { sites } = result.setup
  const seen = new Map<string, number>()

  for (const { line, cells, quotes } of rows) {
    // A leading quote only keeps spreadsheets from running a cell as a formula.
    const read = (column: Column) => (cells[position[column]] ?? '').replace(/^'(?=[=+\-@])/u, '')
    const given = read('name')
    const known = sites.findIndex(site => nameKey(site.name) === nameKey(given))
    const before = known >= 0 ? sites[known] : undefined
    const found: Problem[] = []
    const fail = (column: Column, code: Problem['code'], more?: Partial<Problem>) => {
      found.push({ line, column, code, value: read(column), name: given, ...more })
    }
    const number = (text: string, max: number, decimals?: boolean) => {
      const value = readNumber(text, decimals)
      return value !== undefined && value <= max ? value : undefined
    }

    if (!given) fail('name', 'empty')
    else if (given.length > limits.name) fail('name', 'long')
    else if (seen.has(nameKey(given))) fail('name', 'repeated', { value: String(seen.get(nameKey(given))) })
    seen.set(nameKey(given), seen.get(nameKey(given)) ?? line)

    // Without quotes "1,000" becomes two cells, and one meal would be read. Quotes around either cell settle that they are two.
    // Next to a column that is not read, such as notes, nobody would see the lost end of a number.
    const [first, next] = [position.meals, position.meals + 1].map(at => (cells[at] ?? '').normalize('NFKC'))
    const shown = Object.values(position).includes(position.meals + 1)
    const divided = commas && !quotes[position.meals] && !quotes[position.meals + 1] && /^[1-9]\d{0,2}$/u.test(first) && /^\d{3}$/u.test(next) &&
      (next === '000' || !shown || position.opens === position.meals + 1 && (next < '600' || first.length === 1))
    const meals = number(read('meals'), limits.siteMeals)
    if (divided || cells.slice(header.cells.length).some(Boolean)) fail('meals', 'split', { value: divided ? `${first},${next}` : '' })
    else if (meals === undefined) fail('meals', read('meals') ? 'number' : 'empty')
    const share = read('low_income_percent') ? number(read('low_income_percent').replace(/[%％]$/u, ''), 100, true) : before?.lowIncome ?? null
    if (share === undefined) fail('low_income_percent', 'percent')
    const [opens, closes] = (['opens', 'closes'] as const).map(column => {
      if (!read(column)) return before?.[column] ?? (column === 'opens' ? 540 : 720)
      const minute = readTime(read(column))
      if (minute === undefined) fail(column, 'time')
      return minute
    })
    if (opens !== undefined && closes !== undefined && opens >= closes) fail('closes', 'order', { value: read('closes') || clock(closes) })

    let spot: { neighbourhoodId: number; point: Point } | undefined
    if (read('lat') || read('lng')) {
      const point: Point = [Number(read('lng') || NaN), Number(read('lat') || NaN)]
      const neighbourhoodId = point.every(Number.isFinite) ? locate(point) : undefined
      if (neighbourhoodId !== undefined) spot = { neighbourhoodId, point }
      else if (point.every(Number.isFinite)) fail('lat', 'outside', { value: `${read('lat')}, ${read('lng')}` })
      else fail('lat', 'coordinates', { value: `${read('lat')}, ${read('lng')}` })
    } else if (read('neighbourhood')) {
      const match = findArea(read('neighbourhood'))
      if (match) spot = { neighbourhoodId: match.id, point: match.point }
      else fail('neighbourhood', 'unknown-area', { areas: closestAreas(read('neighbourhood')) })
    } else if (before) spot = before
    else fail('neighbourhood', 'empty')

    const filled = { name: given, meals: meals ?? null, opens: opens ?? null, closes: closes ?? null, lowIncome: share ?? null }
    if (found.length || !spot) {
      if (found.length === 1 && found[0].areas?.length) found[0].draft = filled
      result.problems.push(...found)
      continue
    }
    if (!before && sites.length >= limits.sites) { result.full.push(line); continue }
    const site = { ...(before ?? newPlace(result.setup, spot.neighbourhoodId, spot.point)), ...filled,
      neighbourhoodId: spot.neighbourhoodId, point: spot.point, lowIncome: filled.lowIncome ?? cityShare(spot.neighbourhoodId) }
    if (before) { sites[known] = site; result.updated++ }
    else { sites.push(site); result.added++ }
  }
  return result
}

/** Adds a row that only lacked its neighbourhood. */
export function placeDraft(setup: Setup, { draft }: Problem, neighbourhoodId: number): Setup {
  const { point } = area(neighbourhoodId)!
  const known = setup.sites.findIndex(site => nameKey(site.name) === nameKey(draft!.name))
  const base = known >= 0 ? setup.sites[known] : newPlace(setup, neighbourhoodId, point)
  const site = { ...base, ...draft!, neighbourhoodId, point, lowIncome: draft!.lowIncome ?? cityShare(neighbourhoodId) }
  return { ...setup, sites: known >= 0 ? setup.sites.with(known, site) : [...setup.sites, site] }
}

/** Quotes a cell. Text that a spreadsheet could run as a formula gets a leading quote. */
const cell = (value: string | number) => {
  const text = typeof value === 'string' && /^[=+\-@\t\r]/u.test(value) ? `'${value}` : String(value)
  return /[",;\r\n\t]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}
const clock = (minutes: number | null) => minutes === null ? '' : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`

function writeTable(wanted: Column[], rows: (string | number)[][], zh: boolean) {
  // The mark at the front tells Excel that the file is UTF-8, which Chinese names need.
  return `\ufeff${[wanted.map(column => zh ? chinese[column] : column), ...rows].map(row => row.map(cell).join(',')).join('\r\n')}\r\n`
}

export const writeSites = (sites: Place[], zh = false) => writeTable([...columns], sites.map(site => [
  site.name, area(site.neighbourhoodId)!.name, site.point[1], site.point[0], site.meals ?? '', clock(site.opens), clock(site.closes), site.lowIncome ?? '',
]), zh)

export const templateSites = (zh = false) => writeTable(['name', 'neighbourhood', 'meals', 'opens', 'closes', 'low_income_percent'], zh
  ? [['教會廚房', 'Annex', 60, '9:00', '12:00', 20], ['社區中心', 'Thorncliffe Park', 85, '9:30', '12:30', '']]
  : [['Church kitchen', 'Annex', 60, '9:00', '12:00', 20], ['Community centre', 'Thorncliffe Park', 85, '9:30', '12:30', '']], zh)

/** Spreadsheets save text in several encodings. UTF-8 is tried first, then the ones Excel uses. */
export function decodeFile(bytes: ArrayBuffer) {
  const start = new Uint8Array(bytes.slice(0, 2))
  const marked = start[0] === 0xff && start[1] === 0xfe ? 'utf-16le' : start[0] === 0xfe && start[1] === 0xff ? 'utf-16be' : undefined
  for (const encoding of marked ? [marked] : ['utf-8', 'big5']) {
    try { return new TextDecoder(encoding, { fatal: true }).decode(bytes) } catch { /* Try the next one. */ }
  }
  return new TextDecoder('windows-1252').decode(bytes)
}
