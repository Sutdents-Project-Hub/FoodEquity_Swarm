import { useEffect, useState } from 'react'
import { ArrowDown, ArrowRight, ArrowUp, Check, Clock3, FileCheck2, Pause, Play, SkipForward, Sunset, Trash2, Truck, Wallet } from 'lucide-react'
import type { DayState, Disruption, EngineEvent, Options, Plan } from '../engine'
import type { Forecast } from '../engine/worker'
import { demoBudget } from '../engine/parameters'
import { disruptionName, heldNote, noPlanReason, plannedWait, siteName, wasted } from './format'
import type { Words } from './format'
import { ChangeMark, Plate, Workstation } from './Illustrations'
import Map, { RouteThumbnail } from './Map'
import { isHeld, plateData } from './plans'

const stages = [
  { key: 'Intake', en: 'Intake', zh: '接報' },
  { key: 'Planning', en: 'Planning', zh: '規劃' },
  { key: 'Review', en: 'Review', zh: '審查' },
  { key: 'Oversight', en: 'Final check', zh: '最後核對' },
] as const

/** A review that ends without a plan stays on the reviewer's desk. */
const indexFor = (event?: EngineEvent) => event?.type === 'human-required' ? 2 : Math.max(0, stages.findIndex(stage => stage.key === event?.agent))

const timeFor = (type?: EngineEvent['type']) => {
  if (type === 'review-rejected') return 2300
  if (type === 'plan-proposed') return 1600
  return 670
}

function overBudget(amount: number, { t, cash }: Words) {
  return t(`${cash(amount)} over the limit`, `超出上限 ${cash(amount)}`)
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
    case 'plan-proposed': return Number(data?.bids)
      ? t(`The vans placed ${n(Number(data?.bids))} bids${Number(data?.trades) ? ` and traded stops ${n(Number(data?.trades))} ${Number(data?.trades) === 1 ? 'time' : 'times'}` : ''}. ${n(Number(data?.onTime))} meals on time.`,
        `車隊出價 ${n(Number(data?.bids))} 次${Number(data?.trades) ? `，車與車換站 ${n(Number(data?.trades))} 次` : ''}，${n(Number(data?.onTime))} 份可準時送達。`)
      : t(`${n(Number(data?.onTime))} meals on time.`, `${n(Number(data?.onTime))} 份可準時送達。`)
    case 'review-rejected': return typeof data?.overBy === 'number'
      ? t(`${cash(data.overBy)} over the limit. Back to Planning.`, `這版超出上限 ${cash(data.overBy)}，退回重新規劃。`)
      : Array.isArray(data?.codes) && data.codes.includes('no-service') ? t('This draft reaches nobody. Back to Planning.', '這版一站都送不到，退回重新規劃。')
      : t('This draft breaks a delivery limit. Back to Planning.', '這版超出配送限制，退回重新規劃。')
    case 'review-passed': return t(`Checked ${n(Number(data?.onTime))} on-time meals.`, `已核對 ${n(Number(data?.onTime))} 份準時送達。`)
    case 'approval-requested': return t(`${n(Number(data?.unmetMeals))} still waiting. Ready for approval.`, `還有 ${n(Number(data?.unmetMeals))} 人等餐，等候核准。`)
    case 'human-required': return t('No draft passed. A person must decide.', '沒有任何一版通過，請你決定。')
    default: return t('Delivery report received.', '已收到送餐資訊。')
  }
}

