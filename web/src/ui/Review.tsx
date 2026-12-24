import { useEffect, useState } from 'react'
import { ArrowDown, ArrowRight, ArrowUp, Check, Clock3, FileCheck2, Pause, Play, SkipForward, Wallet } from 'lucide-react'
import type { DayState, EngineEvent, Options, Plan } from '../engine'
import { plannedWait, siteName } from './format'
import type { Words } from './format'
import { Plate, Workstation } from './Illustrations'
import Map, { RouteThumbnail } from './Map'
import { plateData } from './plans'

const stages = [
  { key: 'Intake', en: 'Intake', zh: '接報' },
  { key: 'Planning', en: 'Planning', zh: '規劃' },
  { key: 'Review', en: 'Review', zh: '審查' },
  { key: 'Oversight', en: 'Final check', zh: '最後核對' },
] as const

const indexFor = (event?: EngineEvent) => Math.max(0, stages.findIndex(stage => stage.key === event?.agent))

const timeFor = (type?: EngineEvent['type']) => {
  if (type === 'review-rejected') return 2300
  if (type === 'plan-proposed') return 1600
  return 670
}

function overBudget(amount: number, { t, cash }: Words) {
  return t(`CAD ${cash(amount).replace(/^\D+/, '')} over budget`, `超出預算 ${cash(amount)} 加幣`)
}

function message(event: EngineEvent | undefined, w: Words) {
  const { t, n, cash } = w
  const data = event?.data
  switch (event?.type) {
    case 'disruption-applied': {
      const change = data?.change
      if (change && typeof change === 'object' && !Array.isArray(change) && typeof change.vanId === 'string') {
        return t(`${w.van(change.vanId)} report recorded.`, `已記錄${w.van(change.vanId)}的回報。`)
      }
      return t('Delivery change recorded.', '已記錄送餐異動。')
    }
    case 'card-ready': return t('Today’s plan is queued for review.', '今天的送餐方案已排入審查。')
    case 'planning-started': return typeof data?.ceiling === 'number'
      ? t(`Replanned within ${cash(data.ceiling)}.`, `按 ${cash(data.ceiling)} 上限重新規劃。`)
      : t('Built routes from today’s supply.', '按今天的供應量安排路線。')
    case 'plan-proposed': return t(`${n(Number(data?.onTime))} meals scheduled on time.`, `預計準時送達 ${n(Number(data?.onTime))} 份餐點。`)
    case 'review-rejected': return typeof data?.overBy === 'number'
      ? t(`Returned: ${overBudget(data.overBy, w)}.`, `退回：${overBudget(data.overBy, w)}。`)
      : t('Returned: delivery limits were exceeded.', '退回：方案超出配送限制。')
    case 'review-passed': return t(`Checked ${n(Number(data?.onTime))} on-time meals.`, `已核對 ${n(Number(data?.onTime))} 份準時餐點。`)
    case 'approval-requested': return t(`${n(Number(data?.unmetMeals))} still waiting. Ready for approval.`, `還有 ${n(Number(data?.unmetMeals))} 人等餐，等候核准。`)
    case 'human-required': return t('No safe plan. Change the settings.', '沒有通過審查的方案，請調整設定。')
    default: return t('Delivery report received.', '已收到送餐資訊。')
  }
}


type ReviewProps = {
  state: DayState; w: Words; busy: boolean; reduced: boolean; settings: Options; setSettings: (value: Options) => void;
  replan: (budget?: number) => void; approve: (task: string) => void; goDrive: () => void; goCompare: () => void;
}

function PlanMetrics({ plan, w }: { plan: Plan; w: Words }) {
  const { t, n, cash, time } = w
  const arrival = Math.max(...plan.trips.flatMap(trip => trip.stops.map(stop => stop.arrive)))
  return <dl className="gauges">
    <div><Plate fill={plan.metrics.coverage} size={36} /><dt>{t('On-time meals', '準時餐點')}</dt><dd>{n(plan.metrics.onTime)}</dd></div>
    <div><Clock3 size={24} /><dt>{t('Last arrival', '最晚抵達')}</dt><dd>{Number.isFinite(arrival) ? time(arrival) : '—'}</dd></div>
    <div><Wallet size={24} /><dt>{t('Estimated cost', '預估費用')}</dt><dd>{cash(plan.metrics.cost)}</dd></div>
  </dl>
}

