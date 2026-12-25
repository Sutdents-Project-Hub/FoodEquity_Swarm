import { useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowRight } from 'lucide-react'
import type { DayState, Disruption } from '../engine'
import { limits } from '../engine/own-day'
import { NumberField, TimeField } from './Fields'
import { siteName } from './format'
import type { Words } from './format'
import { Illustration } from './Illustrations'
import { dayEnd } from './plans'

type Kind = Disruption['type']
const kinds: Kind[] = ['breakdown', 'delay', 'surge', 'closure', 'donation']
const longest = 480

/** Reports for a food bank's own day. The demo offers ready-made setbacks instead. */
export default function ReportForm({ state, w, busy, onReport, children }: {
  state: DayState; w: Words; busy: boolean; onReport: (change: Disruption, at: number) => void;
  /** The one-sentence report, which happens at the same time as the rest of the form. */
  children: (report: (change: Disruption) => void) => ReactNode;
}) {
  const { t, n, time } = w
  const { world, receipts } = state.snapshot
  const end = dayEnd(world)
  const [at, setAt] = useState<number | null>(world.now)
  const [kind, setKind] = useState<Kind>()
  const [vanId, setVan] = useState(world.vans[0].id)
  const [siteId, setSite] = useState(world.sites[0].id)
  const [minutes, setMinutes] = useState<number | null>(null)
  const [amount, setAmount] = useState<number | null>(null)
  const [ready, setReady] = useState<number | null>(null)
  const [useBy, setUseBy] = useState<number | null>(null)
  const [badMinutes, setBadMinutes] = useState(false)
  const [tried, setTried] = useState(false)

  const names: Record<Kind, string> = {
    breakdown: t('A van breaks down', '車輛故障'), delay: t('A van runs late', '車輛延誤'), surge: t('More guests come', '來了更多人'),
    closure: t('A road closes', '道路封閉'), donation: t('Extra meals arrive', '多了捐贈餐點'),
  }
  const early = at !== null && at < world.now
  const wrongTime = at === null || early || at >= end
  const start = at ?? world.now
  // A drop nobody confirmed before this moment has not been made, as far as the app knows. The van cannot leave that site any earlier.
  const open = state.approved?.plan.trips.flatMap(trip => trip.stops).filter(stop => stop.arrive < start &&
    !receipts.some(receipt => receipt.stopId === stop.id && receipt.taskId === state.approved?.taskId)).length ?? 0
  const lastReady = Math.min(end - 1, start + longest)
  const lateReady = ready !== null && (ready < start || ready > lastReady)
  // The engine keeps extra food for up to eight hours. That only matters when the day itself runs longer.
  const lastUse = ready !== null && ready + longest < end ? ready + longest : 1440
  const lateUse = useBy !== null && (useBy <= (ready ?? start) || useBy > lastUse)
  const change = (): Disruption | undefined => {
    if (kind === 'breakdown') return badMinutes ? undefined : { type: kind, vanId, ...(minutes ? { minutes } : {}) }
    if (kind === 'delay') return minutes ? { type: kind, vanId, minutes } : undefined
    if (kind === 'surge') return amount ? { type: kind, siteId, added: amount } : undefined
    if (kind === 'closure') return minutes ? { type: kind, siteId, minutes } : undefined
    return amount && ready !== null && useBy !== null && !lateReady && !lateUse
      ? { type: 'donation', meals: amount, readyIn: ready - start, usableFor: Math.min(longest, useBy - ready) } : undefined
  }
  const missing = (empty: boolean) => tried && empty ? t('Fill this in.', '請填寫。') : undefined
  const span = t(`Whole minutes, 1 to ${n(longest)}.`, `請填 1 到 ${n(longest)} 的整數。`)

  function submit() {
    const ready = change()
    setTried(true)
    if (ready && at !== null && !wrongTime) onReport(ready, at)
    else requestAnimationFrame(() => document.querySelector<HTMLElement>('.report-form [aria-invalid]')?.focus())
  }

  return <div className="report-form">
    <div className="report-when"><TimeField id="report-at" label={t('When', '時間')} value={at} onChange={setAt}
      error={early ? t(`The day is already at ${time(world.now)}`, `現在已經是${time(world.now)}`)
        : wrongTime ? t(`Must be between ${time(world.now)} and ${time(end)}`, `要在${time(world.now)}到${time(end)}之間`) : undefined}
      note={open > 0 ? t(`${n(open)} ${open === 1 ? 'drop' : 'drops'} due before then ${open === 1 ? 'is' : 'are'} not confirmed, so ${open === 1 ? 'it counts' : 'they count'} as still to come. Confirm finished drops on Drive first.`,
        `在這之前有 ${n(open)} 站還沒登記送達，會當作還沒送到。已經送到的，請先到「送餐」登記。`) : undefined} /></div>
    <div className="disruption-grid" role="group" aria-label={t('What happened?', '發生什麼事？')}>{kinds.map(item => <button type="button" key={item} aria-pressed={kind === item}
      onClick={() => { setKind(item); setMinutes(null); setBadMinutes(false); setAmount(null); setReady(null); setUseBy(null); setTried(false) }}><Illustration kind={item} van={1} /><span>{names[item]}</span></button>)}</div>
    {kind && <form key={kind} className="report-fields" noValidate onSubmit={event => { event.preventDefault(); submit() }}>
      {(kind === 'breakdown' || kind === 'delay') && <div className="field"><label htmlFor="report-van">{t('Which van', '哪一台車')}</label>
        <select id="report-van" value={vanId} onChange={event => setVan(event.currentTarget.value)}>{world.vans.map(({ id }) => <option key={id} value={id}>{w.van(id)}</option>)}</select></div>}
      {(kind === 'surge' || kind === 'closure') && <div className="field"><label htmlFor="report-site">{t('Which site', '哪一站')}</label>
        <select id="report-site" value={siteId} onChange={event => setSite(event.currentTarget.value)}>{world.sites.map(site => <option key={site.id} value={site.id}>{siteName(site)}</option>)}</select></div>}
      {kind === 'breakdown' && <NumberField id="report-minutes" label={t('Back on the road in', '多久能修好')} value={minutes} onChange={setMinutes} min={1} max={longest} onText={text => setBadMinutes(!!text.trim())}
        range={span} unit={t('min', '分鐘')} note={t('Leave empty if it is out for the day.', '今天都不能出車就留空。')} />}
      {(kind === 'delay' || kind === 'closure') && <NumberField id="report-minutes" label={kind === 'delay' ? t('How late', '晚多久') : t('Closed for', '封閉多久')} value={minutes} onChange={setMinutes} min={1} max={longest}
        range={span} unit={t('min', '分鐘')} error={missing(!minutes)} />}
      {(kind === 'surge' || kind === 'donation') && <NumberField id="report-amount" label={kind === 'surge' ? t('How many more people', '多了幾個人') : t('How many meals', '多了幾份')} value={amount} onChange={setAmount} min={1}
        max={limits.batchMeals} range={t(`Whole number, 1 to ${n(limits.batchMeals)}.`, `請填 1 到 ${n(limits.batchMeals)} 的整數。`)} unit={kind === 'surge' ? t('people', '人') : t('meals', '份')} error={missing(!amount)} />}
      {kind === 'donation' && <>
        <TimeField id="report-ready" label={t('Ready to load', '可裝車')} value={ready} onChange={setReady}
          error={lateReady ? t(`Must be between ${time(start)} and ${time(lastReady)}`, `要在${time(start)}到${time(lastReady)}之間`) : missing(ready === null)} />
        <TimeField id="report-use-by" label={t('Eat by', '最晚食用')} value={useBy} onChange={setUseBy}
          error={lateUse ? t(`After it is ready, within ${n(longest / 60)} hours.`, `要晚於可裝車的時間，而且在 ${n(longest / 60)} 小時內。`) : missing(useBy === null)} />
      </>}
      <button type="submit" className="primary" disabled={busy}>{t('Report it', '送出回報')} <ArrowRight size={18} /></button>
    </form>}
    {children(change => { if (at !== null && !wrongTime) onReport(change, at); else document.getElementById('report-at')?.focus() })}
  </div>
}