/** What each station has actually produced so far, read from the recorded events. */
function stationNotes(events: EngineEvent[], state: DayState, w: Words) {
  const { t, n, cash } = w
  const latest = (...types: EngineEvent['type'][]) => events.findLast(event => types.includes(event.type))
  const report = latest('disruption-applied')
  const draft = latest('plan-proposed')?.data
  const verdict = latest('review-rejected', 'review-passed')
  const final = latest('approval-requested')?.data
  const over = verdict?.type === 'review-rejected' ? verdict.data.overBy : undefined
  return [
    report && disruptionName(report.data.change as Disruption, w, state.snapshot.world.sites),
    draft && (Number(draft.bids) ? t(`${n(Number(draft.bids))} bids${Number(draft.trades) ? `, ${n(Number(draft.trades))} stop ${Number(draft.trades) === 1 ? 'trade' : 'trades'}` : ''}`,
      `出價 ${n(Number(draft.bids))}${Number(draft.trades) ? `、車間換站 ${n(Number(draft.trades))}` : ''}`)
      : t(`${n(Number(draft.onTime))} on time`, `${n(Number(draft.onTime))} 份準時`)),
    verdict && (verdict.type === 'review-passed' ? Number(verdict.data.cost) > (state.options.dailyBudget ?? Infinity) + .005 ? t('No new trips', '不加開車趟') : t('Within limits', '符合限制')
      : typeof over === 'number' ? t(`${cash(over)} over`, `超出 ${cash(over)}`) : t('Returned', '退回')),
    final && t(`${n(Number(final.unmetMeals))} waiting`, `${n(Number(final.unmetMeals))} 人等餐`),
  ]
}

type ReviewProps = {
  state: DayState; forecast: Forecast; w: Words; busy: boolean; reduced: boolean; settings: Options; setSettings: (value: Options) => void;
  replan: (budget?: number) => void; approve: (task: string) => void; closeDay: () => void;
  goDrive: () => void; goCompare: () => void; goToday: () => void;
}

function PlanMetrics({ plan, w }: { plan: Plan; w: Words }) {
  const { t, n, cash, time } = w
  const arrival = Math.max(...plan.trips.flatMap(trip => trip.stops.map(stop => stop.arrive)))
  return <dl className="gauges">
    <div><Plate fill={plan.metrics.coverage} size={36} /><dt>{t('On-time meals', '準時送達')}</dt><dd>{n(plan.metrics.onTime)}</dd></div>
    <div><Clock3 size={24} /><dt>{t('Last arrival', '最晚抵達')}</dt><dd>{Number.isFinite(arrival) ? time(arrival) : '—'}</dd></div>
    <div><Wallet size={24} /><dt>{t('Estimated cost', '預估費用')}</dt><dd>{cash(plan.metrics.cost)}</dd></div>
  </dl>
}

function Tradeoff({ first, revised, state, w, overBy }: {
  first: Plan; revised: Plan; state: DayState; w: Words; overBy?: number;
}) {
  const { t, n, cash } = w
  const original = plateData(state, first)
  const revision = plateData(state, revised).map((item, index) => ({ ...item, change: item.waiting - original[index].waiting }))
  const increase = plannedWait(revised) - plannedWait(first)
  const saving = first.metrics.cost - revised.metrics.cost
  const waste = wasted(revised) - wasted(first)
  const mostAffected = [...revision].filter(item => item.change > 0).sort((a, b) => b.change - a.change).slice(0, 3)
  const tags = Object.fromEntries(mostAffected.map((item, index) => [item.site.id, 'ABC'[index]]))
  return <section className="panel review-effects" aria-labelledby="effects-title">
    <div className="review-effects-heading"><h2 id="effects-title">{t('What changed between drafts?', '兩版方案差在哪裡？')}</h2>
      {overBy !== undefined && <p>{t('First draft', '第一版')} · {overBudget(overBy, w)}</p>}</div>
    <div className="review-evidence">
      {[{ plan: first, plates: original, name: t('First draft', '第一版') }, { plan: revised, plates: revision, name: t('Revised draft', '修正版') }]
        .map(({ plan, plates, name }) => <figure className="review-map" key={name}>
          <figcaption><strong>{name}</strong><small>{w.waiting(plannedWait(plan))}</small>
            <small className="review-map-metrics"><span>{t(`${n(plan.metrics.onTime)} on time`, `${n(plan.metrics.onTime)} 份準時`)}</span><span>{cash(plan.metrics.cost)}</span></small>
          </figcaption>
          <Map w={w} world={state.snapshot.world} compact plan={plan} plates={plates} tags={tags} />
        </figure>)}
      <div className="tradeoff-summary">
        <div><span className="tradeoff-icon"><Wallet size={21} />{saving >= 0 ? <ArrowDown size={16} /> : <ArrowUp size={16} />}</span>
          <strong>{cash(Math.abs(saving))}</strong><span>{saving >= 0 ? t('saved', '省下的費用') : t('more in costs', '新增的費用')}</span></div>
        <div className={increase > 0 ? 'tradeoff-waiting' : ''}><span className="tradeoff-icon"><Plate fill={.3} size={24} />{increase >= 0 ? <ArrowUp size={16} /> : <ArrowDown size={16} />}</span>
          <strong>{n(Math.abs(increase))}</strong><span>{increase >= 0 ? t('more people waiting', '等餐人數增加') : t('fewer people waiting', '等餐人數減少')}</span></div>
        <div className={waste > 0 ? 'tradeoff-waiting' : ''}><span className="tradeoff-icon"><Trash2 size={21} />{waste >= 0 ? <ArrowUp size={16} /> : <ArrowDown size={16} />}</span>
          <strong>{n(Math.abs(waste))}</strong><span>{waste >= 0 ? t('more meals thrown away', '多丟掉的餐') : t('fewer meals thrown away', '少丟掉的餐')}</span></div>
      </div>
    </div>
    {mostAffected.length > 0 && <div className="review-affected"><span><ChangeMark better={false} />{t('More people waiting', '等餐人數增加')}</span>
      <ul>{mostAffected.map(item => <li key={item.site.id}><b className="site-tag">{tags[item.site.id]}</b>{siteName(item.site)} <span className="loss">+{n(item.change)}</span></li>)}</ul></div>}
  </section>
}

