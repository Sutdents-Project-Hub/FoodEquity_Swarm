import { useEffect, useState } from 'react'
import { BarChart3, ChevronRight } from 'lucide-react'
import { loadExperimentSummary } from '../data/experiment'
import type { ExperimentSummary } from '../data/experiment'
import type { Policy, Routing } from '../engine'
import type { Words } from './format'
import { Plate } from './Illustrations'

type Topic = 'reach' | 'cost' | 'backup'
const policies = ['equal', 'low-income', 'welfare'] as const
const methods = ['fixed', 'central', 'swarm'] as const

function Evidence({ summary, w }: { summary: ExperimentSummary; w: Words }) {
  const { t, n, pct, cash, rule, routing } = w
  const [topic, setTopic] = useState<Topic>('reach')
  const [policy, setPolicy] = useState<Policy>('equal')
  const questions = {
    reach: t('Does replanning reach more people?', '重新規劃能多送多少餐？'),
    cost: t('What does it cost?', '送餐要花多少錢？'),
    backup: t('What can a fifth van do?', '多一輛車能幫多少忙？'),
  }
  const topics = { reach: t('On-time reach', '準時送達'), cost: t('Cost', '成本'), backup: t('Fifth van', '第五輛車') }
  const key = (method: Routing) => `four-vans/${policy}/${method}`
  const unit = topic === 'reach' ? t('On-time meals per day', '每天準時送達份數')
    : topic === 'cost' ? t('Cost per on-time meal (CAD)', '每份準時餐點的成本（加幣）')
    : t('Extra on-time meals per day', '每天多送達的準時餐點')
  const rows = methods.map(method => {
    const metric = summary.byCombination[key(method)]
    const extra = summary.backup.find(item => item.comparison.reference === key(method))
    return { method, metric, extra, band: topic === 'reach' ? metric.onTime : topic === 'cost' ? metric.costPerOnTimeMeal :
      extra?.comparison.differences.onTime }
  })
  const format = topic === 'cost' ? cash : (v: number) => n(v, 1)
  const maximum = Math.max(1, ...rows.map(row => row.band?.ci95?.[1] ?? row.band?.mean ?? 0))
  const pair = summary.routingComparisons.find(item => item.reference === key('central') && item.comparison === key('swarm'))
  const gap = pair?.differences.onTime.mean
  const additional = summary.routingComparisons.find(item => item.reference === key('fixed') && item.comparison === key('swarm'))?.differences.onTime.mean
  const central = summary.byCombination[key('central')].onTime.mean
  const swarm = summary.byCombination[key('swarm')].onTime.mean
  const ratio = central && swarm !== null ? swarm / central : undefined
  const takeaway = topic === 'backup' ? t('The extra van adds capacity when routes can change.', '能調整路線時，多一輛車可增加配送量。')
    : t('These averages include the cost of time on the road.', '平均成本已計入車輛在路上的時間。')
  const unavailable = t('Unavailable', '無資料')
  return <>
    <div className="results-controls">
      <div className="segmented" role="group" aria-label={t('Results question', '結果問題')}>
        {(Object.keys(questions) as Topic[]).map(item => <button type="button" key={item} aria-pressed={topic === item} onClick={() => setTopic(item)}>{topics[item]}</button>)}
      </div>
      <label>{t('Sharing rule', '分配規則')}<select value={policy} onChange={event => setPolicy(event.currentTarget.value as Policy)}>
        {policies.map(item => <option key={item} value={item}>{rule(item)}</option>)}
      </select></label>
    </div>
    <section className="panel evidence" aria-labelledby="question-title">
      <div className="section-top"><h2 id="question-title">{questions[topic]}</h2><span>{unit}</span></div>
      {topic === 'reach' && additional != null && <div className="results-story">
        <div className="extra-meals"><Plate fill={1} size={42} /><strong>{additional >= 0 ? '+' : '−'}{n(Math.abs(additional), 1)}</strong>
          <span>{t('on-time meals/day vs original routes', '每天準時餐點與原路線之差')}</span></div>
        <p>{additional >= 0
          ? t(`With four vans, teamwork replanning delivered ${n(additional, 1)} more meals on time per day than keeping the original routes.`,
            `同樣用四輛車，車隊協作重新規劃，平均每天比沿用原路線多準時送達 ${n(additional, 1)} 份餐點。`)
          : t(`With four vans, teamwork replanning delivered ${n(-additional, 1)} fewer meals on time per day than keeping the original routes.`,
            `同樣用四輛車，車隊協作重新規劃，平均每天比沿用原路線少準時送達 ${n(-additional, 1)} 份餐點。`)}</p>
        {typeof gap === 'number' && ratio !== undefined && <p>{gap <= 0
          ? t(`Teamwork reached ${pct(ratio)} of central planning’s on-time total, averaging ${n(-gap, 1)} fewer meals per day.`,
            `車隊協作的準時餐點約為集中規劃的 ${pct(ratio)}，平均每天少 ${n(-gap, 1)} 份。`)
          : t(`Teamwork reached ${pct(ratio)} of central planning’s on-time total, averaging ${n(gap, 1)} more meals per day.`,
            `車隊協作的準時餐點約為集中規劃的 ${pct(ratio)}，平均每天多 ${n(gap, 1)} 份。`)}</p>}
      </div>}
      <div className="bar-chart" aria-hidden="true">{rows.map(({ method, metric, band }) => {
        const value = band?.mean ?? 0
        return <div className="bar-row" key={method}>
          <span className="bar-label"><Plate fill={metric.coverage.mean ?? 0} size={38} />{routing(method)}</span>
          <span className="bar-rail"><svg viewBox="0 0 100 12" preserveAspectRatio="none">
            <rect width={Math.max(0, value) / maximum * 100} height="12" rx="1.8" fill={method === 'central' ? '#336b62' : method === 'swarm' ? '#554778' : '#516c82'} />
          </svg></span>
          <strong>{band?.mean === null || band?.mean === undefined ? '—' : format(value)}</strong>
        </div>
      })}</div>
      {topic !== 'reach' && <p className="takeaway"><BarChart3 size={20} />{takeaway}</p>}
      <details><summary>{t('Open the data', '查看資料表')} <ChevronRight size={18} /></summary>
        <table><caption>{t(`Means over ${n(summary.days)} simulated days`, `${n(summary.days)} 天的模擬平均值`)}</caption>
          <thead><tr><th scope="col">{t('Routes', '路線')}</th><th scope="col">{unit}</th>
            <th scope="col">{t('95% interval', '95% 信賴區間')}</th>
            <th scope="col">{topic === 'backup' ? t('Cost per extra meal', '每多送一份的成本') : t('Low-income coverage', '低收入需求滿足率')}</th></tr></thead>
          <tbody>{rows.map(({ method, metric, band, extra }) => <tr key={method}><th scope="row">{routing(method)}</th>
            <td>{band?.mean == null ? unavailable : format(band.mean)}</td>
            <td>{band?.ci95 ? band.ci95.map(format).join(' – ') : unavailable}</td>
            <td>{topic === 'backup' ? extra?.extraCostPerExtraMeal.mean == null ? unavailable : cash(extra.extraCostPerExtraMeal.mean)
              : metric.lowIncomeCoverage.mean == null ? unavailable : pct(metric.lowIncomeCoverage.mean)}</td>
          </tr>)}</tbody>
        </table>
      </details>
    </section>
  </>
}

