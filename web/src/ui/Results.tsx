import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Info } from 'lucide-react'
import { loadExperimentSummary, loadSmallCases } from '../data/experiment'
import type { Band, ExperimentSummary, SmallCases } from '../data/experiment'
import type { Policy, Routing } from '../engine'
import { demoRule } from '../engine/parameters'
import { lowIncomeNote } from './format'
import type { Words } from './format'
import { Plate } from './Illustrations'

type Topic = 'rules' | 'reach' | 'waste' | 'cost' | 'backup' | 'best'
type Evidence = { summary: ExperimentSummary; cases: SmallCases }
const policies = ['equal', 'low-income', 'welfare'] as const
const methods = ['fixed', 'central', 'swarm'] as const
const key = (policy: Policy, method: Routing) => `four-vans/${policy}/${method}`

/** The interval decides the wording: when it includes zero, the days do not show a difference. */
const clear = (band?: Band) => !!band?.ci95 && (band.ci95[0] > 0 || band.ci95[1] < 0)
const flip = (band?: Band): Band | undefined => band && {
  mean: band.mean === null ? null : -band.mean, ci95: band.ci95 && [-band.ci95[1], -band.ci95[0]],
}

function DataTable({ caption, head, rows }: { caption: string; head: string[]; rows: ReactNode[][] }) {
  return <div className="table-scroll"><table><caption>{caption}</caption>
    <thead><tr>{head.map(cell => <th key={cell} scope="col">{cell}</th>)}</tr></thead>
    <tbody>{rows.map((cells, row) => <tr key={row}>{cells.map((cell, index) => index ? <td key={index}>{cell}</td> : <th key={index} scope="row">{cell}</th>)}</tr>)}</tbody>
  </table></div>
}

/** One difference from the paired days. Better and worse results get the same size and place. */
function Difference({ band, format, tell, none, w }: {
  band?: Band; format: (value: number) => string; tell: (amount: string, fewer: boolean) => [string, string]; none: string; w: Words;
}) {
  const { t } = w
  if (band?.mean == null) return null
  // "115 fewer" already says which way it went. A sign appears only when the interval crosses zero.
  const certain = clear(band)
  const fewer = band.mean < 0
  const signed = (value: number) => certain ? format(Math.abs(value)) : `${value < 0 ? '−' : '+'}${format(Math.abs(value))}`
  const range = band.ci95 && (certain && fewer ? [...band.ci95].reverse() : band.ci95)
  const [headline, label] = certain ? tell(signed(band.mean), fewer) : [signed(band.mean), none]
  return <div className="difference" data-tone={certain ? fewer ? 'better' : 'worse' : 'even'}>
    <strong>{headline}</strong>
    <span>{label}</span>
    {range && <small>{t('95% interval', '95% 信賴區間')} {range.map(signed).join(t(' to ', ' 到 '))}</small>}
  </div>
}

function HundredDots({ waiting }: { waiting: number }) {
  return <svg className="hundred" aria-hidden="true" viewBox="0 0 240 60">{Array.from({ length: 100 }, (_, index) =>
    <circle key={index} cx={index % 20 * 12 + 6} cy={Math.floor(index / 20) * 12 + 6} r="4.6" fill={index < 100 - waiting ? '#336b62' : '#f2b85f'} stroke="#1f3640" strokeWidth=".9" />)}</svg>
}