/** The plan drivers follow while another one is under review. It keeps its own rule, limit and figures. */
function InForce({ plan, pending, w, goDrive }: { plan: Plan; pending: boolean; w: Words; goDrive: () => void }) {
  const { t, n, cash } = w
  const { policy, dailyBudget } = plan.options
  return <div className="in-force"><p><Truck size={18} aria-hidden="true" /><strong>{pending
    ? t(`Until you approve, vans follow the “${w.rule(policy)}” plan.`, `核准之前，仍照「${w.rule(policy)}」方案送餐。`)
    : t(`Vans still follow the “${w.rule(policy)}” plan.`, `仍照「${w.rule(policy)}」方案送餐。`)}</strong></p>
    <dl>
      <div><dt>{t('On time', '準時送達')}</dt><dd>{n(plan.metrics.onTime)}</dd></div>
      <div><dt>{t('Waiting', '等餐')}</dt><dd>{n(plannedWait(plan))}</dd></div>
      <div><dt>{t('Cost', '費用')}</dt><dd>{cash(plan.metrics.cost)}</dd></div>
      <div><dt>{t('Limit', '上限')}</dt><dd>{dailyBudget === undefined ? t('None', '無') : cash(dailyBudget)}</dd></div>
    </dl>
    <button type="button" className="subtle" onClick={goDrive}>{t('Open driver view', '開啟司機畫面')} <ArrowRight size={18} /></button></div>
}

