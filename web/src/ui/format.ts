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
    'low-income': t('Low-income first', '低收入家庭優先'),
    welfare: t('Greatest benefit', '優先照顧最需要的人'),
  })[policy]
  const routing = (method: Routing) => ({
    fixed: t('Original routes', '沿用原路線'), central: t('Central planning', '集中規劃'), swarm: t('Van teamwork', '車隊協作'),
  })[method]
  const van = (id: string) => t(`Van ${n(Number(id.split('-').at(-1)))}`, `${n(Number(id.split('-').at(-1)))} 號車`)
  const waiting = (count: number) => t(`${n(count)} ${count === 1 ? 'person' : 'people'} still waiting`, `還有 ${n(count)} 人等餐`)
  return { t, n, cash, pct, time, locale, rule, routing, van, waiting }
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

export function explanation(code: Unmet['code'], { t }: Words) {
  return {
    supply: t('There are fewer meals than requests.', '現有餐點供不應求。'),
    share: t('Some meals go to other sites under this rule.', '依這套分配規則，部分餐點會送往其他站點。'),
    window: t('A van cannot get there while the site is open.', '車輛無法在站點開放時抵達。'),
    expiry: t('The meals would expire before arrival.', '餐點送達前就會超過保存期限。'),
    capacity: t('The vans cannot carry more in time.', '車輛來不及再多送一趟。'),
    'stock-timing': t('The meals are ready too late for this stop.', '餐點備妥時已來不及送到本站。'),
    fixed: t('The original routes cannot cover this stop.', '原有路線無法供應本站。'),
    budget: t('Reaching this stop would exceed the budget.', '送餐到本站會超出預算。'),
  }[code]
}

export const plannedWait = (plan: Plan | undefined) => plan
  ? plan.unmet.reduce((sum, site) => sum + site.lowIncome + site.other, 0)
  : 0

export const siteWait = (plan: Plan, site: Site) => {
  const need = plan.unmet.find(item => item.siteId === site.id)
  return (need?.lowIncome ?? 0) + (need?.other ?? 0)
}
