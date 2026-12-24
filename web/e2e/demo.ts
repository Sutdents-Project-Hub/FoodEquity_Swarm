import type { Page } from '@playwright/test'
import summary from '../bench/results/summary.json' with { type: 'json' }
import { createDay, dispatch, nextStop } from '../src/engine/coordinator'
import type { Command, DayState } from '../src/engine/coordinator'
import { forecastDay, reviewOptions, step } from '../src/engine/forecast'
import { outstanding, total } from '../src/engine/model'
import type { Plan, Policy, Routing } from '../src/engine/model'
import { parameters } from '../src/engine/parameters'

/** Every number the browser tests expect comes from the engine or the recorded runs, never from a copy in the test. */
const count = (value: number, digits = 0) => new Intl.NumberFormat('en-CA', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value)
const waitingAt = (plan: Plan, siteId: string) => {
  const entry = plan.unmet.find(item => item.siteId === siteId)
  return (entry?.lowIncome ?? 0) + (entry?.other ?? 0)
}
const waiting = (plan: Plan) => plan.unmet.reduce((sum, entry) => sum + entry.lowIncome + entry.other, 0)

const morning = createDay()
const setback = step({ day: morning }, { type: 'disrupt', change: { type: 'breakdown', vanId: 'van-2' } })
const broken = setback.day
const { before, unchanged } = forecastDay(setback)
const reviewed = dispatch(broken, { type: 'plan', options: reviewOptions(broken) })
const [first, revised] = reviewed.reviewTrace!.plans
const { sites } = morning.snapshot.world
const requested = sites.reduce((sum, site) => sum + total(outstanding(site, [])), 0)
const changed = (from: Plan, to: Plan) => {
  const differences = sites.map(site => waitingAt(to, site.id) - waitingAt(from, site.id))
  return { worse: differences.filter(value => value > 0).length, better: differences.filter(value => value < 0).length }
}
const approved = dispatch(reviewed, { type: 'approve', taskId: reviewed.reviewTrace!.taskId })
const openingStop = approved.snapshot.world.vans.map(van => nextStop(approved, van.id))
  .filter(stop => stop !== undefined).sort((a, b) => a.arrive - b.arrive)[0]
const limit = reviewOptions(broken).dailyBudget!
const inForce = { onTime: count(revised.metrics.onTime), waiting: count(waiting(revised)), cost: count(revised.metrics.cost, 2), limit: count(limit, 2) }

export const demo = {
  requested: count(requested),
  before: count(waiting(before!)),
  unchanged: count(waiting(unchanged!)),
  replanned: count(waiting(first)),
  saved: count(waiting(unchanged!) - waiting(first)),
  affected: changed(before!, unchanged!),
  recovered: changed(unchanged!, first),
  review: {
    first: { onTime: count(first.metrics.onTime), waiting: count(waiting(first)), wasted: count(first.metrics.discarded) },
    revised: { onTime: count(revised.metrics.onTime), waiting: count(waiting(revised)), wasted: count(revised.metrics.discarded) },
    over: count(first.metrics.cost - limit, 2),
    difference: count(first.metrics.cost - revised.metrics.cost, 2),
    extraWaiting: count(waiting(revised) - waiting(first)),
    raisedLimit: count(Math.ceil(first.metrics.cost * 100) / 100, 2),
  },
  /** The approved plan after the setback, as drivers follow it. */
  inForce,
  /** People waiting once the first van hands over only `delivered` of the meals planned for its first stop. */
  afterShortDelivery: (delivered: number) =>
    count(waiting(revised) + openingStop.portions.reduce((sum, portion) => sum + portion.meals, 0) - delivered),
}

