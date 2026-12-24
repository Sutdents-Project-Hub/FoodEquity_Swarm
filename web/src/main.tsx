import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BarChart3, ClipboardCheck, GitCompareArrows, Map, Truck } from 'lucide-react'
import '@fontsource/lato/latin-400.css'
import '@fontsource/lato/latin-700.css'
import '@fontsource/lato/latin-900.css'
import type { Command, DayState, Options } from './engine'
import type { Forecast, WorkerRequest, WorkerResponse } from './engine/worker'
import Today from './ui/Today'
import type { Comparison } from './ui/Compare'
import { words } from './ui/format'
import type { Language, Words } from './ui/format'
import { Plate } from './ui/Illustrations'
import { demoRule } from './engine/parameters'
import { dayEnd, nextVan } from './ui/plans'
import './style.css'

const Compare = lazy(() => import('./ui/Compare'))
const Review = lazy(() => import('./ui/Review'))
const Drive = lazy(() => import('./ui/Drive'))
const Results = lazy(() => import('./ui/Results'))
const storageKey = 'foodequity-session-v1'
const sections = [
  { href: '/', icon: Map, en: 'Today', zh: '今天' },
  { href: '/compare', icon: GitCompareArrows, en: 'Compare', zh: '比較' },
  { href: '/review', icon: ClipboardCheck, en: 'Review', zh: '審查' },
  { href: '/drive', icon: Truck, en: 'Drive', zh: '送餐' },
  { href: '/results', icon: BarChart3, en: 'Results', zh: '結果' },
] as const

const readPath = () => window.location.pathname.replace(/\/+$/, '') || '/'
const preference = '(prefers-reduced-motion: reduce)'

function storedLanguage(): Language {
  try { return localStorage.getItem('foodequity-language') === 'zh-Hant' ? 'zh-Hant' : 'en' }
  catch { return 'en' }
}

function useSimulation(enabled: boolean, onExternal: () => void) {
  const bridge = useRef<((message: WorkerRequest) => Promise<WorkerResponse | undefined>) | undefined>(undefined)
  const [data, setData] = useState<{ state: DayState; forecast: Forecast; settings: Options }>()
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<'save' | 'restore' | 'request' | 'start' | 'rejected' | 'refused' | 'conflict'>()
  const [attempt, setAttempt] = useState(0)
  const [viewEpoch, setViewEpoch] = useState(0)

  useEffect(() => {
    if (!enabled) return
    let disposed = false
    let occupied = false
    let resolveMessage: ((message?: WorkerResponse) => void) | undefined
    const read = () => {
      try { return localStorage.getItem(storageKey) }
      catch { return null }
    }
    let revision = read()
    let engine: Worker
    try { engine = new Worker(new URL('./engine/worker.ts', import.meta.url), { type: 'module' }) }
    catch { setBusy(false); setError('start'); return }
    engine.onmessage = ({ data: response }: MessageEvent<WorkerResponse>) => resolveMessage?.(response)
    engine.onerror = () => { setError('start'); resolveMessage?.() }
    const send = (message: WorkerRequest) => new Promise<WorkerResponse | undefined>(resolve => {
      if (disposed) { resolve(undefined); return }
      resolveMessage = resolve
      engine.postMessage(message)
    })
    const clearView = () => {
      setViewEpoch(value => value + 1)
      try { sessionStorage.removeItem('foodequity-review-complete') } catch { /* View preferences are optional. */ }
    }
    const save = (state: DayState) => {
      const session = { format: 1, world: state.initialWorld, commands: state.commands }
      try {
        const raw = JSON.stringify(session)
        localStorage.setItem(storageKey, raw)
        revision = raw
      } catch { setError('save') }
    }
    const exclusive = <T,>(task: () => Promise<T>) => navigator.locks
      ? navigator.locks.request(storageKey, task) : task()
    const restore = async (raw: string | null) => {
      revision = raw
      let session: unknown
      try { session = JSON.parse(raw ?? 'null') }
      catch { session = { invalid: true } }
      if (!raw) clearView()
      const reply = await send({ type: 'initialize', session })
      if (disposed || reply?.type !== 'state') return
      if (reply.notice) {
        clearView()
        setError('restore')
        if (read() === revision) save(reply.state)
      }
      setData(reply)
    }
    const synchronize = async () => {
      if (disposed || occupied || read() === revision) return
      occupied = true
      setBusy(true)
      onExternal()
      try { await exclusive(() => restore(read())) }
      finally {
        occupied = false
        if (!disposed) { setBusy(false); void synchronize() }
      }
    }
    const changed = (event: StorageEvent) => {
      if (event.key === storageKey || event.key === null) void synchronize()
    }
    window.addEventListener('storage', changed)
    occupied = true
    void exclusive(() => restore(read())).finally(() => {
      occupied = false
      if (!disposed) { setBusy(false); void synchronize() }
    })

    bridge.current = async message => {
      if (disposed || occupied) return undefined
      occupied = true
      setBusy(true)
      setError(undefined)
      const before = revision
      const transact = async () => {
        if (disposed) return undefined
        if (read() !== before) {
          onExternal()
          await restore(read())
          setError('conflict')
          return undefined
        }
        const reply = await send(message)
        if (disposed) return undefined
        if (read() !== before) {
          onExternal()
          await restore(read())
          setError('conflict')
          return undefined
        }
        if (reply?.type === 'state') {
          setData(reply)
          if (reply.state.events.at(-1)?.type === 'action-rejected') setError(reply.state.commands.at(-1)?.type === 'disrupt' ? 'refused' : 'rejected')
          else if (message.type === 'command' && reply.state.events.at(-1)?.type === 'day-started') clearView()
          save(reply.state)
        } else if (reply?.type === 'error') setError('request')
        return reply
      }
      try { return await (message.type === 'command' ? exclusive(transact) : transact()) }
      finally {
        occupied = false
        if (!disposed) { setBusy(false); void synchronize() }
      }
    }
    return () => {
      disposed = true
      window.removeEventListener('storage', changed)
      engine.terminate()
      bridge.current = undefined
      resolveMessage?.()
    }
  }, [attempt, enabled, onExternal])

  const request = useCallback((message: WorkerRequest) => bridge.current?.(message) ?? Promise.resolve(undefined), [])
  return { data, error, busy, request, viewEpoch, retry: () => {
    setBusy(true)
    setError(undefined)
    setAttempt(value => value + 1)
  } }
}