function Tradeoff({ first, revised, state, w, overBy }: {
  first: Plan; revised: Plan; state: DayState; w: Words; overBy?: number;
}) {
  const { t, n, cash } = w
  const atReview = { ...state, approved: undefined }
  const original = plateData(atReview, first)
  const revision = plateData(atReview, revised).map((item, index) => ({ ...item, change: Math.max(0, item.waiting - original[index].waiting) }))
  const before = original.map((item, index) => ({ ...item, change: revision[index].change }))
  const increase = plannedWait(revised) - plannedWait(first)
  const saving = first.metrics.cost - revised.metrics.cost
  const mostAffected = [...revision].filter(item => item.change).sort((a, b) => b.change - a.change).slice(0, 2)
  return <section className="panel review-effects" aria-labelledby="effects-title">
    <div className="review-effects-heading"><h2 id="effects-title">{t('What changed between drafts?', '兩版方案差在哪裡？')}</h2>
      {overBy !== undefined && <p>{t('First draft', '第一版')} · {overBudget(overBy, w)}</p>}</div>
    <div className="review-evidence">
      {[{ plan: first, plates: before, name: t('First draft', '第一版') }, { plan: revised, plates: revision, name: t('Revised draft', '修正版') }]
        .map(({ plan, plates, name }) => <figure className="review-map" key={name}>
          <figcaption><strong>{name}</strong><small>{w.waiting(plannedWait(plan))}</small>
            <small className="review-map-metrics"><span>{t(`${n(plan.metrics.onTime)} on time`, `${n(plan.metrics.onTime)} 份準時`)}</span><span>{cash(plan.metrics.cost)}</span></small>
          </figcaption>
          <Map w={w} world={state.snapshot.world} compact plan={plan} plates={plates} />
        </figure>)}
      <div className="tradeoff-summary">
        <div><span className="tradeoff-icon"><Wallet size={21} />{saving >= 0 ? <ArrowDown size={16} /> : <ArrowUp size={16} />}</span>
          <strong>{cash(Math.abs(saving))}</strong><span>{saving >= 0 ? t('saved', '省下的費用') : t('more in costs', '新增的費用')}</span></div>
        <div className={increase > 0 ? 'tradeoff-waiting' : ''}><span className="tradeoff-icon"><Plate fill={.3} size={24} />{increase >= 0 ? <ArrowUp size={16} /> : <ArrowDown size={16} />}</span>
          <strong>{n(Math.abs(increase))}</strong><span>{increase >= 0 ? t('more people waiting', '增加的等餐人數') : t('fewer people waiting', '減少的等餐人數')}</span></div>
      </div>
    </div>
    {mostAffected.length > 0 && <p>{t('Rings mark sites with more people waiting.', '虛線圈標出等餐人數增加的站點。')}{' '}
      {mostAffected.map(item => `${siteName(item.site)} +${n(item.change)}`).join(' · ')}</p>}
  </section>
}