function ReviewStory({ state, forecast, w, busy, reduced, settings, replan, approve, closeDay, goDrive, goCompare, goToday, events }: ReviewProps & { events: EngineEvent[] }) {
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
  const { blocked, current, stage } = forecast
  const closed = stage === 'closed'
  const { proposal, approved: live } = state
  // The plan on the road may come from an earlier review than the one shown here.
  const approved = live?.taskId === task ? live : undefined
  const end = Math.max(0, events.length - 1)
  if (reduced && cursor < end) setCursor(end)
  const position = reduced || approved || closed ? end : Math.min(cursor, end)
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
  const finished = ready && !proposal.plan.trips.length
  const canCompare = done && first && reviewed && first !== reviewed && !!returned
  const refused = done && !proposal && !approved && !!blocked
  const stuck = refused && blocked !== 'limit'
  const outdated = done && !!task && !proposal && !approved && !blocked
  // Confirmed drops replace the figures the plan was approved with.
  const displayDraft = approved && current ? { ...current, trips: approved.plan.trips } : done ? reviewed ?? draft : draft
  const drops = state.snapshot.receipts.filter(receipt => receipt.taskId === approved?.taskId).length
  const held = approved ? state.snapshot.world.vans.filter(van => isHeld(forecast.handovers[van.id])) : []
  const shown = task ? state.options : settings
  const notes = stationNotes(prefix, state, w)
  const choosing = ready && canCompare && raisedLimit !== undefined
  const status = busy ? t('Checking the delivery plan…', '正在檢查送餐方案…')
    : closed ? t('The day is over', '今天的送餐已結束')
    : finished ? t('Nothing left to deliver', '沒有要再送的餐點')
    : ready ? choosing ? t('Which plan goes out?', '要用哪一版出車？') : t('Ready to dispatch', '可以出車了')
    : approved ? held.length ? t('The rest needs a new plan', '其餘站點要重新規劃') : t('Dispatch approved', '送餐已核准')
    : refused ? t('This version did not pass', '這版沒通過')
    : outdated ? t('This draft is out of date', '這版已經過期')
    : !task && stage === 'lapsed' ? t('The rest needs a new plan', '其餘站點要重新規劃')
    : isReturned ? t('Sent back to Planning', '退回重新規劃')
    : draftNumber > 0 ? draftNumber === 1 ? t('First draft', '第一版') : t('Revised draft', '修正版')
    : done ? t('No plan to approve yet', '還沒有可核准的方案') : t('Delivery report', '送餐回報')

  useEffect(() => {
    if (done && task) {
      try { sessionStorage.setItem(replayKey, task) } catch { /* Playback still works. */ }
    }
  }, [done, task])

  useEffect(() => {
    if (reduced || approved || closed || !playing || done) return
    const timer = window.setTimeout(() => setCursor(value => value + 1), timeFor(event?.type) / speed)
    return () => clearTimeout(timer)
  }, [approved, closed, done, event, playing, reduced, speed])

  return <>
    <div className="review-studio">
      <section className="panel replay" aria-labelledby="replay-title">
        <div className="section-top"><h2 id="replay-title">{t('Plan handoff', '方案交接')}</h2>
          {!reduced && !approved && !closed && events.length > 1 && <div className="controls">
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
        <ol className="agent-steps" aria-label={t('Review steps', '審查步驟')}>{stages.map(({ key, en, zh }, index) =>
          <li key={key} aria-current={index === active ? 'step' : undefined} className={index === active ? 'active-agent' : undefined}>
            <Workstation stage={index} /><strong>{t(en, zh)}</strong>
            {notes[index] && <small className={index === 2 && isReturned ? 'loss' : undefined}>{notes[index]}</small>}
          </li>)}</ol>
        <div className="handoff-track" aria-hidden="true"><div className={isReturned ? 'handoff-card returned' : 'handoff-card'}
          style={{ left: `${active * 25 + 12.5}%` }}>
          <span><FileCheck2 size={15} />{draftNumber ? t(`Draft ${n(draftNumber)}`, `第 ${n(draftNumber)} 版`) : t('Report', '回報')}</span>
          <RouteThumbnail plan={draft} world={state.snapshot.world} />
          {isReturned && <span className="stamp-seal">{t('Returned', '退回')}</span>}
        </div></div>
        {isReturned && <p className="return-stamp">{typeof returned?.data.overBy === 'number'
          ? overBudget(returned.data.overBy, w) : t('Returned for changes', '退回修改')}</p>}
        <p className="handoff-message" data-phase={event?.type}>{closed && events.length ? t('A record of the last review.', '最後一次審查的紀錄。') : approved ? held.length ? t('Approved earlier. The rest needs a new plan.', '先前已核准，其餘站點要重新規劃。') : t('Approved. The drivers can go.', '已核准，司機可以出發了。') : event?.type === 'review-rejected' && typeof event.data.overBy === 'number' ? t('Back to Planning.', '退回重新規劃。')
          : event ? message(event, w) : t('Review a plan to see the handoff.', '開始審查後，就能看到方案交接。')}</p>
        {done && events.length > 0 && <details className="event-history"><summary>{t('Read the handoff', '查看交接紀錄')}</summary>
          <ol>{events.map(item => <li key={item.seq}>{message(item, w)}</li>)}</ol></details>}
      </section>
      <section className="panel review-summary" aria-labelledby="dispatch-title">
        {!closed && <span className="map-kicker">{w.rule(shown.policy)}</span>}
        <h2 id="dispatch-title">{status}</h2>
        {closed && current && <><p>{t(`${n(current.metrics.onTime)} meals were delivered. ${n(plannedWait(current))} people went without.`, `已送達 ${n(current.metrics.onTime)} 份，還有 ${n(plannedWait(current))} 人沒拿到餐。`)}</p>
          <button type="button" className="primary" onClick={goToday}>{t('Back to Today', '回到今天')} <ArrowRight size={19} /></button></>}
        {!closed && <>
        {refused && <p>{noPlanReason(blocked, shown, w)}</p>}
        {outdated && <p>{t('The day has moved on since this review.', '審查之後，今天的狀況又變了。')}</p>}
        {!task && stage === 'lapsed' && <p>{t('A drop was confirmed late, so the approved times no longer hold.', '有一站晚登記送達，核准的時間已經不準。')}</p>}
        {held.length > 0 && <p>{heldNote(held, w)}</p>}
        {displayDraft && !choosing && !outdated && <><PlanMetrics plan={displayDraft} w={w} /><p>{w.waiting(plannedWait(displayDraft))}
          {drops > 0 && <> · {t(`counts ${n(drops)} confirmed ${drops === 1 ? 'drop' : 'drops'}`, `已計入 ${n(drops)} 站實際送達`)}</>}</p></>}
        {choosing && <div className="choices" role="group" aria-label={t('Your decision', '你的決定')}>
          {[{ plan: proposal.plan, label: t('Approve the revised plan', '核准修正版'), act: () => approve(proposal.taskId) },
            { plan: first, label: t(`Raise the limit to ${cash(raisedLimit)}, use the first draft`, `上限提高到 ${cash(raisedLimit)}，改用第一版`), act: () => replan(raisedLimit) }]
            .map(({ plan, label, act }) => <button type="button" className="choice" key={label} onClick={act}>
              <span className="choice-label">{label}</span>
              <Plate fill={plan.metrics.coverage} size={44} />
              <span className="choice-wait"><b>{n(plannedWait(plan))}</b> {t('people wait', '人等餐')}</span>
              <span className="choice-detail"><Trash2 size={16} aria-hidden="true" />{t(`${n(wasted(plan))} meals thrown away`, `丟掉 ${n(wasted(plan))} 份餐`)}</span>
              <span className="choice-detail"><Wallet size={16} aria-hidden="true" />{t(`Costs ${cash(plan.metrics.cost)}`, `費用 ${cash(plan.metrics.cost)}`)}</span>
            </button>)}
        </div>}
        {shown.dailyBudget !== undefined && !refused && <p className="review-budget-note">{t(`Spending limit ${cash(shown.dailyBudget)}.`, `支出上限 ${cash(shown.dailyBudget)}。`)}{!state.snapshot.world.own && shown.dailyBudget === demoBudget &&
          t(' Set low for this demo, so you can watch Review return a plan. It is not a real food bank’s budget.', '這是刻意設低的示範值，用來展示審查退回，不是食物銀行的真實預算。')}{done && !choosing && reviewed && reviewed.metrics.cost > shown.dailyBudget + .005 &&
          t(' Vans on the road already cost more than that, so no other trip leaves.', '路上的車已經花超過上限，所以不再加開其他車趟。')}</p>}
        {ready && !choosing && !finished && <button type="button" className="primary" onClick={() => approve(proposal.taskId)}>{t('Approve dispatch', '核准送餐')} <Check size={19} /></button>}
        {done && approved && !budgetEdited && !held.length && <button type="button" className="primary" onClick={goDrive}>{t('Open driver view', '開啟司機畫面')} <ArrowRight size={19} /></button>}
        {(finished || (stuck && !budgetEdited)) && <button type="button" className="primary" disabled={busy} onClick={closeDay}><Sunset size={19} />{t('Close the day', '結束今天的送餐')}</button>}
        {stuck && !budgetEdited ? blocked === 'vans' && <button type="button" className="subtle" onClick={goToday}>{t('Report a repair time', '回報修車時間')}</button>
          : refused && raisedLimit !== undefined && !budgetEdited ? <button type="button" className="primary" disabled={busy} onClick={() => replan(raisedLimit)}>{t(`Raise the limit to ${cash(raisedLimit)}, use the first draft`, `上限提高到 ${cash(raisedLimit)}，改用第一版`)}</button>
          : done && !ready && (!approved || budgetEdited || held.length > 0) && <button type="button" className="primary" disabled={busy} onClick={() => replan()}>
            {held.length > 0 && !budgetEdited ? t('Plan the rest again', '重新規劃其餘站點') : !reviewed && state.snapshot.effects.length ? t('Replan delivery', '重新規劃送餐') : t('Review a plan', '審查送餐方案')} <ArrowRight size={19} /></button>}
        {done && !ready && !reviewed && !stuck && <button type="button" className="subtle" onClick={goCompare}>{t('Compare sharing rules', '比較分配規則')}</button>}
        {live && !approved && current && <InForce plan={current} pending={!!proposal} w={w} goDrive={goDrive} />}
        </>}
      </section>
    </div>
    {canCompare && !closed && <Tradeoff first={first} revised={reviewed} state={state} w={w} overBy={overBy} />}
  </>
}

export default function Review(props: ReviewProps) {
  const { state, forecast, w, busy, settings, setSettings, replan } = props
  const { t, cash } = w
  const report = state.events.findLast(event => event.type === 'disruption-applied' && event.day === state.snapshot.world.day)
  const task = state.reviewTrace?.taskId
  const events = state.events.filter(event => event.taskId === task && !['dispatch-approved', 'dispatch-suspended', 'receipt-recorded'].includes(event.type))
  if (report && events.length) events.unshift(report)
  const budget = settings.dailyBudget
  const cost = state.reviewTrace?.plans[0]?.metrics.cost ?? forecast.current?.metrics.cost ?? 0
  const most = Math.max(1500, Math.ceil(cost / 1000) * 1500, budget ?? 0)
  return <>
    <header className="page-heading"><div><h1 id="page-title" tabIndex={-1}>{t('Review dispatch', '審查送餐方案')}</h1>
      <p>{t('Watch the plan get checked, then decide.', '看方案怎麼被審查，再決定要不要出車。')}</p></div></header>
    <ReviewStory key={task ?? 'empty'} {...props} events={events} />
    {forecast.stage !== 'closed' && <details className="panel configuration"><summary><Wallet size={18} />{t('Daily spending limit', '每日支出上限')} · {budget === undefined ? t('No limit', '無上限') : cash(budget)}</summary>
      <div className="settings-body">
        <label>{t('Budget in Canadian dollars', '預算（加幣）')}
          <input type="range" min="0" max={most} step=".01" value={budget ?? most}
            onChange={event => setSettings({ ...settings, dailyBudget: Math.round(event.currentTarget.valueAsNumber * 100) / 100 })} />
        </label>
        <output>{budget === undefined ? t('No limit', '無上限') : cash(budget)}</output>
        <button className="subtle" type="button" onClick={() => setSettings({ ...settings, dailyBudget: undefined })}>{t('Remove limit', '取消上限')}</button>
        <button type="button" className="subtle" disabled={busy} onClick={() => replan()}>{t('Recheck plan', '重新審查方案')}</button>
      </div>
    </details>}
  </>
}
