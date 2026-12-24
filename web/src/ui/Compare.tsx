import { useState } from 'react'
import { ArrowRight, SlidersHorizontal } from 'lucide-react'
import type { DayState, Options } from '../engine'
import type { WorkerResponse } from '../engine/worker'
import { lowIncomeNote, ownIncomeNote, plannedWait, siteName } from './format'
import type { Words } from './format'
import { Crowd, figureSize, Plate } from './Illustrations'
import Map from './Map'
import { plateData } from './plans'

export type Comparison = Extract<WorkerResponse, { type: 'comparison' }>['entries']
const letters = ['A', 'B', 'C']

export default function Compare({ state, closed, entries, options, busy, w, choose, update, retry, showResults, goToday }: {
  state: DayState; closed: boolean; goToday: () => void; entries?: Comparison; options: Options; busy: boolean; w: Words;
  choose: (policy: Options['policy']) => void; update: (options: Options) => void; retry: () => void; showResults: () => void;
}) {
  const [weightDraft, setWeightDraft] = useState<string>()
  const { t, n, rule, routing, pct } = w
  const { sites, own } = state.snapshot.world
  const models = entries?.map(entry => ({ ...entry, plates: plateData(state, entry.plan) })) ?? []
  const feasible = models.filter(entry => entry.plan)
  const featured = sites.flatMap((site, index) => {
    const counts = feasible.map(entry => entry.plates[index].waiting)
    const gap = Math.max(0, ...counts) - Math.min(...counts)
    return counts.length > 1 && gap ? [{ site, index, gap }] : []
  }).sort((a, b) => b.gap - a.gap).slice(0, letters.length)
  const tags = Object.fromEntries(featured.map(({ site }, index) => [site.id, letters[index]]))
  const marked = Object.values(tags)
  const waits = feasible.map(entry => plannedWait(entry.plan))
  const shares = feasible.map(entry => entry.plan!.metrics.lowIncomeCoverage)
  const [least, best] = [Math.min(...shares), Math.max(...shares)].map(share => pct(share))
  // A badge only means something when one rule is alone in front.
  const alone = (values: number[], best: number) => {
    const leaders = feasible.filter((_, index) => values[index] === best)
    return leaders.length === 1 ? leaders[0].policy : undefined
  }
  const fewest = alone(waits, Math.min(...waits))
  const reach = alone(shares, Math.max(...shares))
  const low = plateData(state).reduce((sum, { site }) => sum + site.requests.lowIncome + site.carriedOver.lowIncome, 0)
  const requested = plateData(state).reduce((sum, item) => sum + item.requested, 0)
  let summary = t('The same meals, shared three ways.', '相同餐點，三種分配方式。')
  if (fewest && reach && fewest !== reach) {
    summary = t(`Today, “${rule(fewest)}” leaves the fewest people waiting. “${rule(reach)}” meets the most low-income need.`,
      `今天「${rule(fewest)}」讓最少人等餐，「${rule(reach)}」滿足最多低收入需求。`)
  } else if (fewest) {
    summary = t(`Today, “${rule(fewest)}” leaves the fewest people waiting.`, `今天「${rule(fewest)}」讓最少人等餐。`)
  } else if (feasible.length > 1 && !featured.length) {
    // Equal counts do not make it the same people. The low-income share shows when they are not.
    summary = !waits.some(Boolean) ? t('Today, all three rules bring everyone a meal.', '今天三種規則都能讓每個人領到餐。')
      : least === best ? t('Today, every site has the same number of people waiting under all three rules.', '今天三種規則下，各站等餐的人數都一樣。')
      : reach ? t(`Today, every site has the same number waiting under all three rules, but not the same people. “${rule(reach)}” meets the most low-income need: ${best}, against ${least} at the lowest.`,
        `今天三種規則下，各站等餐的人數都一樣，但等的人不同。「${rule(reach)}」滿足最多低收入需求，有 ${best}，最低的規則是 ${least}。`)
      : t(`Today, every site has the same number waiting under all three rules, but not the same people. Low-income need met goes from ${least} to ${best}.`,
        `今天三種規則下，各站等餐的人數都一樣，但等的人不同。低收入需求滿足率從 ${least} 到 ${best}。`)
  } else if (entries && !feasible.length) {
    summary = t('No van can reach a site today, so there is nothing to compare.', '今天沒有車能送到任何一站，沒有方案可以比較。')
  }
  const most = Math.max(1, ...waits)
  const per = figureSize(most)
  return <>
    <header className="page-heading"><div><h1 id="page-title" tabIndex={-1}>{t('Who gets a meal?', '誰能先吃到飯？')}</h1></div></header>
    {closed ? <section className="panel empty"><Plate fill={.45} size={80} />
      <p>{t('The day is over. Compare the rules again on the next day.', '今天的送餐已結束，開始下一天後再比較。')}</p>
      <button type="button" className="primary" onClick={goToday}>{t('Back to Today', '回到今天')} <ArrowRight size={18} /></button></section>
    : !entries && <section className="panel empty">
      <Plate fill={.45} size={80} />
      {busy ? <p role="status">{t('Comparing the three rules…', '正在比較三種分配規則…')}</p>
        : <><p>{t('The comparison is unavailable.', '目前無法比較分配規則。')}</p><button className="primary" onClick={retry}>{t('Try again', '重試')}</button></>}
    </section>}
    {entries && !closed && <>
      <div className="compare-takeaway"><p>{summary}</p>
        {feasible.length ? <p className="day-caution">{t('One day can also hinge on how the routes were searched.', '單獨一天的差距，也可能是路線搜尋造成的。')}{' '}
          <button type="button" className="text-button" onClick={showResults}>{own ? t('See our 200 simulated days', '看我們模擬 200 天的結果') : t('See the 200-day averages', '看 200 天平均')} <ArrowRight size={16} /></button></p>
          : <button type="button" className="subtle" onClick={goToday}>{t('Back to Today', '回到今天')} <ArrowRight size={18} /></button>}</div>
      {feasible.length > 0 && <><ul className="compare-glance" aria-label={t('All three rules at a glance', '三種規則一覽')}>{feasible.map(({ policy, plan }) => <li key={policy}>
        <strong>{rule(policy)}</strong><span className="wait-bar" aria-hidden="true"><i style={{ width: `${plannedWait(plan) / most * 100}%` }} /></span>
        <span className="glance-count"><b>{n(plannedWait(plan))}</b> {t('waiting', '人等餐')}</span>
        <small>{low ? t(`${pct(plan!.metrics.lowIncomeCoverage)} of low-income need met`, `低收入需求滿足 ${pct(plan!.metrics.lowIncomeCoverage)}`) : t('No low-income requests', '沒有低收入需求')}</small>
      </li>)}</ul>
      <div className="compare-grid">{models.map(({ policy, plan, plates }) => <article className="panel compare-card" key={policy}>
        <header><h2>{rule(policy)}</h2><p className="rule-note">{w.ruleNote(policy, options.welfareWeight)}</p>
          {plan ? <>
            <p className="compare-count"><strong>{n(plannedWait(plan))}</strong> {t('people waiting', '人等餐')}
              {fewest === policy && <span className="badge">{t('Fewest waiting', '等餐最少')}</span>}</p>
            <Crowd people={plannedWait(plan)} per={per} />
          </> : <p>{t('No feasible plan', '沒有可行的送餐方案')}</p>}
        </header>
        <Map w={w} world={state.snapshot.world} compact plan={plan} tags={tags} plates={plates} />
        <div className="compare-body">
          {plan ? <>
            {featured.length > 0 && <ul className="compare-sites">{featured.map(({ site, index }) => {
              const { requested, waiting } = plates[index]
              return <li key={site.id}><b className="site-tag">{tags[site.id]}</b><Plate size={34} fill={requested ? 1 - waiting / requested : 1} />
                <span>{siteName(site)}<small>{t(`${n(waiting)} of ${n(requested)} waiting`, `${n(requested)} 人中 ${n(waiting)} 人等餐`)}</small></span></li>
            })}</ul>}
            <p className="stat-line"><span>{t('Low-income need met', '低收入需求滿足率')}{reach === policy && <span className="badge">{t('Highest', '最高')}</span>}</span> <strong>{low ? pct(plan.metrics.lowIncomeCoverage) : '—'}</strong></p>
            <button type="button" className="primary" disabled={busy} onClick={() => choose(policy)}
              aria-label={t(`Use this rule: ${rule(policy)}`, `使用這項規則：${rule(policy)}`)}>{t('Use this rule', '使用這項規則')} <ArrowRight size={18} /></button>
          </> : <p>{t('Try a different route method below.', '可在下方換一種路線規劃方式。')}</p>}
        </div>
      </article>)}</div>
      <p className="data-note">{marked.length > 0 && t(`${marked.length > 1 ? `${marked.slice(0, -1).join(', ')} and ${marked.at(-1)} are the sites` : `${marked[0]} is the site`} where the plans differ most. `, `${marked.join('、')} 是各方案差距最大的站點。`)}
        {t(`Each figure is ${n(per)} ${per === 1 ? 'person' : 'people'}. `, `每個人形代表 ${n(per)} 人。`)}{(own ? ownIncomeNote : lowIncomeNote)(w, requested ? low / requested : 0)}</p></>}</>}
    {!closed && <details className="panel configuration"><summary><SlidersHorizontal size={18} />{t('Comparison settings', '比較設定')}</summary>
      <div className="settings-body"><label>{t('How to plan routes', '路線規劃方式')}
        <select disabled={busy} value={options.routing} onChange={event => update({ ...options, routing: event.currentTarget.value as Options['routing'] })}>
          {(['fixed', 'central', 'swarm'] as const).map(method => <option key={method} value={method}>{routing(method)}</option>)}
        </select></label>
        <label>{t('Weight of a low-income request', '低收入需求的權重')}
          <input type="number" min="1" max="6" step=".1" value={weightDraft ?? options.welfareWeight}
            onChange={event => setWeightDraft(event.currentTarget.value)}
            onBlur={event => {
              const { validity, value, valueAsNumber } = event.currentTarget
              setWeightDraft(undefined)
              if (value && validity.valid && valueAsNumber !== options.welfareWeight) update({ ...options, welfareWeight: valueAsNumber })
            }}
            onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
        </label>
      </div>
      <p>{t('A spending limit can still change the chosen plan during review.', '之後審查時，支出上限仍可能改變所選方案。')}</p>
    </details>}
  </>
}
