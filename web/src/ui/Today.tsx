import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowDown, ArrowRight, ClipboardCheck, CloudLightning, Clock3, FileX2, Layers, List, MapPin, MapPinned, Megaphone, Pause, Play, Sunset, Trash2, Truck } from 'lucide-react'
import type { DayState, Disruption, Plan } from '../engine'
import type { Forecast } from '../engine/worker'
import { disruptionName, explanation, heldNote, noPlanReason, plannedWait, siteName, unchangedNote, wasted } from './format'
import type { Words } from './format'
import { ChangeMark, Illustration, People, Plate, VanFace, vanColors } from './Illustrations'
import { usePlayback } from './playback'
import type { Clock } from './playback'
import { dayEnd, isHeld, lastReturn, plateData, waitingDuring } from './plans'
import type { PlateData } from './Map'

const Map = lazy(() => import('./Map'))
const Intake = lazy(() => import('./Intake'))
const ReportForm = lazy(() => import('./ReportForm'))
const quick = [
  { type: 'breakdown', vanId: 'van-2' },
  { type: 'delay', vanId: 'van-3', minutes: 90 },
  { type: 'surge', siteId: 'site-3', added: 65 },
  { type: 'closure', siteId: 'site-16', minutes: 180 },
  { type: 'donation', meals: 150, readyIn: 50, usableFor: 170 },
] as const satisfies readonly Disruption[]
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

function SiteRow({ item, waiting, w, select, expanded }: { item: PlateData; waiting: number; w: Words; select: () => void; expanded: boolean }) {
  const { t, n } = w
  const change = item.change ?? 0
  return <button type="button" className="site-row" onClick={select} aria-expanded={expanded}>
    <Plate fill={item.requested ? 1 - waiting / item.requested : 1} />
    <span><strong>{siteName(item.site)}</strong><small>{t(`${n(waiting)} of ${n(item.requested)} waiting`,
      `${n(item.requested)} 人中 ${n(waiting)} 人等餐`)}</small></span>
    {change ? <span className={change > 0 ? 'loss' : 'gain'}>{change > 0 ? '+' : '−'}{n(Math.abs(change))}
      <span className="visually-hidden">{change > 0 ? t(' more waiting', ' 人，等餐增加') : t(' fewer waiting', ' 人，等餐減少')}</span></span> : <ArrowRight size={16} />}
  </button>
}

/** `playing` hides what only the finished forecast can say. */
function SiteDetail({ item, waiting, playing, closed, w, reason }: {
  item: PlateData; waiting: number; playing: boolean; closed: boolean; w: Words; reason?: string;
}) {
  const { t, n, time } = w
  const served = item.requested - waiting
  const carried = item.site.carriedOver.lowIncome + item.site.carriedOver.other
  return <div className="site-detail">
    <People fill={item.requested ? served / item.requested : 1} />
    <p>{closed ? t(`${n(served)} of ${n(item.requested)} got a meal`, `${n(item.requested)} 人中有 ${n(served)} 人拿到餐`)
      : t(`${n(served)} of ${n(item.requested)} covered`, `${n(item.requested)} 人中有 ${n(served)} 人已分配到餐點`)}</p>
    <p><Clock3 size={16} /> {time(item.site.open[0])}–{time(item.site.open[1])}</p>
    {!playing && item.lowWaiting !== undefined && <p>{t(`${n(item.lowWaiting)} low-income requests still open`, `還有 ${n(item.lowWaiting)} 位低收入家庭成員等餐`)}</p>}
    {carried > 0 && <p>{t(`${n(carried)} carried over from yesterday`, `有 ${n(carried)} 份需求從昨天延續到今天`)}</p>}
    {!playing && reason && <p>{reason}</p>}
  </div>
}

