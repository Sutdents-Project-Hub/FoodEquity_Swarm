import type { Disruption, Options, Plan, Policy, Routing, Site, Unmet } from '../engine'
import type { Forecast } from '../engine/worker'
import { lowIncomeFactor } from '../engine/parameters'

export type Language = 'en' | 'zh-Hant'
export type Words = ReturnType<typeof words>

export function words(language: Language) {
  const locale = language === 'en' ? 'en-CA' : 'zh-TW'
  const t = (english: string, chinese: string) => language === 'en' ? english : chinese
  const n = (value: number, digits = 0) => new Intl.NumberFormat(locale, { maximumFractionDigits: digits }).format(value)
  const cash = (value: number) => new Intl.NumberFormat(locale, {
    style: 'currency', currency: 'CAD', currencyDisplay: 'narrowSymbol',
  }).format(value)
  const pct = (value: number) => new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(value)
  const time = (minutes: number) => new Intl.DateTimeFormat(locale, {
    hour: 'numeric', minute: '2-digit', timeZone: 'UTC',
  }).format(new Date(minutes * 60_000))
  const rule = (policy: Policy) => ({
    equal: t('Equal shares', '平均分配'),
    'low-income': t('Low-income areas first', '低收入社區優先'),
    welfare: t('Weighted shares', '加權分配'),
  })[policy]
  const ruleNote = (policy: Policy, weight: number) => ({
    equal: t('Sites take turns, one meal at a time.', '各站輪流，一次分一份。'),
    'low-income': t('Estimated low-income need is filled first.', '估計的低收入需求先補足。'),
    welfare: t(`A low-income request counts ${n(weight, 1)} times as much.`, `每份低收入需求以 ${n(weight, 1)} 倍計算。`),
  })[policy]
  const routing = (method: Routing) => ({
    fixed: t('Fixed morning routes', '固定早班路線'), central: t('Central planning', '集中規劃'), swarm: t('Van teamwork', '車隊協作'),
  })[method]
  const van = (id: string) => t(`Van ${n(Number(id.split('-').at(-1)))}`, `${n(Number(id.split('-').at(-1)))} 號車`)
  const batch = (id: string) => id.startsWith('donation') ? t('Extra meals', '臨時捐贈') : t(`Batch ${n(Number(id.split('-').at(-1)))}`, `第 ${n(Number(id.split('-').at(-1)))} 批`)
  const waiting = (count: number) => t(`${n(count)} ${count === 1 ? 'person' : 'people'} still waiting`, `還有 ${n(count)} 人等餐`)
  return { t, n, cash, pct, time, locale, rule, ruleNote, routing, van, batch, waiting }
}

export function siteName(site: Site | undefined) {
  return site?.name.replace(/^Fictional site · /, '') ?? ''
}

export function disruptionName(change: Disruption, w: Words, sites: Site[]) {
  const { t, n, van } = w
  switch (change.type) {
    case 'breakdown': return t(`${van(change.vanId)} breaks down`, `${van(change.vanId)}故障`)
    case 'delay': return t(`${van(change.vanId)} runs late`, `${van(change.vanId)}延誤`)
    case 'surge': return t(`More guests at ${siteName(sites.find(site => site.id === change.siteId))}`, `${siteName(sites.find(site => site.id === change.siteId))} 來了更多人`)
    case 'closure': return t(`Road to ${siteName(sites.find(site => site.id === change.siteId))} closes`, `通往 ${siteName(sites.find(site => site.id === change.siteId))} 的道路封閉`)
    case 'donation': return t(`${n(change.meals)} extra meals arrive`, `多了 ${n(change.meals)} 份捐贈餐點`)
  }
}

/** How the plan-unchanged count is worked out. The rules live in `carryOn` in the engine. */
export function unchangedNote(change: Disruption, { t, n, van }: Words) {
  switch (change.type) {
    case 'breakdown':
      return change.minutes === undefined
        ? t(`Plan unchanged means nobody takes over ${van(change.vanId)}’s stops.`, `「照原方案」是指沒有人接手 ${van(change.vanId)}的站點。`)
        : t(`Plan unchanged means ${van(change.vanId)} restarts ${n(change.minutes)} minutes later and skips stops it can no longer make.`,
          `「照原方案」是指${van(change.vanId)}晚 ${n(change.minutes)} 分鐘再出發，來不及的站點就跳過。`)
    case 'delay':
      return t(`Plan unchanged means ${van(change.vanId)} drives the same route ${n(change.minutes)} minutes late and skips stops it can no longer make.`,
        `「照原方案」是指${van(change.vanId)}路線不變、晚 ${n(change.minutes)} 分鐘，來不及的站點就跳過。`)
    case 'surge': return t('Plan unchanged means every van carries the same meals, so the extra guests wait.', '「照原方案」是指每輛車載的餐點不變，多出來的人只能等。')
    case 'closure': return t('Plan unchanged means the detour also delays later stops on the same van.', '「照原方案」是指路線不變，繞路會拖到同一輛車後面的站點。')
    case 'donation': return t('Plan unchanged means no van collects the new meals.', '「照原方案」是指沒有車去載這批餐點。')
  }
}