function Rules({ summary, w }: { summary: ExperimentSummary; w: Words }) {
  const { t, n, pct, rule, routing } = w
  const rows = policies.map(policy => ({ policy, metric: summary.byCombination[key(policy, 'swarm')],
    total: summary.policyComparisons.find(item => item.reference === key('equal', 'swarm') && item.comparison === key(policy, 'swarm'))?.differences.onTime }))
  const reached = [...rows].sort((a, b) => (b.metric.lowIncomeCoverage.mean ?? 0) - (a.metric.lowIncomeCoverage.mean ?? 0))[0]
  const equal = rows[0].metric.lowIncomeCoverage.mean ?? 0
  return <>
    <p className="results-lead">{t(`“${rule(reached.policy)}” meets ${pct(reached.metric.lowIncomeCoverage.mean ?? 0)} of low-income need, against ${pct(equal)} with “${rule('equal')}”.`,
      `「${rule(reached.policy)}」滿足 ${pct(reached.metric.lowIncomeCoverage.mean ?? 0)} 的低收入需求，「${rule('equal')}」是 ${pct(equal)}。`)}</p>
    <div className="rule-cards">{rows.map(({ policy, metric, total }) => {
      const waiting = 1 - (metric.lowIncomeCoverage.mean ?? 0)
      return <article key={policy}>
        <h3>{rule(policy)}</h3>
        <HundredDots waiting={Math.round(waiting * 100)} />
        <p><strong>{pct(waiting)}</strong> {t('of low-income need still waiting', '的低收入需求還在等')}</p>
        <p className="rule-total">{t('', '平均每天準時送達 ')}<b>{n(metric.onTime.mean ?? 0, 1)}</b> {t('meals on time on an average day', '份')}
          {policy !== 'equal' && total?.mean != null && <small>{clear(total)
            ? t(`${total.mean > 0 ? '+' : '−'}${n(Math.abs(total.mean), 1)} against “${rule('equal')}”`, `和「${rule('equal')}」相比 ${total.mean > 0 ? '+' : '−'}${n(Math.abs(total.mean), 1)}`)
            : t(`No clear difference from “${rule('equal')}”`, `和「${rule('equal')}」看不出差別`)}
            {total.ci95 && ` (${total.ci95.map(value => n(value, 1).replace('-', '−')).join(t(' to ', ' 到 '))})`}</small>}</p>
      </article>
    })}</div>
    <Caveats items={[t('Each dot is one in every 100 low-income requests. Numbers in brackets are 95% intervals.', '每個圓點代表每 100 份低收入需求中的 1 份。括號內是 95% 信賴區間。'), lowIncomeNote(w)]} />
    <details><summary>{t('Open the data', '查看資料表')}</summary>
      <DataTable caption={t(`Means over ${n(summary.days)} simulated days, ${routing('swarm')}`, `${n(summary.days)} 天模擬平均，${routing('swarm')}`)}
        head={[t('Rule', '規則'), t('Low-income need met', '低收入需求滿足率'), t('95% interval', '95% 信賴區間'), t('On-time meals per day', '每天準時送達'), t('95% interval, meals', '95% 信賴區間（份數）')]}
        rows={rows.map(({ policy, metric }) => [rule(policy), pct(metric.lowIncomeCoverage.mean ?? 0), metric.lowIncomeCoverage.ci95?.map(pct).join(' – '),
          n(metric.onTime.mean ?? 0, 1), metric.onTime.ci95?.map(value => n(value, 1)).join(' – ')])} />
    </details>
  </>
}

function Caveats({ items }: { items: (string | false | undefined)[] }) {
  return <ul className="caveats">{items.filter(Boolean).map(item => <li key={String(item)}><Info size={17} aria-hidden="true" /><span>{item}</span></li>)}</ul>
}

function Bars({ rows, tone }: { rows: { label: string; value: number | null | undefined; text: string; of?: number }[]; tone: string }) {
  const most = Math.max(...rows.map(row => row.of ?? row.value ?? 0), 0) || 1
  return <div className={`bar-chart ${tone}`} aria-hidden="true">{rows.map(({ label, value, text, of }) => <div className="bar-row" key={label}>
    <span className="bar-label">{label}</span>
    <span className="bar-rail" style={of ? { width: `${of / most * 100}%` } : undefined}><i style={{ width: `${Math.max(0, value ?? 0) / (of ?? most) * 100}%` }} /></span>
    <strong>{text}</strong>
  </div>)}</div>
}