const run = (start: DayState, ...commands: Command[]) => commands.reduce(dispatch, start)
const handOver = (day: DayState, vanId: string, meals?: number) => {
  const stop = nextStop(day, vanId)!
  const wait = stop.arrive - day.snapshot.world.now
  return run(day, ...(wait > 0 ? [{ type: 'advance', minutes: wait } as const] : []),
    { type: 'deliver', vanId, stopId: stop.id, meals: meals ?? stop.portions.reduce((sum, portion) => sum + portion.meals, 0) })
}
const outForTheDay = (vanId: string): Command => ({ type: 'disrupt', change: { type: 'breakdown', vanId } })
const closeAt = (day: DayState): Command => ({ type: 'advance', minutes: parameters.end - day.snapshot.world.now })
const noLimit: Command = { type: 'plan', options: { ...reviewOptions(broken), dailyBudget: undefined } }
const saved = (day: DayState) => ({ format: 1, world: day.initialWorld, commands: day.commands })

const returned = run(approved, { type: 'plan', options: { ...reviewOptions(broken), policy: 'equal', dailyBudget: 0 } })
const noVans = run(broken, ...['van-1', 'van-3', 'van-4'].map(outForTheDay), noLimit)
const openingVan = approved.snapshot.world.vans.map(van => ({ id: van.id, stop: nextStop(approved, van.id) }))
  .find(({ stop }) => stop?.id === openingStop.id)!.id
const short = handOver(approved, openingVan, 98)
const closed = run(short, closeAt(short))
const calm = run(morning, noLimit)
let lateVans = run(calm, { type: 'approve', taskId: calm.reviewTrace!.taskId })
const startedAll = lateVans
while (nextStop(lateVans, 'van-4')) lateVans = handOver(lateVans, 'van-4')

/** Saved days that take many steps to reach by hand. The page opens them like any saved day. */
export const sessions = { returned: saved(returned), noVans: saved(noVans), closed: saved(closed), started: saved(startedAll), held: saved(lateVans) }
export const closedDay = { delivered: count(98), missed: count(requested - 98) }
export const openSession = async (page: Page, session: unknown, language = 'en') => {
  await page.addInitScript(([session, language]) => {
    if (sessionStorage.getItem('opened')) return
    sessionStorage.setItem('opened', 'yes')
    localStorage.setItem('foodequity-session-v1', session)
    localStorage.setItem('foodequity-language', language)
  }, [JSON.stringify(session), language])
}

/** Days on which a fifth van delivered more, the same or fewer meals on time, from the recorded 200 days. */
export function fifthVanDays(rule: Policy, routing: Routing) {
  const { comparison } = summary.backup.find(item => item.comparison.reference === `four-vans/${rule}/${routing}`)!
  const [better, worse] = [comparison.referenceFewerMealsOn.length, comparison.comparisonFewerMealsOn.length]
  return { better, same: summary.days - better - worse, worse }
}

/** What one site asks for on day two when nothing was delivered on day one. */
export function secondDayRequests(name: string) {
  const closed: DayState = dispatch(morning, { type: 'advance', minutes: parameters.end - morning.snapshot.world.now })
  const site = dispatch(closed, { type: 'next-day' }).snapshot.world.sites.find(item => item.name.endsWith(name))!
  return total(outstanding(site, []))
}

/** Mean on-time meals van teamwork adds over another way of planning, from the recorded 200 days. */
export function onTimeGain(rule: Policy, reference: Routing) {
  const comparison = summary.routingComparisons.find(item =>
    item.reference === `four-vans/${rule}/${reference}` && item.comparison === `four-vans/${rule}/swarm`)!
  return comparison.differences.onTime.mean
}
export const oneDecimal = (value: number) => count(value, 1)
export const wasteOf = (rule: Policy, routing: Routing) => summary.byCombination[`four-vans/${rule}/${routing}` as const].discarded.mean

/** Full-page captures briefly resize headless Chromium to one pixel, so grow the window to the page instead. */
export async function capture(page: Page, path: string) {
  const viewport = page.viewportSize()!
  const height = await page.evaluate(() => document.documentElement.scrollHeight)
  await page.setViewportSize({ width: viewport.width, height: Math.max(height, viewport.height) })
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
  await page.screenshot({ path, animations: 'disabled' })
  await page.setViewportSize(viewport)
}
