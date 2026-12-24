import { useEffect, useRef, useState } from 'react'
import { ArrowRight, CalendarDays, Check, CircleDashed, Download, FileSpreadsheet, MapPin, Package, Plus, RotateCcw, Search, TriangleAlert, Truck, Undo2, Users, Warehouse } from 'lucide-react'
import { total, worldSchema } from '../engine/model'
import type { Demand, Point, World } from '../engine/model'
import { closestAreas, findArea, writeSites } from '../engine/own-csv'
import { area, findStops, findWarnings, limits, newPlace, newSetup, ownWorld, setupSchema, totals } from '../engine/own-day'
import type { Part, Setup, Stop, Warning } from '../engine/own-day'
import { parameters as p } from '../engine/parameters'
import { NumberField } from './Fields'
import type { Words } from './format'
import { Plate } from './Illustrations'
import ImportSites, { FileButton, save } from './ImportSites'
import { readStored, sessionKeys, setupKey, store } from './own'
import type { Source } from './own'
import { areaList, fieldId, FoodForms, relocate, SiteForms, VanForms } from './SetupForms'
import { DepotIcon } from './Map'
import SetupMap from './SetupMap'

function parseStored(key: string): unknown {
  try { return JSON.parse(readStored(key) ?? 'null') } catch { return undefined }
}
const readSetup = () => setupSchema.safeParse(parseStored(setupKey)).data ?? newSetup()

/** The own day saved in this browser: the form it was started from, and how far it has come. */
function readDay(): { world: World; started: boolean } | undefined {
  const saved = parseStored(sessionKeys.own) as { world?: unknown; commands?: unknown[] } | undefined
  const world = worldSchema.safeParse(saved?.world).data
  return world?.own ? { world, started: !!saved?.commands?.length } : undefined
}
const carriedIn = (world?: World): Record<string, Demand> => Object.fromEntries(world?.sites.map(site => [site.id, site.carriedOver]) ?? [])
const people = (world?: World) => world?.sites.reduce((sum, { carriedOver }) => sum + total(carriedOver), 0) ?? 0

function stopText({ code, part }: Stop, count: number, { t, n }: Words) {
  if (code === 'no-sites') return t('Add your first site', '先加入一個站點')
  if (code === 'no-need') return t('At least one site needs meals', '至少要有一站需要餐點')
  if (code === 'no-food') return t('Add today’s food', '加入今天的食物')
  const what = { sites: t('Sites', '站點'), vans: t('Vans', '車輛'), food: t('Food', '食物') }[part]
  return t(`${what}: ${n(count)} to fill in or fix`, `${what}：還有 ${n(count)} 格要填或修正`)
}

function warningText(warning: Warning, setup: Setup, w: Words) {
  const { t, n, pct } = w
  const names = 'sites' in warning ? warning.sites.slice(0, 3).map(site => site.name).join(t(', ', '、')) +
    (warning.sites.length > 3 ? t(` and ${n(warning.sites.length - 3)} more`, ` 等 ${n(warning.sites.length)} 站`) : '') : ''
  const { need, food } = totals(setup)
  switch (warning.code) {
    case 'closed': return t(`No van can get there while it is open and be back in time: ${names}`, `沒有車能在開放時段內送到並準時回來：${names}`)
    case 'expired': return t(`No food would still be good on arrival: ${names}`, `食物送到時都過期了：${names}`)
    case 'loads': return t(`Needs more than the vans can bring in two loads each, so some will wait: ${names}`, `每台車跑兩趟也載不完，會有人等不到：${names}`)
    case 'unused': return t(`${w.batch(`batch-${warning.at + 1}`)} is ready too late, or must be eaten too early, to reach any site.`, `${w.batch(`batch-${warning.at + 1}`)}太晚備好或太早到期，送不到任何一站。`)
    case 'food': return t(`There is food for ${pct(food / need)} of people. The sharing rule decides who waits.`, `食物只夠 ${pct(food / need)} 的人。誰要等，由分配規則決定。`)
    case 'vans': return t(`Even with two loads each, the vans carry at most ${n(warning.most)} meals.`, `每台車跑兩趟，最多也只能載 ${n(warning.most)} 份。`)
  }
}

