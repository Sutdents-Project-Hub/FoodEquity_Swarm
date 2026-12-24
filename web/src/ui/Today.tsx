import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowRight, CloudLightning, Clock3, Layers, List, MapPin, Pause, Play, Truck } from 'lucide-react'
import type { DayState, Disruption } from '../engine'
import type { Forecast } from '../engine/worker'
import { disruptionName, explanation, plannedWait, siteName } from './format'
import type { Words } from './format'
import { Illustration, People, Plate, VanFace, vanColors } from './Illustrations'
import { dayEnd, plateData } from './plans'
import type { PlateData } from './Map'

const Map = lazy(() => import('./Map'))
const Intake = lazy(() => import('./Intake'))
const quick = [
  { type: 'breakdown', vanId: 'van-2' },
  { type: 'delay', vanId: 'van-3', minutes: 90 },
  { type: 'surge', siteId: 'site-3', added: 65 },
  { type: 'closure', siteId: 'site-16', minutes: 180 },
  { type: 'donation', meals: 150, readyIn: 50, usableFor: 170 },
] as const satisfies readonly Disruption[]

function SiteRow({ item, w, select, expanded }: { item: PlateData; w: Words; select: () => void; expanded: boolean }) {
  const { t, n } = w
  return <button type="button" className="site-row" onClick={select} aria-expanded={expanded}>
    <Plate fill={item.requested ? 1 - item.waiting / item.requested : 1} />
    <span><strong>{siteName(item.site)}</strong><small>{t(`${n(item.waiting)} waiting · ${n(item.requested)} requests`,
      `${n(item.waiting)} 人等餐 · 需求 ${n(item.requested)} 份`)}</small></span>
    {item.change && item.change > 0 ? <span className="loss">+{n(item.change)}</span> : <ArrowRight size={16} />}
  </button>
}

function SiteDetail({ item, w, reason }: { item: PlateData; w: Words; reason?: string }) {
  const { t, n, time } = w
  const fill = item.requested ? 1 - item.waiting / item.requested : 1
  return <div className="site-detail">
    <People fill={fill} />
    <p>{t(`${n(item.requested - item.waiting)} of ${n(item.requested)} covered`, `${n(item.requested)} 人中有 ${n(item.requested - item.waiting)} 人已分配到餐點`)}</p>
    <p><Clock3 size={16} /> {time(item.site.open[0])}–{time(item.site.open[1])}</p>
    {item.lowWaiting !== undefined && <p>{t(`${n(item.lowWaiting)} low-income requests still open`, `還有 ${n(item.lowWaiting)} 位低收入家庭成員等餐`)}</p>}
    {!!(item.site.carriedOver.lowIncome + item.site.carriedOver.other) && <p>{t(
      `${n(item.site.carriedOver.lowIncome + item.site.carriedOver.other)} carried over from yesterday`,
      `有 ${n(item.site.carriedOver.lowIncome + item.site.carriedOver.other)} 份需求從昨天延續到今天`)}</p>}
    {reason && <p>{reason}</p>}
  </div>
}