function ReviewStory({ state, w, busy, reduced, settings, replan, approve, goDrive, goCompare, events }: ReviewProps & { events: EngineEvent[] }) {
  const { t, cash, n } = w
  const replayKey = 'foodequity-review-complete'
  const task = state.reviewTrace?.taskId
  const [cursor, setCursor] = useState(() => {
    try { if (task && sessionStorage.getItem(replayKey) === task) return events.length - 1 }
    catch { /* Playback works without session storage. */ }
    return 0
  })
  const [playing, setPlaying] = useState(true)
  const [speed, setSpeed] = useState(1)
  const proposal = state.proposal
  const approved = !proposal && state.approved
  const end = Math.max(0, events.length - 1)
  const position = reduced || approved ? end : Math.min(cursor, end)
  const event = events[position]
  const done = position >= end
  const prefix = events.slice(0, position + 1)
  const draftEvent = prefix.findLast(item => item.type === 'plan-proposed')
  const draftNumber = typeof draftEvent?.data.attempt === 'number' ? draftEvent.data.attempt : 0
  const drafts = state.reviewTrace?.plans ?? []
  const draft = drafts[draftNumber - 1]
  const returned = prefix.findLast(item => item.type === 'review-rejected')
  const isReturned = !!returned && returned.seq > (draftEvent?.seq ?? 0) && event?.type !== 'human-required'
  const active = indexFor(event)
  const reviewed = approved ? approved.plan : proposal?.plan
  const budgetEdited = settings.dailyBudget !== state.options.dailyBudget
  const rejectedByBudget = events.find(item => item.type === 'review-rejected' && typeof item.data.overBy === 'number')
  const first = drafts[0]
  const rejectedCost = rejectedByBudget?.data.attempt === 1 ? rejectedByBudget.data.cost : undefined
  const overBy = rejectedByBudget?.data.attempt === 1 && typeof rejectedByBudget.data.overBy === 'number' ? rejectedByBudget.data.overBy : undefined
  const raisedLimit = typeof rejectedCost === 'number' ? Math.ceil(rejectedCost * 100) / 100 : undefined
  const ready = done && !!proposal && !budgetEdited && !busy
  const canCompare = done && first && reviewed && first !== reviewed && !!returned
  const displayDraft = done ? reviewed ?? draft : draft
  const status = busy ? t('Checking the delivery plan…', '正在檢查送餐方案…')
    : ready ? t('Ready to dispatch', '可以安排出車')
    : approved ? t('Dispatch approved', '送餐已核准')
    : event?.type === 'human-required' ? t('The plan needs changes', '送餐方案需要調整')
    : isReturned ? t('Sent back to Planning', '退回規劃站')
    : draftNumber > 0 ? draftNumber === 1 ? t('First draft', '第一版') : t('Revised draft', '修正版')
    : done ? t('No plan to approve yet', '還沒有可核准的方案') : t('Delivery report', '送餐回報')

  useEffect(() => {
    if (done && task) {
      try { sessionStorage.setItem(replayKey, task) } catch { /* Playback still works. */ }
    }
  }, [done, task])

  useEffect(() => {
    if (reduced || approved || !playing || done) return
    const timer = window.setTimeout(() => setCursor(value => value + 1), timeFor(event?.type) / speed)
    return () => clearTimeout(timer)
  }, [approved, done, event, playing, reduced, speed])

  return <>
    <div className="review-studio">
      <section className="panel replay" aria-labelledby="replay-title">
        <div className="section-top"><h2 id="replay-title">{t('Plan handoff', '方案交接')}</h2>
          {!reduced && !approved && events.length > 1 && <div className="controls">
            <button type="button" className="icon-button" aria-label={playing && !done ? t('Pause review playback', '暫停審查回放') :
              t('Play review again', '播放審查過程')} onClick={() => {
              if (done) { setCursor(0); setPlaying(true) }
              else setPlaying(value => !value)
            }}>{playing && !done ? <Pause size={18} /> : <Play size={18} />}</button>
            <label className="visually-hidden" htmlFor="review-speed">{t('Review playback speed', '審查播放速度')}</label>
            <select id="review-speed" value={speed} onChange={e => setSpeed(Number(e.currentTarget.value))}><option value={1}>1×</option><option value={2}>2×</option><option value={4}>4×</option></select>
            <button type="button" className="subtle skip-review" disabled={done} onClick={() => setCursor(end)}><SkipForward size={18} />{t('Skip to review result', '略過播放')}</button>
          </div>}
        </div>
        <ol className="agent-steps" aria-label={t('Review stations', '審查站點')}>{stages.map(({ key, en, zh }, index) =>
          <li key={key} aria-current={index === active ? 'step' : undefined} className={index === active ? 'active-agent' : undefined}>
            <Workstation stage={index} /><strong>{t(en, zh)}</strong>
          </li>)}</ol>
        <div className="handoff-track" aria-hidden="true"><div className={isReturned ? 'handoff-card returned' : 'handoff-card'}
          style={{ left: `${active * 25 + 12.5}%` }}>
          <span><FileCheck2 size={15} />{draftNumber ? t(`Draft ${n(draftNumber)}`, `第 ${n(draftNumber)} 版`) : t('Report', '回報')}</span>
          <RouteThumbnail plan={draft} world={state.snapshot.world} />
          {isReturned && <span className="stamp-seal">{t('Returned', '退回')}</span>}
        </div></div>
        {isReturned && <p className="return-stamp">{typeof returned?.data.overBy === 'number'
          ? overBudget(returned.data.overBy, w) : t('Returned for changes', '退回修改')}</p>}
        <p className="handoff-message" data-phase={event?.type}>{event?.type === 'review-rejected'
          ? t('Review sends the draft back to Planning.', '審查站將這版方案退回規劃站。')
          : event ? message(event, w) : t('Review a plan to see the handoff.', '開始審查後，就能看到方案交接。')}</p>
        {done && events.length > 0 && <details className="event-history"><summary>{t('Read the handoff', '查看交接紀錄')}</summary>
          <ol>{events.map(item => <li key={item.seq}>{message(item, w)}</li>)}</ol></details>}
      </section>
      <section className="panel review-summary" aria-labelledby="dispatch-title">
        <span className="map-kicker">{w.rule(settings.policy)}</span>
        <h2 id="dispatch-title">{status}</h2>
        {displayDraft && <><PlanMetrics plan={displayDraft} w={w} /><p>{w.waiting(approved ? plateData(state, displayDraft).reduce((sum, item) => sum + item.waiting, 0) : plannedWait(displayDraft))}</p></>}
        {settings.dailyBudget !== undefined && <p className="review-budget-note">{t(`Demo budget: ${cash(settings.dailyBudget)} CAD`, `示範預算：${cash(settings.dailyBudget)} 加幣`)}</p>}
        {ready && proposal && <>
          <button type="button" className="primary" onClick={() => approve(proposal.taskId)}>
            {canCompare ? t('Approve revised dispatch', '核准修正版') : t('Approve dispatch', '核准送餐')} <Check size={19} /></button>
          {raisedLimit !== undefined && <button type="button" className="subtle" onClick={() => replan(raisedLimit)}>
            {t(`Raise limit to ${cash(raisedLimit)} to fit the first draft`, `提高上限至 ${cash(raisedLimit)}，讓第一版符合預算`)}</button>}
        </>}
        {done && approved && !budgetEdited && <button type="button" className="primary" onClick={goDrive}>{t('Open driver view', '開啟司機畫面')} <ArrowRight size={19} /></button>}
        {done && !ready && (!approved || budgetEdited) && <>
          <button type="button" className="primary" disabled={busy} onClick={() => replan()}>{t('Review a plan', '審查送餐方案')} <ArrowRight size={19} /></button>
          {!reviewed && <button type="button" className="subtle" onClick={goCompare}>{t('Compare sharing rules', '比較分配規則')}</button>}
        </>}
      </section>
    </div>
    {canCompare && <Tradeoff first={first} revised={reviewed} state={state} w={w} overBy={overBy} />}
  </>
}