function Methods({ summary, topic, policy, w }: { summary: ExperimentSummary; topic: 'reach' | 'waste' | 'cost' | 'backup'; policy: Policy; w: Words }) {
  const { t, n, pct, cash, routing, locale } = w
  const unavailable = t('Unavailable', '無資料')
  const perMeal = (value: number) => new Intl.NumberFormat(locale, { style: 'currency', currency: 'CAD', currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: 3, maximumFractionDigits: 3 }).format(value)
  const one = (value: number) => new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(value)
  const format = topic === 'cost' ? perMeal : one
  const rows = methods.map(method => {
    const metric = summary.byCombination[key(policy, method)]
    const extra = summary.backup.find(item => item.comparison.reference === key(policy, method))
    const band = topic === 'reach' ? metric.onTime : topic === 'waste' ? metric.discarded : topic === 'cost' ? metric.costPerOnTimeMeal : extra?.comparison.differences.onTime
    const value = topic === 'reach' ? (metric.requested.mean ?? 0) - (metric.onTime.mean ?? 0) : band?.mean
    return { method, metric, extra, band, value }
  })
  const against = (reference: Routing, rule = policy) =>
    summary.routingComparisons.find(item => item.reference === key(rule, reference) && item.comparison === key(rule, 'swarm'))
  const between = (reference: Routing, rule = policy) => against(reference, rule)?.differences
  const ahead = against('central')?.referenceFewerMealsOn.length ?? 0
  const measure = (reference: Routing) => {
    const differences = between(reference)
    // Everyone not reached on time is still waiting, so the two counts move by the same amount.
    return topic === 'reach' ? flip(differences?.onTime) : topic === 'waste' ? flip(differences?.onTime) : differences?.costPerOnTimeMeal
  }
  const lag = policies.map(rule => between('central', rule)?.onTime)
  const behind = lag.every(band => clear(band) && (band?.mean ?? 0) < 0) ? lag.map(band => -(band?.mean ?? 0)) : undefined
  const unit = { reach: t('People still waiting, daily average', '平均每天還在等餐的人數'), waste: t('Meals thrown away, daily average', '平均每天丟掉的餐'),
    cost: t('Cost per on-time meal', '每份準時送達的成本'), backup: t('Extra on-time meals, daily average', '平均每天多送達的份數') }[topic]
  const tell = (method: Routing) => (amount: string, fewer: boolean): [string, string] => {
    const [less, more, measured, count] = {
      reach: ['fewer people waiting on an average day than', 'more people waiting on an average day than', '平均每天等餐人數', '人'],
      waste: ['fewer meals thrown away on an average day than', 'more meals thrown away on an average day than', '平均每天丟掉的餐', '份'],
      cost: ['cheaper per meal than', 'more per meal than', '每份成本', ''],
      backup: ['', '', '', ''],
    }[topic]
    return [t(amount, `${fewer ? '少' : '多'} ${amount}${count && ` ${count}`}`),
      t(`${fewer ? less : more} ${routing(method).toLowerCase()}`, `${measured}，和${routing(method)}相比`)]
  }
  const team = rows.find(row => row.method === 'swarm')
  const idle = rows.find(row => row.method === 'fixed')?.extra?.comparison.differences.cost.mean
  const split = rows.filter(row => row.method !== 'fixed' && row.extra).map(({ method, extra }) => ({
    label: routing(method), days: summary.days,
    gained: extra!.comparison.referenceFewerMealsOn.length, lost: extra!.comparison.comparisonFewerMealsOn.length,
  }))
  return <>
    <h3 className="lead-method">{topic === 'backup' ? t('A fifth van with van teamwork', '車隊協作再加一輛車') : routing('swarm')}</h3>
    {topic === 'backup' ? <div className="differences">
      <div className="difference"><strong>+{one(team?.extra?.comparison.differences.onTime.mean ?? 0)}{t('', ' 份')}</strong><span>{t('extra meals on time on an average day', '平均每天多準時送達')}</span></div>
      <div className="difference"><strong>{cash(team?.extra?.extraCostPerExtraMeal.mean ?? 0)}</strong><span>{t(`for each extra meal, against ${cash(team?.metric.costPerOnTimeMeal.mean ?? 0)} for an average one`,
        `每多送一份的成本，平均一份是 ${cash(team?.metric.costPerOnTimeMeal.mean ?? 0)}`)}</span></div>
    </div> : <div className="differences">{(['fixed', 'central'] as const).map(method => <Difference key={method} w={w} band={measure(method)} format={format} tell={tell(method)}
      none={t(`No clear difference from ${routing(method).toLowerCase()}`, `和${routing(method)}看不出差別`)} />)}</div>}
    <p className="chart-title">{unit}</p>
    <Bars tone={topic} rows={rows.map(({ method, value }) => ({ label: routing(method), value, text: value == null ? '—' : format(value) }))} />
    {topic === 'backup' && <><p className="chart-title">{t(`Meals on time with a fifth van, over ${n(summary.days)} days`, `多一輛車後準時送達的份數，共 ${n(summary.days)} 天`)}</p><DaySplit rows={split} w={w} /></>}
    <Caveats items={[
      (topic === 'reach' || topic === 'waste') && t('Fixed morning routes hardly react: a van only adds a missed stop close to its last one. A real dispatcher may move more stops by phone, which would make the gain smaller. We have not tested that.',
        '「固定早班路線」幾乎不應變，只會順路補送最後一站附近漏掉的站點。真人調度可能會打電話改派更多站點，改善也許比較小，這點還沒有驗證。'),
      topic === 'reach' && behind && t(`Averaged over ${n(summary.days)} days, central planning gets ${one(Math.min(...behind))} to ${one(Math.max(...behind))} more meals out on time a day than van teamwork, depending on the rule. On ${n(ahead)} of those days with this rule, van teamwork did better.`,
        `${n(summary.days)} 天平均下來，集中規劃每天比車隊協作多準時送達 ${one(Math.min(...behind))} 到 ${one(Math.max(...behind))} 份（依規則而定）。目前這套規則下，有 ${n(ahead)} 天是車隊協作送得比較多。`),
      topic === 'cost' && t('Vehicle and driver time only. Food, warehouse and staff costs are not included.', '只算車輛和司機工時，不含食材、倉儲和人事費用。'),
      topic === 'backup' && t('Some days end with fewer meals because the route search is not exhaustive.', '有些天反而少送，是因為路線搜尋沒有試過所有排法。'),
      topic === 'backup' && idle != null && t(`Fixed morning routes give the extra van no stops, so it brings no more meals there. Keeping it ready still costs ${cash(idle)} a day.`,
        `固定早班路線不會派站點給這輛車，所以不會多送，但待命一天還是要 ${cash(idle)}。`),
    ]} />
    <details><summary>{t('Open the data', '查看資料表')}</summary>
      <DataTable caption={t(`Means over ${n(summary.days)} simulated days, ${w.rule(policy)}`, `${n(summary.days)} 天模擬平均，${w.rule(policy)}`)}
        head={[t('Routes', '路線'), unit, ...(topic === 'reach' ? [t('On-time meals per day', '每天準時送達')] : []),
          topic === 'reach' ? t('95% interval, meals', '95% 信賴區間（份數）') : t('95% interval', '95% 信賴區間'),
          topic === 'backup' ? t('Cost per extra meal', '每多送一份的成本') : t('Low-income need met', '低收入需求滿足率')]}
        rows={rows.map(({ method, metric, band, extra, value }) => [routing(method), value == null ? unavailable : format(value),
          ...(topic === 'reach' ? [one(metric.onTime.mean ?? 0)] : []), band?.ci95 ? band.ci95.map(format).join(' – ') : unavailable,
          topic === 'backup' ? extra?.extraCostPerExtraMeal.mean == null ? unavailable : cash(extra.extraCostPerExtraMeal.mean)
            : metric.lowIncomeCoverage.mean == null ? unavailable : pct(metric.lowIncomeCoverage.mean)])} />
    </details>
  </>
}