function Loading({ w }: { w: Words }) {
  return <section className="panel empty"><Plate fill={.55} size={76} /><p role="status">{w.t('Opening the delivery day…', '正在載入送餐安排…')}</p></section>
}

class PageBoundary extends Component<{ children: ReactNode; w: Words }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    const { t } = this.props.w
    return this.state.failed ? <section className="panel empty"><h1 id="page-title" tabIndex={-1}>{t('This screen could not load', '無法開啟這個畫面')}</h1>
      <button className="primary" onClick={() => location.reload()}>{t('Reload page', '重新載入頁面')}</button>
    </section> : this.props.children
  }
}

function App() {
  const [language, setLanguage] = useState<Language>(storedLanguage)
  const [path, setPath] = useState(readPath)
  const [simulationEnabled, setSimulationEnabled] = useState(() => readPath() !== '/results')
  const lastFocusedPath = useRef(path)
  const [reduced, setReduced] = useState(() => matchMedia(preference).matches)
  const [comparisonSettings, setComparisonSettings] = useState<Options>(demoRule)
  const [reviewEdits, setReviewEdits] = useState<Options>()
  const [comparison, setComparison] = useState<{ state: DayState; options: Options; entries: Comparison }>()
  const [compareRetry, setCompareRetry] = useState(0)
  const resetReviewEdits = useCallback(() => setReviewEdits(undefined), [])
  const { data, error, busy, request, retry, viewEpoch } = useSimulation(simulationEnabled, resetReviewEdits)
  const state = data?.state
  const closed = data?.forecast.stage === 'closed'
  const w = words(language)
  const { t } = w
  const reviewSettings: Options = reviewEdits ?? data?.settings ?? demoRule
  const vanId = path.startsWith('/drive/') ? path.slice(7) : data ? nextVan(data.state, data.forecast) : 'van-1'
  const page = path === '/drive' || path.startsWith('/drive/') ? '/drive' : path
  const known = sections.some(item => item.href === page)

  useEffect(() => {
    const historyChanged = () => {
      const next = readPath()
      setPath(next)
      if (next !== '/results') setSimulationEnabled(true)
    }
    const media = matchMedia(preference)
    const preferenceChanged = () => setReduced(media.matches)
    window.addEventListener('popstate', historyChanged)
    media.addEventListener('change', preferenceChanged)
    return () => {
      window.removeEventListener('popstate', historyChanged)
      media.removeEventListener('change', preferenceChanged)
    }
  }, [])

  useEffect(() => {
    document.documentElement.lang = language
    try { localStorage.setItem('foodequity-language', language) } catch { /* Language still works for this visit. */ }
  }, [language])

  useEffect(() => {
    if (lastFocusedPath.current === path) return
    lastFocusedPath.current = path
    window.scrollTo(0, 0)
    let focused = false
    const focus = () => {
      if (!focused) {
        const heading = document.querySelector<HTMLElement>('#page-title')
        if (heading) { heading.focus({ preventScroll: true }); focused = true }
      }
    }
    focus()
    if (focused) return
    const observer = new MutationObserver(() => { focus(); if (focused) observer.disconnect() })
    const main = document.querySelector('main')
    if (main) observer.observe(main, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [path])

  useEffect(() => {
    if (page !== '/compare' || !state || closed) return
    let active = true
    void request({ type: 'compare', options: comparisonSettings }).then(response => {
      if (active && response?.type === 'comparison') setComparison({ state, options: comparisonSettings, entries: response.entries })
    })
    return () => { active = false }
  }, [page, state, closed, comparisonSettings, compareRetry, request])

  function go(destination: string) {
    if (destination === path) return
    history.pushState(null, '', destination)
    setPath(destination)
    if (destination !== '/results') setSimulationEnabled(true)
  }

  async function act(command: Command) {
    const response = await request({ type: 'command', command })
    return response?.type === 'state' && response.state.events.at(-1)?.type !== 'action-rejected'
  }

  function closeDay() {
    if (state) void act({ type: 'advance', minutes: dayEnd - state.snapshot.world.now }).then(done => { if (done) go('/') })
  }

  function replan(options = reviewSettings) {
    setReviewEdits(undefined)
    return act({ type: 'plan', options })
  }

  const alerts = {
    conflict: t('Another tab updated this day. Check the latest plan and try again.', '另一個分頁已更新今天的進度，請查看最新方案後重試。'),
    save: t('This browser could not save the day. You can keep going here.', '瀏覽器無法儲存今天的進度，仍可在本頁繼續。'),
    restore: t('The saved day could not be opened. A fresh day is ready.', '無法讀取先前進度，已開啟新的一天。'),
    request: t('That change could not be completed. Try again.', '這項變更未能完成，請重試。'),
    start: t('The delivery day could not load.', '無法載入送餐安排。'),
    refused: t('That report does not fit today, so nothing changed.', '這則回報在今天無法套用，方案沒有變動。'),
    rejected: t('That action is unavailable with the current plan. Check the route or request a review.', '目前的方案無法執行這項操作，請查看路線或重新審查。'),
  }

  function link(event: React.MouseEvent<HTMLAnchorElement>, href: string) {
    if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
      event.preventDefault()
      go(href)
    }
  }

  return <>
    <a className="skip" href="#content">{t('Skip to content', '跳到主要內容')}</a>
    <div className="app-shell">
      <aside className="shell-nav">
        <a href="/" className="brand" onClick={event => link(event, '/')}><Plate fill={.71} size={38} /><span>FoodEquity <strong>Swarm</strong></span></a>
        <nav aria-label={t('Main navigation', '主選單')}>{sections.map(({ href, icon: Icon, en, zh }) => {
          const url = href === '/drive' && data ? `/drive/${nextVan(data.state, data.forecast)}` : href
          return <a key={href} href={url} aria-current={page === href ? 'page' : undefined} onClick={event => link(event, url)}>
            <Icon size={21} />{t(en, zh)}</a>
        })}</nav>
        <div className="shell-tools"><span className="simulation"><i />{t('Simulation', '模擬情境')}</span>
          <button type="button" className="language" lang={language === 'en' ? 'zh-Hant' : 'en'}
            aria-label={language === 'en' ? '切換為繁體中文' : 'Switch to English'}
            onClick={() => setLanguage(value => value === 'en' ? 'zh-Hant' : 'en')}>{language === 'en' ? '繁體中文' : 'English'}</button>
        </div>
      </aside>
      <main id="content" tabIndex={-1}>
        <PageBoundary key={`${path}/${viewEpoch}`} w={w}><Suspense fallback={<Loading w={w} />}>
          {error && (page !== '/results' || state) && <p className="notice" role="alert">{alerts[error]}</p>}
          {!known ? <section className="panel empty"><h1 id="page-title" tabIndex={-1}>{t('This page is off the route', '找不到這個頁面')}</h1>
            <a className="primary" href="/" onClick={event => link(event, '/')}>{t('Go to Today', '回到今天')}</a></section>
          : page === '/results' ? <Results w={w} />
          : !state || !data ? busy ? <Loading w={w} /> : <section className="panel empty"><h1 id="page-title" tabIndex={-1}>{t('Delivery day unavailable', '無法開啟送餐日')}</h1>
            <button type="button" className="primary" onClick={retry}>{t('Try again', '重試')}</button></section>
          : page === '/' ? <Today state={state} forecast={data.forecast} w={w} busy={busy} reduced={reduced}
            onDisrupt={change => { setReviewEdits(undefined); return act({ type: 'disrupt', change }) }}
            onReplan={() => replan()} onReplanRest={() => { go('/review'); void replan() }} onDrive={id => go(`/drive/${id}`)} onCompare={() => go('/compare')} onReview={() => go('/review')}
            onClose={closeDay} onNext={() => void act({ type: 'next-day' })} />
          : page === '/compare' ? <Compare state={state} closed={closed} goToday={() => go('/')} w={w} busy={busy}
            entries={comparison?.state === state && comparison.options === comparisonSettings ? comparison.entries : undefined}
            options={comparisonSettings} update={setComparisonSettings} retry={() => setCompareRetry(value => value + 1)}
            showResults={() => go('/results')} choose={policy => {
              go('/review')
              void replan({ ...comparisonSettings, policy, dailyBudget: reviewSettings.dailyBudget })
            }} />
          : page === '/review' ? <Review state={state} forecast={data.forecast} w={w} busy={busy} reduced={reduced} settings={reviewSettings} setSettings={setReviewEdits}
            replan={(budget?: number) => void replan(budget === undefined ? reviewSettings : { ...reviewSettings, dailyBudget: budget })}
            approve={taskId => void act({ type: 'approve', taskId })}
            goDrive={() => go(`/drive/${nextVan(state, data.forecast)}`)} goCompare={() => go('/compare')} goToday={() => go('/')} closeDay={closeDay} />
          : <Drive state={state} forecast={data.forecast} vanId={vanId} w={w} busy={busy} chooseVan={id => go(`/drive/${id}`)} goReview={() => go('/review')}
            goToday={() => go('/')} replanRest={() => { go('/review'); void replan() }}
            deliver={(id, stop, meals) => {
              void (async () => {
                const until = stop.arrive - state.snapshot.world.now
                if (until > 0 && !await act({ type: 'advance', minutes: until })) return
                await act({ type: 'deliver', vanId: id, stopId: stop.id, meals })
              })()
            }} />}
        </Suspense></PageBoundary>
        <footer>{t('Contains information licensed under the ', '使用多倫多市開放資料，依 ')}<a href="https://www.toronto.ca/city-government/data-research-maps/open-data/open-data-licence/"
          target="_blank" rel="noreferrer">Open Government Licence – Toronto</a>{t('.', ' 授權。')}{' '}
          <a href="/LICENSE.txt" target="_blank" rel="noreferrer">{t('MIT license', 'MIT 授權')}</a>{' · '}
          <a href="/licenses.txt" target="_blank" rel="noreferrer">{t('Software credits', '軟體授權')}</a></footer>
      </main>
    </div>
  </>
}

createRoot(document.getElementById('root')!).render(<App />)