/** The list follows the same clock as the map. Its order comes from the finished forecast, so rows never jump. */
function SiteList({ items, plates, start, plan, clock, selected, closed, pick, w }: {
  items: PlateData[]; plates: PlateData[]; start: PlateData[]; plan?: Plan; clock: Clock;
  selected?: string; closed: boolean; pick: (id: string) => void; w: Words;
}) {
  const minute = useSyncExternalStore(clock.subscribe, clock.get)
  const waiting = waitingDuring(plates, start, plan, minute)
  return <ul className="site-list">{items.map(item => {
    const { id } = item.site
    const need = plan?.unmet.find(entry => entry.siteId === id)
    const count = waiting[plates.indexOf(item)]
    return <li key={id}>
      <SiteRow item={item} waiting={count} w={w} select={() => pick(id)} expanded={selected === id} />
      {selected === id && <SiteDetail item={item} waiting={count} playing={minute !== undefined} closed={closed} w={w} reason={need && explanation(need.code, w)} />}
    </li>
  })}</ul>
}

/** Counts down with the vans for people watching. Screen readers get the finished number, once. */
function Headcount({ clock, plates, start, plan, ended, closed, w }: {
  clock: Clock; plates: PlateData[]; start: PlateData[]; plan?: Plan; ended: boolean; closed: boolean; w: Words;
}) {
  const { t, n } = w
  const minute = useSyncExternalStore(clock.subscribe, clock.get)
  const requested = sum(plates.map(item => item.requested))
  const phrase = (count: number) => closed ? t(`${n(count)} of ${n(requested)} people went without a meal`, `${n(requested)} 人中有 ${n(count)} 人沒拿到餐`)
    : t(`${n(count)} of ${n(requested)} people still waiting`, `${n(requested)} 人中還有 ${n(count)} 人等餐`)
  if (!plan) return <h2 id="map-title">{t('No reviewed route available', '目前沒有通過審查的路線')}</h2>
  const final = phrase(sum(plates.map(item => item.waiting)))
  const [before, after] = phrase(-1).split(n(-1))
  return <>
    <h2 id="map-title"><span className="visually-hidden">{final}</span>
      <span aria-hidden="true">{before}<strong className="headcount">{n(sum(waitingDuring(plates, start, plan, minute)))}</strong>{after}</span></h2>
    <p className="visually-hidden" role="status">{ended ? final : ''}</p>
  </>
}

function MapClock({ clock, end, closed, w }: { clock: Clock; end: number; closed: boolean; w: Words }) {
  const minute = useSyncExternalStore(clock.subscribe, clock.get)
  return <span className="map-clock"><Clock3 size={16} aria-hidden="true" />{minute === undefined
    ? closed ? w.t(`Result at ${w.time(end)}`, `${w.time(end)}的結果`) : w.t(`Forecast for ${w.time(end)}`, `預估至${w.time(end)}`) : <span aria-hidden="true">{w.time(Math.floor(minute))}</span>}</span>
}

function WaitBars({ rows, w }: { rows: { label: string; count: number; tone?: string }[]; w: Words }) {
  const most = Math.max(1, ...rows.map(row => row.count))
  return <dl className="impact-totals">{rows.map(({ label, count, tone }) => <div key={label} className={tone}>
    <dt>{label}</dt>
    <dd><span className="wait-bar" aria-hidden="true"><i style={{ width: `${count / most * 100}%` }} /></span>{w.n(count)}</dd>
  </div>)}</dl>
}