/** Days on which more, the same or fewer meals arrived on time, from the recorded paired days. A day with the same meals still cost more. */
function DaySplit({ rows, w }: { rows: { label: string; gained: number; lost: number; days: number }[]; w: Words }) {
  const { t, n } = w
  return <dl className="day-split">{rows.map(({ label, gained, lost, days }) => {
    const parts = [['gained', gained, t(`${n(gained)} more`, `多送 ${n(gained)} 天`)], ['even', days - gained - lost, t(`${n(days - gained - lost)} the same`, `一樣 ${n(days - gained - lost)} 天`)],
      ['lost', lost, t(`${n(lost)} fewer`, `少送 ${n(lost)} 天`)]] as const
    return <div key={label}><dt>{label}</dt>
      <dd className="split-bar" aria-hidden="true">{parts.map(([kind, count]) => <i key={kind} className={kind} style={{ width: `${count / days * 100}%` }} />)}</dd>
      <dd>{parts.map(([kind, , text]) => <span key={kind}><i className={kind} />{text}</span>)}</dd>
    </div>
  })}</dl>
}

function BestPossible({ cases, w }: { cases: SmallCases; w: Words }) {
  const { t, n, routing } = w
  const result = (item: SmallCases[number], method: Routing) => item.results.find(entry => entry.routing === method)!
  const shortfalls = (method: Routing) => cases.map(item => n(result(item, method).mealGap))
  const gaps = (method: Routing) => t(new Intl.ListFormat('en-CA').format(shortfalls(method)), shortfalls(method).join('、'))
  return <>
    <p className="results-lead">{t(`Van teamwork fell ${gaps('swarm')} meals short of the best plan. Central planning fell ${gaps('central')} short.`,
      `和最佳方案相比，車隊協作分別少送 ${gaps('swarm')} 份，集中規劃少送 ${gaps('central')} 份。`)}</p>
    <div className="case-cards">{cases.map(item => <article key={item.seed}>
      <h3>{t(`${n(item.sites)} sites`, `${n(item.sites)} 站`)}</h3>
      <Bars tone="best" rows={[{ label: t('Best possible', '最佳方案'), value: item.optimum.meals, of: item.optimum.meals, text: n(item.optimum.meals) },
        ...methods.map(method => ({ label: routing(method), value: result(item, method).meals, of: item.optimum.meals, text: n(result(item, method).meals) }))]} />
    </article>)}</div>
    <Caveats items={[t(`Only ${n(cases.length)} tiny days are small enough to try every plan. Full days have no known best answer.`,
      `只有 ${n(cases.length)} 個很小的案例能把所有方案試完，完整的一天沒有已知的最佳解。`)]} />
    <details><summary>{t('Open the data', '查看資料表')}</summary>
      <DataTable caption={t('On-time meals in cases checked against every possible plan', '逐一試過所有方案的小案例，準時送達份數')}
        head={[t('Case', '案例'), t('Best possible', '最佳方案'), ...methods.map(method => routing(method))]}
        rows={cases.map(item => [t(`${n(item.sites)} sites`, `${n(item.sites)} 站`), n(item.optimum.meals), ...methods.map(method => n(result(item, method).meals))])} />
    </details>
  </>
}