export default function Review(props: ReviewProps) {
  const { state, w, busy, settings, setSettings, replan } = props
  const { t, cash } = w
  const report = state.events.findLast(event => event.type === 'disruption-applied' && event.day === state.snapshot.world.day)
  const task = state.reviewTrace?.taskId
  const events = state.events.filter(event => event.taskId === task && !['dispatch-approved', 'dispatch-suspended'].includes(event.type))
  if (report && events.length) events.unshift(report)
  const budget = settings.dailyBudget
  return <>
    <header className="page-heading"><div><h1 id="page-title" tabIndex={-1}>{t('Review dispatch', '審查送餐方案')}</h1>
      <p>{t('Follow the handoff and choose a plan.', '查看各站的審查結果，再選擇送餐方案。')}</p></div></header>
    <ReviewStory key={task ?? 'empty'} {...props} events={events} />
    <details className="panel configuration"><summary><Wallet size={18} />{t('Daily spending limit', '每日支出上限')} · {budget === undefined ? t('No limit', '無上限') : cash(budget)}</summary>
      <div className="settings-body">
        <label>{t('Budget in Canadian dollars', '預算（加幣）')}
          <input type="range" min="0" max={Math.max(1500, budget ?? 0)} step=".01" value={budget ?? 1500}
            onChange={event => setSettings({ ...settings, dailyBudget: Math.round(event.currentTarget.valueAsNumber * 100) / 100 })} />
        </label>
        <output>{budget === undefined ? t('No limit', '無上限') : cash(budget)}</output>
        <button className="subtle" type="button" onClick={() => setSettings({ ...settings, dailyBudget: undefined })}>{t('Remove limit', '取消上限')}</button>
        <button type="button" className="subtle" disabled={busy} onClick={() => replan()}>{t('Recheck plan', '重新審查方案')}</button>
      </div>
    </details>
  </>
}
