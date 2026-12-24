import { useState } from 'react'
import { ArrowRight, SlidersHorizontal } from 'lucide-react'
import type { DayState, Options } from '../engine'
import type { WorkerResponse } from '../engine/worker'
import { plannedWait, siteName } from './format'
import type { Words } from './format'
import { Plate } from './Illustrations'
import Map from './Map'
import { plateData } from './plans'

export type Comparison = Extract<WorkerResponse, { type: 'comparison' }>['entries']

export default function Compare({ state, entries, options, busy, w, choose, update, retry }: {
  state: DayState; entries?: Comparison; options: Options; busy: boolean; w: Words;
  choose: (policy: Options['policy']) => void; update: (options: Options) => void; retry: () => void;
}) {
  const [weightDraft, setWeightDraft] = useState<string>()
  const { t, n, waiting, rule, routing, pct } = w
  const models = entries?.map(entry => ({ ...entry, plates: plateData(state, entry.plan) })) ?? []
  const feasible = models.filter(entry => entry.plan)
  const differences = state.snapshot.world.sites.flatMap((site, index) => {
    const counts = feasible.map(entry => entry.plates[index].waiting)
    if (counts.length < 2) return []
    const gap = Math.max(...counts) - Math.min(...counts)
    return gap ? [{ site, index, gap }] : []
  }).sort((a, b) => b.gap - a.gap)
  const featured = differences.slice(0, 3)
  const win = feasible.reduce<typeof feasible[number] | undefined>((best, entry) =>
    !best || plannedWait(entry.plan) < plannedWait(best.plan) ? entry : best, undefined)
  const reach = feasible.reduce<typeof feasible[number] | undefined>((best, entry) =>
    !best || entry.plan!.metrics.lowIncomeCoverage > best.plan!.metrics.lowIncomeCoverage ? entry : best, undefined)
  let summary = t('Each rule shares the same meals differently.', '相同餐點，三種分配方式。')
  if (win && reach && win.policy !== reach.policy) {
    summary = t(`${rule(win.policy)} has the fewest people waiting. ${rule(reach.policy)} covers more low-income guests.`,
      `「${rule(win.policy)}」讓較少人等餐，「${rule(reach.policy)}」則照顧到更多低收入家庭成員。`)
  } else if (featured[0]) {
    summary = t(`The same supply leaves up to ${n(featured[0].gap)} more people waiting at ${siteName(featured[0].site)}, depending on the rule.`,
      `餐點數量相同，但選用不同規則，${siteName(featured[0].site)} 的等餐人數最多會相差 ${n(featured[0].gap)} 人。`)
  } else if (feasible.length > 1) {
    summary = t('These rules leave the same number of people waiting at every site today.', '今天使用這幾種規則，每個站點的等餐人數都一樣。')
  }
  return <>
    <header className="page-heading"><div><h1 id="page-title" tabIndex={-1}>{t('Who gets a meal?', '誰能先吃到飯？')}</h1>
      <p>{t('Compare three ways to share the same meals.', '比較同一批餐點的三種分配方式。')}</p></div></header>
    {!entries && <section className="panel empty">
      <Plate fill={.45} size={80} />
      {busy ? <p role="status">{t('Comparing the three rules…', '正在比較三種分配規則…')}</p>
        : <><p>{t('The comparison is unavailable.', '目前無法比較分配規則。')}</p><button className="primary" onClick={retry}>{t('Try again', '重試')}</button></>}
    </section>}
    {entries && <><div className="compare-grid">{models.map(({ policy, plan, plates }) => <article className="panel compare-card" key={policy}>
      <header><h2>{rule(policy)}</h2><p>{plan ? waiting(plannedWait(plan)) : t('No feasible plan', '沒有可行的送餐方案')}</p></header>
      <Map w={w} world={state.snapshot.world} compact plan={plan} plates={plates.map((item, index) => ({
        ...item, change: plan && differences.some(entry => entry.index === index) ? 1 : 0,
      }))} />
      <div className="compare-body">
        {plan ? <>
          <p className="stat-line">{t('Low-income requests covered', '低收入家庭需求滿足率')} <strong>{pct(plan.metrics.lowIncomeCoverage)}</strong></p>
          {featured.length > 0 && <ul className="compare-sites">{featured.map(({ site, index }) => {
            const { requested, waiting } = plates[index]
            return <li key={site.id}><Plate size={34} fill={requested ? 1 - waiting / requested : 1} />
              <span>{siteName(site)}<small>{t(`${n(waiting)} waiting`, `${n(waiting)} 人等餐`)}</small></span></li>
          })}</ul>}
          <button type="button" className="primary" disabled={busy} onClick={() => choose(policy)}
            aria-label={t(`Use this rule: ${rule(policy)}`, `使用這項規則：${rule(policy)}`)}>{t('Use this rule', '使用這項規則')} <ArrowRight size={18} /></button>
        </> : <p>{t('Try a different route method below.', '可在下方換一種路線規劃方式。')}</p>}
      </div>
    </article>)}</div><p className="compare-takeaway">{summary}</p></>}
    <details className="panel configuration"><summary><SlidersHorizontal size={18} />{t('Comparison settings', '比較設定')}</summary>
      <div className="settings-body"><label>{t('How to plan routes', '路線規劃方式')}
        <select disabled={busy} value={options.routing} onChange={event => update({ ...options, routing: event.currentTarget.value as Options['routing'] })}>
          {(['fixed', 'central', 'swarm'] as const).map(method => <option key={method} value={method}>{routing(method)}</option>)}
        </select></label>
        <label>{t('Priority for low-income guests', '低收入家庭優先權重')}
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
      <p>{t('Dashed rings mark sites where the rules change who waits. A daily spending limit can change the chosen plan during review.',
        '虛線圈標出等餐人數會隨規則改變的站點。之後審查所選方案時，每日支出上限也可能改變配送安排。')}</p>
    </details>
  </>
}