export function explanation(code: Unmet['code'], { t }: Words) {
  return {
    supply: t('There are fewer meals than requests.', '今天的餐點不夠分。'),
    share: t('Some meals go to other sites under this rule.', '依這套分配規則，部分餐點會送往其他站點。'),
    window: t('A van cannot get there while the site is open.', '車輛無法在站點開放時抵達。'),
    expiry: t('The meals would expire before arrival.', '餐點送達前就會超過保存期限。'),
    capacity: t('The vans cannot carry more in time.', '車輛來不及再多送一趟。'),
    'stock-timing': t('The meals are ready too late for this stop.', '餐點備妥時已來不及送到本站。'),
    fixed: t('The fixed morning routes do not reach this stop.', '固定早班路線送不到本站。'),
    budget: t('Reaching this stop would exceed the spending limit.', '送餐到本站會超出支出上限。'),
    trips: t('The vans have made all their trips for today.', '車輛今天的趟數都用完了。'),
    vehicle: t('The van carrying these meals is out of service.', '載這些餐點的車輛無法出車。'),
    unplanned: t('More guests came than the plan expected.', '來的人比原先安排的多。'),
    short: t('The driver handed over fewer meals than planned.', '司機實際送達的份數比安排的少。'),
    unconfirmed: t('A drop on this van’s route was not confirmed in time.', '這輛車的路線上，有一站沒有及時登記送達。'),
    unsent: t('No plan was approved for this site today.', '今天沒有核准送往這一站的方案。'),
  }[code]
}

/** Where the low-income figures come from. `share` is counted from the requests on screen. */
export const lowIncomeNote = ({ t, n, pct }: Words, share?: number) => t(
  `Low-income need is simulated: each neighbourhood’s census rate (2020 incomes) times ${n(lowIncomeFactor, 2)}, because we assume food banks serve more low-income people than live nearby on average.`,
  `低收入需求是模擬值：各社區普查比例（2020 年所得）乘以 ${n(lowIncomeFactor, 2)}，因為假設來食物銀行的人低收入比例高於當地居民。`) +
  (share === undefined ? t(' ', '') : t(` That makes ${pct(share)} of today’s requests. `, `今天占需求的 ${pct(share)}。`)) +
  t('Nobody’s income is recorded.', '不記錄任何人的收入。')

/** The same note for a day whose shares a person typed in. */
export const ownIncomeNote = ({ t, pct }: Words, share: number) => t(
  `Low-income need follows the share set for each site, ${pct(share)} of today’s requests. Nobody’s income is recorded.`,
  `低收入需求依你為各站設定的比例計算，今天占需求的 ${pct(share)}。不記錄任何人的收入。`)

/** Why the last review left nothing to approve, with what a person can do about it. */
export const noPlanReason = (blocked: Forecast['blocked'], { dailyBudget }: Options, { t, cash }: Words) =>
  blocked === 'limit' && dailyBudget !== undefined
    ? t(`No delivery fits the ${cash(dailyBudget)} limit. Raise it or remove it.`, `支出上限 ${cash(dailyBudget)} 內排不出方案。可以提高或取消上限。`)
    : blocked === 'trips' ? t('The vans have made all their trips for today, so nobody else can be served.', '車輛今天的趟數都用完了，不能再送其他人。')
    : t('No van can reach another site today. Wait for a repair, or close the day.', '今天沒有車能再送到任何一站。可以等車修好，或結束今天的送餐。')

/** Vans whose next drop can no longer be confirmed, because the site or the shift has ended. */
export const heldNote = (held: { id: string }[], { t, van }: Words) =>
  t(`${held.map(({ id }) => van(id)).join(' and ')} can no longer confirm the next stop.`, `${held.map(({ id }) => van(id)).join('、')}的下一站已經無法登記送達。`)

export const wasted = (plan: Plan | undefined) => plan?.metrics.discarded ?? 0

export const plannedWait = (plan: Plan | undefined) => plan
  ? plan.unmet.reduce((sum, site) => sum + site.lowIncome + site.other, 0)
  : 0

export const siteWait = (plan: Plan, site: Site) => {
  const need = plan.unmet.find(item => item.siteId === site.id)
  return (need?.lowIncome ?? 0) + (need?.other ?? 0)
}