export default function Today({ state, forecast, w, busy, reduced, onDisrupt, onDrive, onCompare, onClose, onNext }: {
  state: DayState; forecast: Forecast; w: Words; busy: boolean; reduced: boolean;
  onDisrupt: (change: Disruption) => Promise<boolean>; onDrive: (id: string) => void;
  onCompare: () => void; onClose: () => void; onNext: () => void;
}) {
  const { t, n, time, waiting } = w
  const world = state.snapshot.world
  const effects = state.snapshot.effects
  const last = effects.at(-1)?.change
  const effectKey = `${world.day}/${effects.length}`
  const [replanned, setReplanned] = useState(() => {
    try { return sessionStorage.getItem('foodequity-replanned') }
    catch { return null }
  })
  const phase = replanned === effectKey ? 'replan' : 'original'
  const [disruptions, setDisruptions] = useState(false)
  const [playing, setPlaying] = useState(!reduced)
  const [speed, setSpeed] = useState(1)
  const [income, setIncome] = useState(false)
  const [allSites, setAllSites] = useState(false)
  const [selected, setSelected] = useState<string>()
  const picker = useRef<HTMLHeadingElement>(null)
  const mapPanel = useRef<HTMLElement>(null)
  const impactPanel = useRef<HTMLElement>(null)
  const [desktopFit, setDesktopFit] = useState(0)
  const drawer = useRef<HTMLElement>(null)
  const pointerStart = useRef<number | null>(null)
  const plan = last && phase === 'original' && !state.approved ? forecast.original : forecast.current
  const old = last && phase === 'replan' ? forecast.original : undefined
  const broken = effects.flatMap(({ change, at }) => change.type === 'breakdown' &&
    (change.minutes === undefined || world.now < at + change.minutes) ? [change.vanId] : [])
  const baseline = forecast.before && plateData(state, forecast.before)
  const plates = plateData(state, plan).map(item => ({
    ...item, change: baseline ? item.waiting - (baseline.find(before => before.site.id === item.site.id)?.waiting ?? 0) : undefined,
  }))
  const currentWaiting = plates.reduce((sum, item) => sum + item.waiting, 0)
  const sorted = [...plates].sort((a, b) => (b.change ?? 0) - (a.change ?? 0) || b.waiting - a.waiting)
  const hardestHit = sorted.find(item => (item.change ?? 0) > 0)
  const picked = plates.find(item => item.site.id === selected)
  const visibleSites = allSites ? sorted : sorted.slice(0, Math.max(3, Math.floor((desktopFit - 92) / 60)))
  const shortList = picked && !visibleSites.includes(picked) ? [picked, ...visibleSites] : visibleSites
  const saved = forecast.original && forecast.current ? plannedWait(forecast.original) - plannedWait(forecast.current) : undefined
  const earlier = forecast.before ? plannedWait(forecast.before) : undefined
  const canDisrupt = world.now < dayEnd

  useEffect(() => {
    if (disruptions) picker.current?.focus()
  }, [disruptions])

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
  }, [last])

  function pick(id: string, fromMap = false) {
    setSelected(current => current === id ? undefined : id)
    if (fromMap) drawer.current?.scrollIntoView({ block: 'nearest', behavior: reduced ? 'instant' : 'smooth' })
  }

  async function disrupt(change: Disruption) {
    if (await onDisrupt(change)) {
      setDisruptions(false)
      requestAnimationFrame(() => document.querySelector<HTMLElement>('#page-title')?.focus())
    }
  }

  return <>
    <header className="page-heading today-heading">
      <div className="heading-copy"><h1 id="page-title" tabIndex={-1}>{t('Food rescue in Toronto', '多倫多餐食救援')}</h1>
        <p>{t('Follow the vans and see who waits when delivery goes wrong.', '追蹤送餐車隊，看看出狀況時誰還在等餐。')}</p>
      </div>
      {!disruptions && canDisrupt && !last && <button className="primary" type="button" onClick={() => setDisruptions(true)}><CloudLightning size={19} />{t('Simulate a setback', '模擬突發狀況')}</button>}
    </header>
    {disruptions && <section className="panel disruption-panel" aria-labelledby="disruption-title">
      <div className="section-top"><h2 id="disruption-title" ref={picker} tabIndex={-1}>{t('What happened?', '發生什麼事？')}</h2>
        <button type="button" className="subtle" onClick={() => {
          setDisruptions(false)
          requestAnimationFrame(() => document.querySelector<HTMLElement>('#page-title')?.focus())
        }}>{t('Cancel', '取消')}</button>
      </div>
      <div className="disruption-grid">{quick.map(change => <button type="button" key={change.type} disabled={busy}
        onClick={() => void disrupt(change)}><Illustration kind={change.type} /><span>{disruptionName(change, w, world.sites)}</span></button>)}</div>
      <details className="intake-details"><summary>{t('Describe a different change', '描述其他狀況')}</summary>
        <Suspense fallback={<p role="status">{t('Opening message form…', '正在開啟訊息表單…')}</p>}>
          <Intake w={w} world={world} busy={busy} apply={change => void disrupt(change)} />
        </Suspense>
      </details>
    </section>}
    <div className="today-grid">
      <section className="panel map-panel" ref={mapPanel} aria-labelledby="map-title">
        <div className="map-heading">
          <div><span className="map-kicker"><MapPin size={16} />{t('Delivery map', '送餐地圖')} <span aria-hidden="true">·</span> {t(`Day ${n(world.day)}`, `第 ${n(world.day)} 天`)}</span>
            <h2 id="map-title" aria-live="polite">{plan ? waiting(currentWaiting) : t('No reviewed route available', '目前沒有通過審查的路線')}</h2>
          </div>
          <button type="button" className="icon-button layer-button" aria-pressed={income} title={t('Low-income layer', '低收入比例圖層')}
            aria-label={t('Low-income layer', '低收入比例圖層')} onClick={() => setIncome(value => !value)}><Layers size={19} /></button>
        </div>
        <Suspense fallback={<p className="map-loading" role="status">{t('Loading Toronto map…', '正在載入多倫多地圖…')}</p>}>
          <Map plates={plates} world={world} plan={plan} old={old} selected={selected} broken={broken} onSite={id => pick(id, true)}
            onVan={onDrive} startingPlates={!reduced && plan ? plateData(state) : undefined} income={income} play={playing && !reduced} speed={speed} w={w} />
        </Suspense>
        {income && <div className="income-key">
          <span>{t('Low-income share by neighbourhood', '各社區低收入人口比例')}</span>
          <span><i />{t('Under', '低於')} {w.pct(.13)}</span><span><i />{w.pct(.13)}–{w.pct(.22)}</span><span><i />{w.pct(.22)}+</span>
        </div>}
        <div className="map-footer"><div className="map-key"><span><i />{t('Meal planned', '已分配餐點')}</span><span><i />{t('Still waiting', '尚在等餐')}</span>
          {old && <span><i />{t('Old route', '原路線')}</span>}</div>
          <div className="controls">
            {!reduced && <><button className="icon-button" type="button" title={playing ? t('Pause vans', '暫停車輛') : t('Play vans', '播放車輛動態')}
              aria-label={playing ? t('Pause vans', '暫停車輛') : t('Play vans', '播放車輛動態')} onClick={() => setPlaying(value => !value)}>
              {playing ? <Pause size={18} /> : <Play size={18} />}
            </button><label className="visually-hidden" htmlFor="map-speed">{t('Van playback speed', '車輛播放速度')}</label><select id="map-speed"
              value={speed} onChange={event => setSpeed(Number(event.currentTarget.value))}><option value={1}>1×</option><option value={2}>2×</option><option value={4}>4×</option></select></>}
            <span className="map-clock"><Clock3 size={16} />{time(world.now)}</span>
          </div>
        </div>
      </section>
      <div className="today-aside">
        {last && <section className="panel impact" ref={impactPanel} aria-labelledby="impact-title">
          <div className="impact-heading"><div className="impact-icon"><Illustration kind={last.type} /></div>
            <h2 id="impact-title">{disruptionName(last, w, world.sites)}</h2></div>
          <dl className="impact-totals">
            {earlier !== undefined && <div><dt>{t('Before', '原先等餐')}</dt><dd>{n(earlier)}</dd></div>}
            {forecast.original && <div><dt>{t('Unchanged', '沿用舊路線')}</dt><dd className="loss">{n(plannedWait(forecast.original))}</dd></div>}
            {(phase === 'replan' || state.approved) && forecast.current && <div><dt>{t('Replanned', '重新規劃後')}</dt><dd>{n(currentWaiting)}</dd></div>}
          </dl>
          {phase === 'original' && hardestHit && <p className="impact-site">{t(
            `${n(hardestHit.change ?? 0)} more waiting at ${siteName(hardestHit.site)}`,
            `${siteName(hardestHit.site)} 多了 ${n(hardestHit.change ?? 0)} 人等餐`)}</p>}
          {phase === 'original' && !state.approved && <button type="button" className="primary" onClick={() => {
            setReplanned(effectKey)
            try { sessionStorage.setItem('foodequity-replanned', effectKey) } catch { /* Keep the map usable. */ }
          }}>
            {t('Replan delivery', '重新規劃送餐')} <ArrowRight size={18} />
          </button>}
          {(phase === 'replan' || state.approved) && <>
            {saved !== undefined && <p className="recovery" role="status">{saved >= 0
              ? t(`${n(saved)} fewer people waiting`, `少了 ${n(saved)} 人等餐`)
              : t(`${n(-saved)} more people waiting`, `多了 ${n(-saved)} 人等餐`)}</p>}
            <button type="button" className="primary" onClick={onCompare}>{t('Compare the rules', '比較分配規則')} <ArrowRight size={18} /></button>
          </>}
          {!disruptions && canDisrupt && <button type="button" className="text-button" onClick={() => setDisruptions(true)}>{t('Report another change', '回報其他狀況')}</button>}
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
          <header className="section-top"><h2 id="sites-title"><List size={20} />{last && phase === 'original' ? t('Most affected sites', '影響最大的站點') : t('People waiting by site', '各站點等餐人數')}</h2></header>
          <ul className="site-list">{shortList.map(item => <li key={item.site.id}>
            <SiteRow item={item} w={w} select={() => pick(item.site.id)} expanded={selected === item.site.id} />
            {selected === item.site.id && <SiteDetail item={item} w={w} reason={(() => {
              const need = plan?.unmet.find(entry => entry.siteId === item.site.id)
              return need && explanation(need.code, w)
            })()} />}
          </li>)}</ul>
          <button type="button" className="subtle site-toggle" aria-expanded={allSites} onClick={() => setAllSites(value => !value)}>
            {allSites ? t('Show fewer sites', '收起站點清單') : t(`All ${n(world.sites.length)} sites`, `全部 ${n(world.sites.length)} 個站點`)} <ArrowDown size={16} />
          </button>
        </section>
      </div>
    </div>
    <section className="panel lower-panel" aria-labelledby="fleet-title">
      <h2 id="fleet-title"><Truck size={21} />{t('Delivery vans', '送餐車隊')}</h2>
      <div className="fleet">{world.vans.map((van, index) => <button type="button" key={van.id} className="subtle" onClick={() => onDrive(van.id)}>
        <svg width="36" height="22" viewBox="-18 -12 36 24" aria-hidden="true"><VanFace color={vanColors[index]} number={index + 1} broken={broken.includes(van.id)} /></svg>
        {w.van(van.id)}{broken.includes(van.id) && <small>{t('Out of service', '暫停服務')}</small>}
      </button>)}</div>
      <details><summary>{t('About this day', '關於今天的送餐')}</summary>
        <p>{t('Plates show projected coverage. Drivers confirm real progress within this simulation on the Drive screen.',
          '地圖餐盤顯示預計分配結果。模擬中的實際送餐進度由司機在送餐頁確認。')}</p>
        <button type="button" className="subtle" disabled={busy} onClick={canDisrupt ? onClose : onNext}>
          {canDisrupt ? t('Close the day', '結束今天的送餐') : t('Start the next day', '開始下一天')}
        </button>
      </details>
    </section>
  </>
}