function Report({ evidence: { summary, cases }, w }: { evidence: Evidence; w: Words }) {
  const { t, rule } = w
  const [topic, setTopic] = useState<Topic>('rules')
  const [policy, setPolicy] = useState<Policy>(demoRule.policy)
  const topics: Record<Topic, [string, string]> = {
    rules: [t('Fairness', '公平'), t('Who does each rule reach?', '每種規則照顧到誰？')],
    reach: [t('Waiting', '等餐'), t('How many people still wait on an average day?', '平均每天還有多少人在等？')],
    waste: [t('Waste', '浪費'), t('How much food is thrown away?', '會丟掉多少餐？')],
    cost: [t('Cost', '成本'), t('What does a meal cost to deliver?', '送一份餐要多少錢？')],
    backup: [t('Fifth van', '第五輛車'), t('Is a fifth van worth it?', '多一輛車划算嗎？')],
    best: [t('Best possible', '最佳解'), t('How close is it to the best possible plan?', '離最佳方案還有多遠？')],
  }
  return <>
    <div className="segmented" role="group" aria-label={t('Results question', '結果問題')}>
      {(Object.keys(topics) as Topic[]).map(item => <button type="button" key={item} aria-pressed={topic === item} onClick={() => setTopic(item)}>{topics[item][0]}</button>)}
    </div>
    <section className="panel evidence" aria-labelledby="question-title">
      <div className="section-top"><h2 id="question-title">{topics[topic][1]}</h2>
        {topic !== 'rules' && topic !== 'best' && <label className="rule-picker">{t('Sharing rule', '分配規則')}<select value={policy} onChange={event => setPolicy(event.currentTarget.value as Policy)}>
          {policies.map(item => <option key={item} value={item}>{rule(item)}</option>)}
        </select></label>}</div>
      <div className="results-story">{topic === 'rules' ? <Rules summary={summary} w={w} /> : topic === 'best' ? <BestPossible cases={cases} w={w} />
        : <Methods summary={summary} topic={topic} policy={policy} w={w} />}</div>
    </section>
  </>
}

export default function Results({ w, own }: { w: Words; own: boolean }) {
  const { t, n } = w
  const [evidence, setEvidence] = useState<Evidence>()
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    void Promise.all([loadExperimentSummary(), loadSmallCases()]).then(([summary, cases]) => { if (active) setEvidence({ summary, cases }) })
      .catch(() => { if (active) setError(true) })
    return () => { active = false }
  }, [attempt])
  return <>
    <header className="page-heading"><div><h1 id="page-title" tabIndex={-1}>{t('Does it hold up?', '換成很多天，還成立嗎？')}</h1>
      <p>{evidence ? t(`${n(evidence.summary.days)} simulated days, each with one or two setbacks.`, `模擬 ${n(evidence.summary.days)} 天，每天都有一到兩個突發狀況。`)
        : t('Averages over many simulated days.', '多天模擬的平均結果。')}{own && t(' This is our own test. It does not use your data.', '這是我們自己的測試，沒有用到你的資料。')}</p></div></header>
    {evidence ? <Report evidence={evidence} w={w} /> : <section className="panel empty">
      <Plate fill={.6} size={80} />
      {error ? <><p role="alert">{t('Recorded results could not load.', '無法載入模擬紀錄。')}</p>
        <button type="button" className="primary" onClick={() => { setError(false); setAttempt(value => value + 1) }}>{t('Try again', '重試')}</button></>
        : <p role="status">{t('Opening recorded results…', '正在載入模擬紀錄…')}</p>}
    </section>}
  </>
}