export default function Results({ w }: { w: Words }) {
  const { t, n } = w
  const [summary, setSummary] = useState<ExperimentSummary>()
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    void loadExperimentSummary().then(data => { if (active) setSummary(data) })
      .catch(() => { if (active) setError(true) })
    return () => { active = false }
  }, [attempt])
  return <>
    <header className="page-heading"><div><h1 id="page-title" tabIndex={-1}>{t('Delivery results', '送餐模擬結果')}</h1>
      <p>{summary ? t(`Compare reach and cost across ${n(summary.days)} simulated delivery days.`, `比較 ${n(summary.days)} 天模擬送餐的準時份數與成本。`)
        : t('Compare who gets meals and what each route costs.', '比較各種路線能送多少餐、要花多少錢。')}</p></div></header>
    {summary ? <Evidence summary={summary} w={w} /> : <section className="panel empty">
      <Plate fill={.6} size={80} />
      {error ? <><p role="alert">{t('Recorded results could not load.', '無法載入模擬紀錄。')}</p>
        <button type="button" className="primary" onClick={() => { setError(false); setAttempt(value => value + 1) }}>{t('Try again', '重試')}</button></>
        : <p role="status">{t('Opening recorded results…', '正在載入模擬紀錄…')}</p>}
    </section>}
  </>
}