export default function Today({ state, forecast, w, busy, reduced, onDisrupt, onReplan, onReplanRest, onDrive, onCompare, onReview, onClose, onNext, onSetup }: {
  state: DayState; forecast: Forecast; w: Words; busy: boolean; reduced: boolean;
  onDisrupt: (change: Disruption, at?: number) => Promise<boolean>; onReplan: () => Promise<boolean>; onReplanRest: () => void; onDrive: (id: string) => void;
  onCompare: () => void; onReview: () => void; onClose: () => void; onNext: () => void; onSetup: () => void;
}) {
  const { t, n, time } = w
  const { world, effects, receipts } = state.snapshot
  const last = effects.at(-1)?.change
  const { stage, blocked, before, unchanged, current } = forecast
  const closed = stage === 'closed'
  const replanned = stage === 'reviewed' || stage === 'approved'
  const [disruptions, setDisruptions] = useState(false)
  const [income, setIncome] = useState(false)
  const [allSites, setAllSites] = useState(false)
  const [selected, setSelected] = useState<string>()
  const picker = useRef<HTMLHeadingElement>(null)
  const nextStep = useRef<HTMLButtonElement>(null)
  const movingOn = useRef(false)
  const mapPanel = useRef<HTMLElement>(null)
  const impactPanel = useRef<HTMLElement>(null)
  const [desktopFit, setDesktopFit] = useState(0)
  const drawer = useRef<HTMLElement>(null)
  const pointerStart = useRef<number | null>(null)
  // Until a plan passes review, the map shows what happens if nobody acts.
  const plan = replanned ? current : unchanged ?? current
  const broken = world.vans.flatMap(({ id }) => {
    const latest = effects.findLast(({ change }) => change.type === 'breakdown' && change.vanId === id)
    return latest?.change.type === 'breakdown' && (latest.change.minutes === undefined || world.now < latest.at + latest.change.minutes) ? [id] : []
  })
  const held = world.vans.filter(van => isHeld(forecast.handovers[van.id]))
  // Before replanning, marks show what the setback cost. Afterwards they show what the new plan changed.
  const reference = replanned ? unchanged : before
  const earlier = reference && plateData(state, reference)
  const plates = plateData(state, plan).map((item, index) => ({ ...item, change: earlier && item.waiting - earlier[index].waiting }))
  const start = plateData(state)
  const end = lastReturn(plan, world.now)
  const playback = usePlayback(plan, world.now, end, !reduced && !last && stage === 'estimate', reduced)
  const { clock, status, speed, setSpeed, toggle } = playback
  const playing = status === 'playing'
  const currentWaiting = sum(plates.map(item => item.waiting))
  const sorted = [...plates].sort((a, b) => (replanned ? Math.abs(b.change ?? 0) - Math.abs(a.change ?? 0)
    : (b.change ?? 0) - (a.change ?? 0)) || b.waiting - a.waiting)
  const better = sorted.filter(item => (item.change ?? 0) < 0)
  const worse = sorted.filter(item => (item.change ?? 0) > 0)
  const gains = better.length
  const losses = worse.length
  // The short list after replanning takes turns, so sites that lose out are never below the fold.
  const highlights = replanned && gains && losses
    ? [...better.map((item, index) => ({ item, turn: index * 2 })), ...worse.map((item, index) => ({ item, turn: index * 2 + 1 }))]
      .sort((a, b) => a.turn - b.turn).map(({ item }) => item) : sorted
  const picked = plates.find(item => item.site.id === selected)
  const rows = desktopFit ? Math.max(2, Math.floor((desktopFit - (replanned ? 132 : 104)) / 60)) : 3
  const visibleSites = allSites ? sorted : highlights.slice(0, rows)
  const shortList = picked && !visibleSites.includes(picked) ? [picked, ...visibleSites] : visibleSites
  const saved = unchanged && current ? plannedWait(unchanged) - plannedWait(current) : undefined
  const spared = unchanged && current ? wasted(unchanged) - wasted(current) : undefined
  const lostMeals = !replanned && unchanged && before ? wasted(unchanged) - wasted(before) : 0
  const canDisrupt = world.now < dayEnd(world)
  const { own } = world

  useEffect(() => {
    if (disruptions) picker.current?.focus()
  }, [disruptions])

  // The next step only exists once the review is on screen.
  useEffect(() => {
    if (!movingOn.current || !nextStep.current) return
    movingOn.current = false
    nextStep.current.focus()
  }, [stage])

  useEffect(() => {
    const map = mapPanel.current
    const impact = impactPanel.current
    if (!map) return
    const media = matchMedia('(min-width: 1050px)')
    const sync = () => setDesktopFit(media.matches ? Math.max(0, map.offsetHeight - (impact ? impact.offsetHeight + 16 : 0)) : 0)
    const observer = new ResizeObserver(sync)
    observer.observe(map)
    if (impact) observer.observe(impact)
    media.addEventListener('change', sync)
    sync()
    return () => { observer.disconnect(); media.removeEventListener('change', sync) }
  }, [last, stage])

  function pick(id: string, fromMap = false) {
    setSelected(current => current === id ? undefined : id)
    if (fromMap) drawer.current?.scrollIntoView({ block: 'nearest', behavior: reduced ? 'instant' : 'smooth' })
  }

  async function disrupt(change: Disruption, at?: number) {
    if (await onDisrupt(change, at)) {
      setDisruptions(false)
      requestAnimationFrame(() => document.querySelector<HTMLElement>('#page-title')?.focus())
    }
  }

  async function replan() {
    movingOn.current = true
    if (!await onReplan()) movingOn.current = false
  }

  return <>
    <header className="page-heading today-heading">
      <div className="heading-copy"><h1 id="page-title" tabIndex={-1}>{t('Who is still waiting for a meal?', '今天誰還在等餐？')}</h1>
        {own ? <p>{t(`${n(world.sites.length)} ${world.sites.length === 1 ? 'site' : 'sites'}, ${n(world.vans.length)} ${world.vans.length === 1 ? 'van' : 'vans'}, ${n(sum(world.stock.map(batch => batch.meals)))} meals. Drive times and costs are estimates.`,
          `${n(world.sites.length)} 站、${n(world.vans.length)} 台車、${n(sum(world.stock.map(batch => batch.meals)))} 份餐。行車時間和費用是估算值。`)}</p>
        : !last && <p>{t('In October 2026, ', '2026 年 10 月，')}<a href="https://globalnews.ca/news/12099225/second-harvest-truck-vandalism/" target="_blank" rel="noreferrer">
            {t('thieves put seven Second Harvest food trucks out of service', '多倫多 Second Harvest 有七台送餐車遭竊賊破壞而停駛')}</a>
          {t('. This simulation shows who goes without when a van is lost.', '。這個模擬讓你看見，少了一台車，誰會吃不到飯。')}</p>}
      </div>
      <div className="heading-actions">
        {!disruptions && canDisrupt && !last && (own ? <>
          {stage === 'estimate' ? <button className="primary" type="button" disabled={busy} onClick={onReplanRest}><ClipboardCheck size={19} />{t('Review today’s plan', '審查今天的方案')}</button>
            : stage === 'reviewed' && <button className="primary" type="button" onClick={onReview}><ClipboardCheck size={19} />{t('Approve today’s plan', '核准今天的方案')}</button>}
          <button className="subtle" type="button" onClick={() => setDisruptions(true)}><Megaphone size={18} />{t('Report a change', '回報狀況')}</button>
        </> : <button className="primary" type="button" onClick={() => setDisruptions(true)}><CloudLightning size={19} />{t('Simulate a setback', '模擬突發狀況')}</button>)}
        <button className="subtle" type="button" onClick={onSetup}><MapPinned size={18} />{own ? t('Edit your day', '修改你的一天') : t('Use your own sites', '換成你的資料')}</button>
      </div>
    </header>
    {disruptions && <section className="panel disruption-panel" aria-labelledby="disruption-title">
      <div className="section-top"><h2 id="disruption-title" ref={picker} tabIndex={-1}>{t('What happened?', '發生什麼事？')}</h2>
        <button type="button" className="subtle" onClick={() => {
          setDisruptions(false)
          requestAnimationFrame(() => document.querySelector<HTMLElement>('#page-title')?.focus())
        }}>{t('Cancel', '取消')}</button>
      </div>
      <div className="disruption-options">{own
        ? <Suspense fallback={<p role="status">{t('Opening the report form…', '正在開啟回報表單…')}</p>}>
          <ReportForm state={state} w={w} busy={busy} onReport={(change, at) => void disrupt(change, at)}>{apply => <Intake w={w} world={world} busy={busy} apply={apply} />}</ReportForm>
        </Suspense>
        : <><div className="disruption-grid">{quick.map(change => <button type="button" key={change.type} disabled={busy}
          onClick={() => void disrupt(change)}><Illustration kind={change.type} /><span>{disruptionName(change, w, world.sites)}</span></button>)}</div>
        <Suspense fallback={<p role="status">{t('Opening the message box…', '正在開啟訊息欄…')}</p>}>
          <Intake w={w} world={world} busy={busy} apply={change => void disrupt(change)} />
        </Suspense></>}
      </div>
    </section>}
    <div className="today-grid">
      <section className="panel map-panel" ref={mapPanel} aria-labelledby="map-title">
        <div className="map-heading">
          <div><span className="map-kicker"><MapPin size={16} />{t(`Day ${n(world.day)}`, `第 ${n(world.day)} 天`)} <span aria-hidden="true">·</span> {time(world.now)}</span>
            <Headcount clock={clock} plates={plates} start={start} plan={plan} ended={status === 'ended'} closed={closed} w={w} />
          </div>
          <button type="button" className="icon-button layer-button" aria-pressed={income} title={t('Low-income layer', '低收入比例圖層')}
            aria-label={t('Low-income layer', '低收入比例圖層')} onClick={() => setIncome(value => !value)}><Layers size={19} /></button>
        </div>
        <Suspense fallback={<p className="map-loading" role="status">{t('Loading Toronto map…', '正在載入多倫多地圖…')}</p>}>
          <Map plates={plates} world={world} plan={plan} homeward={closed ? undefined : state.snapshot.homeward} old={last && replanned ? unchanged : undefined} selected={selected} broken={broken}
            onSite={id => pick(id, true)} onVan={onDrive} startingPlates={start} income={income} clock={clock} w={w} />
        </Suspense>
        {income && <div className="income-key">
          <span>{t('Low-income share by neighbourhood (2020 income)', '各社區低收入人口比例（2020 年所得）')}</span>
          <span><i />{t('Under', '低於')} {w.pct(.13)}</span><span><i />{w.pct(.13)}–{w.pct(.22)}</span><span><i />{w.pct(.22)}+</span>
        </div>}
        <div className="map-footer"><div className="map-key"><span><i />{closed ? t('Meal delivered', '已送達') : t('Meal planned', '已分配餐點')}</span><span><i />{closed ? t('No meal', '沒拿到餐') : t('Still waiting', '尚在等餐')}</span>
          {losses > 0 && <span><ChangeMark better={false} />{t('More waiting', '等餐增加')}</span>}
          {gains > 0 && <span><ChangeMark better />{t('Fewer waiting', '等餐減少')}</span>}</div>
          <div className="controls">
            <MapClock clock={clock} end={end} closed={closed} w={w} />
            {!reduced && plan && !closed && <><button className="icon-button" type="button" title={playing ? t('Pause vans', '暫停車輛') : t('Play vans', '播放車輛動態')}
              aria-label={playing ? t('Pause vans', '暫停車輛') : t('Play vans', '播放車輛動態')} onClick={toggle}>
              {playing ? <Pause size={18} /> : <Play size={18} />}
            </button><label className="visually-hidden" htmlFor="map-speed">{t('Van playback speed', '車輛播放速度')}</label><select id="map-speed"
              value={speed} onChange={event => setSpeed(Number(event.currentTarget.value))}><option value={1}>1×</option><option value={2}>2×</option><option value={4}>4×</option></select></>}
          </div>
        </div>
      </section>
      <div className="today-aside">
        {(last || held.length > 0 || ['returned', 'lapsed', 'closed'].includes(stage)) && <section className={closed ? 'panel impact closed' : 'panel impact'} ref={impactPanel} aria-labelledby="impact-title">
          <div className="impact-heading"><div className="impact-icon">{closed ? <Sunset size={44} strokeWidth={1.5} aria-hidden="true" />
            : last && stage !== 'lapsed' ? <Illustration kind={last.type} van={'vanId' in last ? Number(last.vanId.slice(4)) : undefined} />
            : stage === 'returned' ? <FileX2 size={44} strokeWidth={1.5} aria-hidden="true" /> : <Clock3 size={44} strokeWidth={1.5} aria-hidden="true" />}</div>
            <h2 id="impact-title">{closed ? t(`Day ${n(world.day)} is over`, `第 ${n(world.day)} 天結束`)
              : stage === 'lapsed' || (stage === 'approved' && held.length) ? t('The rest of the day needs a new plan', '其餘站點要重新規劃')
              : last ? disruptionName(last, w, world.sites)
              : t('No plan to approve', '沒有可核准的方案')}</h2></div>
          {closed && plan ? <>
            <WaitBars w={w} rows={[{ label: t('Got a meal', '拿到餐'), count: plan.metrics.onTime, tone: 'done' },
              { label: t('Went without', '沒拿到餐'), count: currentWaiting, tone: 'worst' }]} />
            {wasted(plan) > 0 && <p className="impact-waste"><Trash2 size={18} aria-hidden="true" />{t(`${n(wasted(plan))} meals thrown away`, `丟掉 ${n(wasted(plan))} 份餐`)}</p>}
            <button type="button" className="primary" disabled={busy} onClick={onNext}>{t('Start the next day', '開始下一天')} <ArrowRight size={18} /></button>
            <p className="impact-note">{t('Only drops that drivers confirmed count. Open requests carry over to tomorrow.', '只計入司機登記的送達。沒拿到餐的需求會延續到明天。')}</p>
          </> : <>
            {last && stage !== 'lapsed' && <WaitBars w={w} rows={[
              ...(before && unchanged ? [{ label: t('Before', '出狀況前'), count: plannedWait(before) },
                { label: t('Plan unchanged', '照原方案'), count: plannedWait(unchanged), tone: 'worst' }] : []),
              ...(replanned && current ? [{ label: stage === 'approved' ? t('Approved plan', '核准方案') : t('Replanned', '重排後'), count: currentWaiting, tone: 'now' }] : []),
            ]} />}
            {lostMeals > 0 && <p className="impact-waste"><Trash2 size={18} aria-hidden="true" />{t(`${n(lostMeals)} more meals thrown away`, `多丟掉 ${n(lostMeals)} 份餐`)}</p>}
            {stage === 'returned' ? <>
              <div className="no-plan" role="status">{last && <p><strong>{t('No plan to approve', '沒有可核准的方案')}</strong></p>}<p>{noPlanReason(blocked, state.options, w)}</p></div>
              {blocked === 'limit' ? <button type="button" ref={nextStep} className="primary" onClick={onReview}>{t('Change the limit', '調整支出上限')} <ArrowRight size={18} /></button> : <>
                <button type="button" ref={nextStep} className="primary" disabled={busy} onClick={onClose}><Sunset size={18} />{t('Close the day', '結束今天的送餐')}</button>
                {!disruptions && blocked === 'vans' && <button type="button" className="subtle" onClick={() => setDisruptions(true)}>{t('Report a repair time', '回報修車時間')}</button>}
              </>}
            </> : !replanned ? <>
              {stage === 'lapsed' && <p className="no-plan">{t('A drop was confirmed late, so the approved times no longer hold.', '有一站晚登記送達，核准的時間已經不準。')}</p>}
              <button type="button" className="primary" disabled={busy || !canDisrupt} onClick={() => void replan()}>
                {busy ? t('Replanning…', '正在重排…') : t('Replan delivery', '重新規劃送餐')} <ArrowRight size={18} /></button>
              {last && unchanged && <p className="impact-note">{unchangedNote(last, w)}</p>}
            </> : held.length ? <>
              <p className="no-plan">{heldNote(held, w)}</p>
              <button type="button" className="primary" disabled={busy} onClick={onReplanRest}>{t('Plan the rest again', '重新規劃其餘站點')} <ArrowRight size={18} /></button>
            </> : <>
              {saved !== undefined && <div className="recovery" role="status"><p>{saved === 0 ? t('The same number of people wait', '等餐人數不變') : saved > 0
                ? t(`${n(saved)} fewer people waiting`, `少了 ${n(saved)} 人等餐`)
                : t(`${n(-saved)} more people waiting`, `多了 ${n(-saved)} 人等餐`)}</p>
                {!!spared && <p className="impact-waste"><Trash2 size={18} aria-hidden="true" />{spared > 0
                  ? t(`${n(spared)} fewer meals thrown away`, `少丟 ${n(spared)} 份餐`) : t(`${n(-spared)} more meals thrown away`, `多丟掉 ${n(-spared)} 份餐`)}</p>}
              </div>}
              <button type="button" ref={nextStep} className="primary" onClick={onCompare}>{t('Compare the rules', '比較分配規則')} <ArrowRight size={18} /></button>
              <button type="button" className="subtle" onClick={onReview}><ClipboardCheck size={18} />{stage === 'approved' ? t('Open the review', '查看審查') : t('Review this plan', '審查這份方案')}</button>
            </>}
            {last && (own || stage !== 'estimate') && blocked !== 'vans' && !disruptions && <button type="button" className="text-button" onClick={() => setDisruptions(true)}>{t('Report another change', '回報其他狀況')}</button>}
          </>}
        </section>}
        <section className="panel sites-panel" style={desktopFit && !allSites ? { minHeight: desktopFit } : undefined} ref={drawer} aria-labelledby="sites-title">
          <div className="sheet-grip" aria-hidden="true" onPointerDown={event => {
            pointerStart.current = event.clientY
            event.currentTarget.setPointerCapture(event.pointerId)
          }} onPointerUp={event => {
            if (pointerStart.current !== null && Math.abs(pointerStart.current - event.clientY) > 20) {
              setAllSites(event.clientY < pointerStart.current)
            }
            pointerStart.current = null
          }}><i /></div>
          <header className="section-top"><h2 id="sites-title"><List size={20} />{!earlier || !(gains + losses) ? t('People waiting by site', '各站點等餐人數')
            : replanned ? t('What replanning changed', '重排改變了哪些站點') : t('Most affected sites', '影響最大的站點')}</h2></header>
          {replanned && gains + losses > 0 && <p className="change-tally"><span><ChangeMark better />{t(`${n(gains)} sites gain`, `${n(gains)} 站改善`)}</span>
            <span><ChangeMark better={false} />{t(`${n(losses)} lose`, `${n(losses)} 站變差`)}</span></p>}
          <SiteList items={shortList} plates={plates} start={start} plan={plan} clock={clock} selected={selected} closed={closed} pick={pick} w={w} />
          {sorted.length > rows && <button type="button" className="subtle site-toggle" aria-expanded={allSites} onClick={() => setAllSites(value => !value)}>
            {allSites ? t('Show fewer sites', '收起站點清單') : t(`All ${n(world.sites.length)} sites`, `全部 ${n(world.sites.length)} 個站點`)} <ArrowDown size={16} />
          </button>}
        </section>
      </div>
    </div>
    <section className="panel lower-panel" aria-labelledby="fleet-title">
      <div className="section-top"><h2 id="fleet-title"><Truck size={21} />{t('Delivery vans', '送餐車隊')}</h2>
        {canDisrupt && !(stage === 'returned' && blocked !== 'limit') && <button type="button" className="subtle" disabled={busy} onClick={onClose}><Sunset size={18} />{t('Close the day', '結束今天的送餐')}</button>}</div>
      <div className="fleet">{world.vans.map((van, index) => {
        const stops: { portions: { meals: number }[] }[] = closed ? receipts.filter(receipt => receipt.vanId === van.id)
          : plan?.trips.filter(trip => trip.vanId === van.id).flatMap(trip => trip.stops) ?? []
        const meals = sum(stops.flatMap(stop => stop.portions).map(portion => portion.meals))
        const count = (total: number, noun: string) => `${n(total)} ${noun}${total === 1 ? '' : 's'}`
        return <button type="button" key={van.id} className="subtle" onClick={() => onDrive(van.id)}>
          <svg width="48" height="30" viewBox="-18 -12 36 24" aria-hidden="true"><VanFace color={vanColors[index]} number={index + 1} broken={broken.includes(van.id)} /></svg>
          <span><strong>{w.van(van.id)}</strong><small>{closed ? t(`${count(stops.length, 'drop')} · ${n(meals)} meals`, `已送 ${n(stops.length)} 站 · ${n(meals)} 份`)
            : broken.includes(van.id) ? t('Out of service', '暫停服務')
            : stage === 'approved' ? t(`${count(stops.length, 'stop')} to go · ${n(meals)} meals`, `還有 ${n(stops.length)} 站 · ${n(meals)} 份`)
            : t(`${count(stops.length, 'stop')} · ${n(meals)} meals`, `${n(stops.length)} 站 · ${n(meals)} 份`)}</small></span>
        </button>
      })}</div>
      {!closed && <p className="fleet-note">{t('The map is a forecast. Drivers confirm each drop on the Drive screen.', '地圖是預估結果，實際進度由司機在送餐頁確認。')}</p>}
    </section>
  </>
}
