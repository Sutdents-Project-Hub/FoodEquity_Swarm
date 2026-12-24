import type { Disruption, Plan, Policy, Routing, Site, Unmet } from '../engine'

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
  const waiting = (count: number) => t(`${n(count)} ${count === 1 ? 'person' : 'people'} still waiting`, `還有 ${n(count)} 人等餐`)
  return { t, n, cash, pct, time, locale, rule, ruleNote, routing, van, waiting }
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
    vehicle: t('The van carrying these meals is out of service.', '載這些餐點的車輛無法出車。'),
    unplanned: t('More guests came than the plan expected.', '來的人比原先安排的多。'),
  }[code]
}

/** Where the low-income figures come from. `share` is counted from the requests on screen. */
export const lowIncomeNote = ({ t, pct }: Words, share?: number) => share === undefined
  ? t('Low-income need is an estimate from each neighbourhood’s census rate (2020 incomes). Nobody’s income is recorded.',
    '低收入需求是用各社區的普查比例估算（2020 年所得），不記錄任何人的收入。')
  : t(`Low-income need is an estimate from each neighbourhood’s census rate (2020 incomes), ${pct(share)} of today’s requests. Nobody’s income is recorded.`,
    `低收入需求是用各社區的普查比例估算（2020 年所得），占今天需求的 ${pct(share)}，不記錄任何人的收入。`)

export const wasted = (plan: Plan | undefined) => plan?.metrics.discarded ?? 0

export const plannedWait = (plan: Plan | undefined) => plan
  ? plan.unmet.reduce((sum, site) => sum + site.lowIncome + site.other, 0)
  : 0

export const siteWait = (plan: Plan, site: Site) => {
  const need = plan.unmet.find(item => item.siteId === site.id)
  return (need?.lowIncome ?? 0) + (need?.other ?? 0)
}