export default function SetupPage({ w, source, openDay }: { w: Words; source: Source; openDay: (next: Source) => boolean }) {
  const { t, n, time, pct } = w
  const [setup, setSetup] = useState(readSetup)
  const [undo, setUndo] = useState<{ before: Setup; label: string; added?: string }>()
  const [day, setDay] = useState(readDay)
  const [part, setPart] = useState<Part>('sites')
  const [selected, setSelected] = useState<string>()
  const [moving, setMoving] = useState<string>()
  const [importing, setImporting] = useState(false)
  const [allSites, setAllSites] = useState(false)
  const [tried, setTried] = useState(false)
  const [target, setTarget] = useState<string>()
  /** Leaves the running day behind and starts again from day 1. */
  const [fresh, setFresh] = useState(false)
  const [ask, setAsk] = useState<'restart' | 'leave'>()
  const [alert, setAlert] = useState<'save' | 'start' | 'file'>()
  const [query, setQuery] = useState('')
  const [near, setNear] = useState<number[]>()
  const [missed, setMissed] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const undoButton = useRef<HTMLButtonElement>(null)
  const asking = useRef<HTMLHeadingElement>(null)

  const stops = findStops(setup)
  const warnings = stops.length ? [] : findWarnings(setup)
  const number = fresh ? 1 : day?.world.day ?? 1
  const carried = fresh ? 0 : people(day?.world)
  const next = stops.length ? undefined : ownWorld(setup, number, fresh ? {} : carriedIn(day?.world), day?.world.own?.rule)
  const changed = !next || JSON.stringify(next) !== JSON.stringify(day?.world)
  const started = !!day?.started
  const { need, food, load } = totals(setup)
  const most = Math.max(1, need, food, load)
  const times = [...setup.sites.flatMap(site => [site.opens, site.closes]), ...setup.vans.flatMap(van => [van.out, van.back]), ...setup.food.flatMap(item => [item.readyAt, item.useBy])]
    .filter(value => value !== null)
  const span: [number, number] = [Math.min(...times, 480), Math.max(...times, 840)]
  const trouble = new Set([...stops.filter(stop => stop.part === 'sites' && stop.at !== undefined && (stop.code !== 'blank' || tried)).map(stop => setup.sites[stop.at!].id),
    ...warnings.flatMap(warning => 'sites' in warning ? warning.sites.map(site => site.id) : [])])
  const added = undo?.added === undefined ? -1 : setup.sites.findIndex(site => site.id === undo.added)

  useEffect(() => {
    const changedElsewhere = (event: StorageEvent) => {
      if (event.key === setupKey) { setSetup(readSetup()); setUndo(undefined) }
      if (event.key === sessionKeys.own) { setDay(readDay()); setFresh(false) }
    }
    window.addEventListener('storage', changedElsewhere)
    return () => window.removeEventListener('storage', changedElsewhere)
  }, [])

  // A removed row takes the focus with it, so hand it to the way back.
  useEffect(() => { if (undo && document.activeElement === document.body) undoButton.current?.focus({ preventScroll: true }) }, [undo])
  useEffect(() => { if (ask) asking.current?.focus() }, [ask])
  useEffect(() => {
    if (!target) return
    const field = document.getElementById(target)
    field?.focus()
    setTarget(undefined)
  }, [target, part, selected])
  useEffect(() => {
    if (!moving) return
    const cancel = (event: KeyboardEvent) => { if (event.key === 'Escape') setMoving(undefined) }
    window.addEventListener('keydown', cancel)
    return () => window.removeEventListener('keydown', cancel)
  }, [moving])

  function keep(value: Setup) {
    setSetup(value)
    setAsk(undefined)
    setAlert(store(setupKey, JSON.stringify(value)) ? undefined : 'save')
  }

  /** Only the last step can be undone, so typing afterwards is never lost with it. */
  function edit(value: Setup, label?: string, added?: string) {
    setUndo(label ? { before: setup, label, added } : undefined)
    keep(value)
  }

  function goBack() {
    edit(undo!.before)
    setSelected(undefined)
  }

  function choose(point: Point, neighbourhoodId: number) {
    setMissed(false)
    setNear(undefined)
    if (moving === 'depot') edit({ ...setup, depot: point }, t('Moved the depot', '已移動出發地'))
    else if (moving) {
      edit({ ...setup, sites: setup.sites.map(site => site.id === moving ? { ...site, ...relocate(site, neighbourhoodId, point) } : site) }, t('Moved the site', '已移動站點'))
    } else if (setup.sites.length < limits.sites) {
      const place = newPlace(setup, neighbourhoodId, point)
      edit({ ...setup, sites: [...setup.sites, place] }, t(`Added ${place.name}`, `已加入 ${place.name}`), place.id)
      setPart('sites')
      setSelected(undefined)
      setTarget('quick-meals')
    }
    setMoving(undefined)
    setQuery('')
  }

  function find() {
    const match = findArea(query)
    if (match) choose(match.point, match.id)
    else if (query.trim()) setNear(closestAreas(query))
  }

  function show(stop: Stop) {
    setTried(true)
    setPart(stop.part)
    if (stop.code === 'no-sites') { search.current?.focus(); return }
    if (stop.part === 'sites') setAllSites(true)
    if (stop.part === 'sites' && stop.at !== undefined && stop.field !== 'meals') setSelected(setup.sites[stop.at].id)
    setTarget(stop.at === undefined && !stop.field ? stop.code === 'no-need' ? 'sites-0-meals' : 'part-food' : fieldId(stop))
  }

  function start(sure = false) {
    if (!next) { show(stops[0]); return }
    if (changed && started && !sure) { setAsk('restart'); return }
    if (changed && !store(sessionKeys.own, JSON.stringify({ format: 1, world: next, commands: [] }))) { setAlert('start'); return }
    if (!openDay('own')) setAlert('start')
  }

  function leave(sure = false) {
    if (changed && !sure) setAsk('leave')
    else openDay('demo')
  }

  function openFile(text: string) {
    let file: unknown
    try { file = JSON.parse(text.replace(/^\ufeff/u, '')) } catch { /* Not a setup file. */ }
    const read = setupSchema.safeParse(file)
    if (!read.success) { setAlert('file'); return }
    edit(read.data, t('Opened the file', '已開啟檔案'))
    setSelected(undefined)
  }

  const groups = (['sites', 'vans', 'food'] as const).flatMap(name => {
    const list = stops.filter(stop => stop.part === name)
    return list.length ? [{ stop: list[0], count: list.length }] : []
  })
  const form = { setup, stops, day: span, w, edit: (value: Setup, label?: string) => edit(value, label), tried }
  const parts = [{ name: 'sites' as const, label: t('Sites', '站點'), count: setup.sites.length, icon: <Plate fill={0} size={26} /> },
    { name: 'vans' as const, label: t('Vans', '車輛'), count: setup.vans.length, icon: <Truck size={22} aria-hidden="true" /> },
    { name: 'food' as const, label: t('Food', '食物'), count: setup.food.length, icon: <Package size={22} aria-hidden="true" /> }]
  const movedSite = setup.sites.find(site => site.id === moving)
  const instruction = moving === 'depot' ? t('Tap where your vans load', '點選車輛裝貨的地方')
    : movedSite ? t(`Tap the new place for ${movedSite.name}`, `點選 ${movedSite.name} 的新位置`)
    : setup.sites.length >= limits.sites ? t(`All ${n(limits.sites)} sites are placed`, `${n(limits.sites)} 站已滿`)
    : t('Tap the map to add a site', '點一下地圖就能新增站點')

  return <>
    <header className="page-heading"><div><h1 id="page-title" tabIndex={-1}>{t('Your day', '你的一天')}</h1>
      <p>{t('Add your sites, vans and food, then plan. It all stays in this browser.', '放進站點、車輛和食物，就能開始規劃。資料只留在這個瀏覽器。')}</p></div>
      {source === 'own' && <button type="button" className="subtle" onClick={() => leave()}><RotateCcw size={18} />{t('Back to the demo day', '回到示範日')}</button>}
    </header>
    {alert && <p className="notice" role="alert">{{
      save: t('This browser could not save your changes. Export a file to keep them.', '瀏覽器無法儲存變更，請匯出檔案保留。'),
      start: t('This browser does not let the app save, so your day cannot start here. Allow site data and try again.', '瀏覽器不允許儲存資料，無法開始。請允許網站資料後重試。'),
      file: t('That file is not a day saved from this app. For a spreadsheet, use “Import a list” under Sites.', '這不是從本程式匯出的檔案。如果是試算表，請用「站點」裡的「匯入清單」。'),
    }[alert]}</p>}
    {ask === 'leave' && <section className="panel ask" aria-labelledby="ask-title"><h2 id="ask-title" ref={asking} tabIndex={-1}>{t('Your latest changes are not in use yet', '最新的變更還沒有套用')}</h2>
      <p>{t('They stay saved on this page while you look at the demo.', '看示範時，變更會留在這一頁。')}</p>
      <div className="button-row">{next && !started && <button type="button" className="primary" onClick={() => start()}>{t('Use them now', '現在套用')}</button>}
        <button type="button" className={next && !started ? 'subtle' : 'primary'} onClick={() => leave(true)}>{t('Go to the demo', '前往示範日')}</button>
        <button type="button" className="subtle" onClick={() => setAsk(undefined)}>{t('Keep editing', '繼續編輯')}</button></div></section>}
    <div className="setup-grid">
      <section className="panel map-panel" aria-labelledby="map-title">
        <div className="map-heading"><h2 id="map-title"><MapPin size={20} aria-hidden="true" />{instruction}</h2>
          {moving ? <button type="button" className="subtle" onClick={() => setMoving(undefined)}>{t('Cancel', '取消')}</button>
            : <button type="button" className="subtle" onClick={() => setMoving('depot')}><Warehouse size={18} />{t('Set the depot', '設定出發地')}</button>}</div>
        <form className="area-search" role="search" onSubmit={event => { event.preventDefault(); find() }}>
          <label htmlFor="area-search"><Search size={18} aria-hidden="true" /><span className="visually-hidden">{t('Find a neighbourhood', '搜尋社區')}</span></label>
          <input id="area-search" ref={search} list="areas" value={query} autoComplete="off" placeholder={t('Or search: Annex', '或搜尋：Annex')} onChange={event => { setQuery(event.currentTarget.value); setNear(undefined) }} />
          <datalist id="areas">{areaList.map(item => <option key={item.id} value={item.name} />)}</datalist>
          <button type="submit" className="primary" disabled={!moving && setup.sites.length >= limits.sites}>{moving ? t('Place here', '放在這裡') : <><Plus size={18} />{t('Add site', '新增')}</>}</button>
        </form>
        {near && <p className="near" role="status">{near.length ? <>{t('Did you mean', '是不是')} {near.map(id => <button type="button" className="subtle" key={id} onClick={() => choose(area(id)!.point, id)}>{area(id)!.name}</button>)}</>
          : t('No neighbourhood has that name. Try the map.', '找不到這個社區，可以直接點地圖。')}</p>}
        <SetupMap setup={setup} selected={selected} trouble={trouble} moving={moving} onPick={choose} onMiss={() => setMissed(true)} w={w} onSite={id => {
          setPart('sites')
          setSelected(id)
          requestAnimationFrame(() => document.querySelector('.setup-sites .open')?.scrollIntoView({ block: 'nearest' }))
        }} />
        <div className="setup-bar">
          <div role="status">{missed ? t('Pick a spot inside Toronto.', '請選多倫多市內的位置。') : undo && <span className="undo-label"><Check size={18} aria-hidden="true" />{undo.label}</span>}</div>
          {!undo && !missed && <div className="map-key"><span><Plate fill={0} size={22} />{t('Site', '站點')}</span>
            <span><svg width="20" height="20" viewBox="-11 -11 22 22" aria-hidden="true"><DepotIcon /></svg>{t('Depot, where vans load', '出發地，車輛裝貨處')}</span></div>}
          {added >= 0 && <NumberField key={undo!.added} id="quick-meals" label={t('Meals needed', '需要份數')} className="quick" value={setup.sites[added].meals} max={limits.siteMeals} unit={t('meals', '份')}
            range={t(`0 to ${n(limits.siteMeals)}`, `0 到 ${n(limits.siteMeals)}`)} onEnter={() => search.current?.focus()}
            onChange={meals => keep({ ...setup, sites: setup.sites.with(added, { ...setup.sites[added], meals }) })} />}
          {undo && <button type="button" ref={undoButton} className="subtle" onClick={goBack}><Undo2 size={17} />{t('Undo', '復原')}</button>}
        </div>
      </section>
      <div className="setup-aside">
        <section className="panel setup-side" aria-label={t('Details', '詳細設定')}>
          <div className="segmented setup-parts" role="group" aria-label={t('What to edit', '編輯項目')}>{parts.map(({ name, label, count, icon }) =>
            <button type="button" id={`part-${name}`} key={name} aria-pressed={part === name} onClick={() => setPart(name)}>{icon}<span>{label}</span><b>{n(count)}</b></button>)}</div>
          {part === 'sites' && <>
            <button type="button" className="subtle import-toggle" aria-expanded={importing} onClick={() => setImporting(value => !value)}><FileSpreadsheet size={18} />{t('Import a list', '匯入清單')}</button>
            {importing && <ImportSites setup={setup} w={w} apply={(value, label) => { edit(value, label); setSelected(undefined) }} />}
            {!setup.sites.length && !importing && <div className="setup-empty"><Plate fill={0} size={72} /><p>{t('Each plate is one site. Tap the map to put down the first.', '每個盤子是一站。點一下地圖，放下第一個。')}</p></div>}
            <SiteForms {...form} all={allSites} setAll={setAllSites} selected={selected} select={setSelected} move={id => {
              setMoving(id)
              document.querySelector('.setup-map')?.scrollIntoView({ block: 'nearest' })
            }} />
          </>}
          {part === 'vans' && <VanForms {...form} />}
          {part === 'food' && <FoodForms {...form} />}
        </section>
        <section className="panel ready-panel" aria-labelledby="ready-title">
          <h2 id="ready-title">{t('Is there enough?', '夠不夠？')}</h2>
          <dl className="enough">{[
            { icon: <Users size={20} />, label: t('People to feed', '需要'), count: need, tone: 'need', unit: t('', '份') },
            { icon: <Package size={20} />, label: t('Meals you have', '有'), count: food, tone: food < need ? 'short' : 'have', unit: t('', '份') },
            { icon: <Truck size={20} />, label: t('Vans hold at once', '車一次載得下'), count: load, tone: 'have', unit: t('', '份') },
          ].map(({ icon, label, count, tone, unit }) => <div key={label} className={tone}><dt>{icon}{label}</dt>
            <dd><span className="wait-bar" aria-hidden="true"><i style={{ width: `${count / most * 100}%` }} /></span><b>{n(count)}{unit && ` ${unit}`}</b></dd></div>)}</dl>
          {day && (day.world.day > 1 || carried > 0) && <p className="carried"><CalendarDays size={18} aria-hidden="true" /><span>{fresh ? t('Starts from day 1 with nothing carried over.', '從第 1 天開始，不帶延續的需求。')
            : t(`Day ${n(number)}${carried ? `, with ${n(carried)} requests carried over` : ''}.`, `第 ${n(number)} 天${carried ? `，另有延續下來的 ${n(carried)} 份需求` : ''}。`)}{' '}
            <button type="button" className="text-button" onClick={() => { setFresh(value => !value); setAsk(undefined) }}>{fresh ? t(`Keep day ${n(day.world.day)}`, `保留第 ${n(day.world.day)} 天`) : t('Start from day 1', '改從第 1 天開始')}</button></span></p>}
          {(groups.length > 0 || warnings.length > 0) && <ul className="ready-list">
            {groups.map(({ stop, count }) => <li key={stop.part}><CircleDashed size={18} aria-hidden="true" /><button type="button" className="text-button" onClick={() => show(stop)}>{stopText(stop, count, w)}</button></li>)}
            {warnings.map((warning, index) => <li key={index} className="warn"><TriangleAlert size={18} aria-hidden="true" /><span>{warningText(warning, setup, w)}</span></li>)}
          </ul>}
          {ask === 'restart' ? <div className="ask" role="group" aria-labelledby="ask-title"><h3 id="ask-title" ref={asking} tabIndex={-1}>{t(`Start day ${n(number)} again?`, `重新開始第 ${n(number)} 天？`)}</h3>
            <p>{t('Today’s reports, plan and confirmed drops will be cleared.', '今天的回報、方案和已登記的送達都會清除。')}</p>
            <div className="button-row"><button type="button" className="primary" onClick={() => start(true)}>{t('Start again', '重新開始')}</button>
              <button type="button" className="subtle" onClick={() => setAsk(undefined)}>{t('Keep today', '保留今天')}</button></div></div>
            : <button type="button" className="primary start-day" onClick={() => start()}>{!day || changed ? started ? t('Use these changes', '套用變更') : t('Plan this day', '開始規劃這一天') : t('Back to your day', '回到你的一天')} <ArrowRight size={18} /></button>}
          <small>{next && <>{t(`Your day runs ${time(next.own!.hours[0])} to ${time(next.own!.hours[1])}, from the first van out to the last one back.`,
            `一天從 ${time(next.own!.hours[0])} 到 ${time(next.own!.hours[1])}，也就是最早出車到最晚收車。`)}{t(' ', '')}</>}
            {setup.pace.speed !== null && setup.pace.stay !== null && t(`Drive times are estimates: straight-line distance plus ${pct(p.detour - 1)}, at ${n(setup.pace.speed)} km/h, and ${n(setup.pace.stay)} minutes at each site. Change both under Vans.`,
              `行車時間是估算：直線距離加 ${pct(p.detour - 1)}、時速 ${n(setup.pace.speed)} 公里，每站停 ${n(setup.pace.stay)} 分鐘。兩者都能在「車輛」裡修改。`)}</small>
        </section>
      </div>
    </div>
    <details className="panel configuration"><summary><Download size={18} />{t('Files and starting over', '檔案與重新填寫')}</summary>
      <div className="button-row">
        <button type="button" className="subtle" onClick={() => save('foodequity-day.json', JSON.stringify(setup, null, 2), 'application/json')}>{t('Export everything', '匯出全部設定')}</button>
        <FileButton accept=".json,application/json" label={t('Open an exported file', '開啟匯出的檔案')} onText={openFile} />
        <button type="button" className="subtle" disabled={!setup.sites.length} onClick={() => save(t('sites.csv', '站點.csv'), writeSites(setup.sites, w.locale === 'zh-TW'), 'text/csv')}>{t('Export sites as CSV', '匯出站點 CSV')}</button>
        <button type="button" className="subtle remove" onClick={() => { edit(newSetup(), t('Cleared the form', '已清空表單')); setSelected(undefined); setTried(false) }}>{t('Clear the form', '清空表單')}</button>
      </div>
    </details>
  </>
}
