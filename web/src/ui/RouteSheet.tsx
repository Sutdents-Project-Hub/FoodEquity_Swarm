import { useEffect, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { Check, Copy, Printer } from 'lucide-react'
import type { DayState, Plan } from '../engine'
import { area } from '../engine/own-day'
import { siteName } from './format'
import type { Words } from './format'

type Trip = Plan['trips'][number]
type Snapshot = DayState['snapshot']
type Load = { portions: { batchId: string; meals: number }[] }[]
const sum = (values: number[]) => values.reduce((all, value) => all + value, 0)
const meals = (stops: Load) => sum(stops.flatMap(stop => stop.portions.map(portion => portion.meals)))
const amount = (stops: Load, { t, n }: Words) => t(`${n(meals(stops))} ${meals(stops) === 1 ? 'meal' : 'meals'}`, `${n(meals(stops))} 份`)

/** Meals per batch, in the order they are loaded. */
export function batches(stops: Load) {
  const counts = new Map<string, number>()
  for (const { batchId, meals } of stops.flatMap(stop => stop.portions)) counts.set(batchId, (counts.get(batchId) ?? 0) + meals)
  return [...counts]
}

export const batchList = (list: [string, number][], { t, n, batch }: Words) => list.map(([id, count]) => `${batch(id)} × ${n(count)}`).join(t(', ', '、'))

/**
 * What is on the van. A trip that had left before this plan can also carry meals that go back to the depot, from a stop
 * it skips or a drop that was smaller than planned. `out` says so.
 */
export function aboard({ underway, holds }: Snapshot, trip: Trip) {
  const out = underway.some(({ vanId, loadAt }) => vanId === trip.vanId && loadAt === trip.loadAt)
  return { out, load: out ? [...trip.stops, { portions: holds.filter(({ vanId }) => vanId === trip.vanId) }] : trip.stops }
}

function route(plan: Plan, vanId: string) {
  return plan.trips.filter(trip => trip.vanId === vanId).sort((a, b) => a.loadAt - b.loadAt)
}

/** The route as plain text, ready to paste into any messaging app. */
export function routeMessage(snapshot: Snapshot, plan: Plan, vanId: string, w: Words) {
  const { world } = snapshot
  const { t, n, time, van } = w
  const comma = t(', ', '，')
  const list = (stops: Load) => t(': ', '：') + batchList(batches(stops), w)
  let order = 0
  return [
    `${van(vanId)}${comma}${t(`day ${n(world.day)}`, `第 ${n(world.day)} 天`)}${world.own ? '' : t(' (practice, not a real route)', '（示範，不是真實路線）')}`,
    ...route(plan, vanId).map(trip => ({ ...trip, ...aboard(snapshot, trip) })).flatMap(({ out, load, ...trip }) => [
      `${out ? t('On the road with', '已在路上，車上有') : `${time(trip.loadAt)} ${t('Load', '裝車')}`} ${amount(load, w)}${list(load)}`,
      ...trip.stops.map(stop => {
        const site = world.sites.find(item => item.id === stop.siteId)!
        return `${n(++order)}. ${time(stop.arrive)} ${siteName(site)}${comma}${amount([stop], w)}${batches(load).length > 1 ? list([stop]) : ''}${t(` (open ${time(site.open[0])} to ${time(site.open[1])})`, `（開放 ${time(site.open[0])}–${time(site.open[1])}）`)}`
      }),
      `${time(trip.returnAt)} ${t('Back at the depot', '回到出發地')}`,
    ]),
    t('Times are estimates.', '時間為估算。'),
  ].join('\n')
}

function Sheet({ snapshot, plan, vanId, w }: { snapshot: Snapshot; plan: Plan; vanId: string; w: Words }) {
  const { world } = snapshot
  const { t, n, time, van, batch } = w
  const trips = route(plan, vanId).map(trip => ({ ...trip, ...aboard(snapshot, trip) }))
  let order = 0
  return <article className="route-sheet">
    <header><h2>{van(vanId)}</h2><p>{t(`Day ${n(world.day)}`, `第 ${n(world.day)} 天`)}<br />{amount(trips.flatMap(trip => trip.stops), w)}</p></header>
    {!world.own && <p className="sheet-note">{t('Practice sheet. These sites are simulated.', '示範用路線單，站點為模擬。')}</p>}
    {trips.map((trip, index) => <section key={trip.loadAt}>
      <h3>{trips.length > 1 && t(`Load ${n(index + 1)} · `, `第 ${n(index + 1)} 趟 · `)}{trip.out ? t('Already on the road with', '已在路上，車上有') : t(`${time(trip.loadAt)} at the depot`, `${time(trip.loadAt)} 在出發地裝車`)}</h3>
      <p>{batches(trip.load).map(([id, count]) => <span className="sheet-batch" key={id}><i aria-hidden="true" />{batch(id)} × {n(count)}</span>)}</p>
      <table><thead><tr><th scope="col">#</th><th scope="col">{t('Site', '站點')}</th><th scope="col">{t('Arrive', '抵達')}</th><th scope="col">{t('Open', '開放時段')}</th>
        <th scope="col">{t('Meals', '份數')}</th><th scope="col">{t('Batch', '批次')}</th><th scope="col">{t('Delivered', '實際送達')}</th></tr></thead>
        <tbody>{trip.stops.map(stop => {
          const site = world.sites.find(item => item.id === stop.siteId)!
          const district = area(site.neighbourhoodId)?.name
          return <tr key={stop.id}><td>{n(++order)}</td><th scope="row">{siteName(site)}{district && district !== siteName(site) && <small>{district}</small>}</th><td>{time(stop.arrive)}</td><td>{time(site.open[0])}–{time(site.open[1])}</td>
            <td><b>{n(meals([stop]))}</b></td><td>{batches([stop]).map(([id, count]) => <span key={id}>{batch(id)} × {n(count)}</span>)}</td><td /></tr>
        })}</tbody></table>
      <p>{t(`Back at the depot about ${time(trip.returnAt)}`, `約 ${time(trip.returnAt)} 回到出發地`)}</p>
    </section>)}
    <footer>{t('Times are estimates.', '時間為估算。')}</footer>
  </article>
}

/** Hands the approved route to a driver without this screen. Nothing leaves the browser until a person copies or prints it. */
export default function RouteSheet({ state, vanId, w }: { state: DayState; vanId: string; w: Words }) {
  const { t } = w
  const { snapshot } = state
  const { world } = snapshot
  const plan = state.approved!.plan
  const [copied, setCopied] = useState<'done' | 'manual'>()
  const [all, setAll] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const text = routeMessage(snapshot, plan, vanId, w)
  const busy = world.vans.filter(van => plan.trips.some(trip => trip.vanId === van.id))
  useEffect(() => {
    const reset = () => setAll(false)
    window.addEventListener('afterprint', reset)
    return () => window.removeEventListener('afterprint', reset)
  }, [])
  useEffect(() => { if (copied === 'manual') box.current?.select() }, [copied])

  async function copy() {
    try { await navigator.clipboard.writeText(text); setCopied('done') } catch { setCopied('manual') }
  }
  const print = (everyVan: boolean) => { flushSync(() => setAll(everyVan)); window.print() }

  return <section className="panel route-handout" aria-labelledby="handout-title">
    <h2 id="handout-title">{t('Give the route to the driver', '把路線交給司機')}</h2>
    <div className="button-row">
      <button type="button" className="subtle" onClick={() => void copy()}>{copied === 'done' ? <Check size={18} /> : <Copy size={18} />}{copied === 'done' ? t('Copied', '已複製') : t('Copy as a message', '複製成訊息')}</button>
      <button type="button" className="subtle" onClick={() => print(false)}><Printer size={18} />{t('Print this van', '列印這台車')}</button>
      {busy.length > 1 && <button type="button" className="subtle" onClick={() => print(true)}><Printer size={18} />{t('Print all vans', '列印全部車輛')}</button>}
    </div>
    <p className="visually-hidden" role="status">{copied === 'done' ? t('The route is copied. Paste it into a message.', '路線已複製，可以貼到訊息裡。') : ''}</p>
    {copied === 'manual' ? <label className="copy-box">{t('This browser blocked copying. Copy the text here.', '瀏覽器擋下了複製，請從這裡複製。')}
      <textarea ref={box} readOnly rows={8} value={text} /></label>
      : <details><summary>{t('See the message', '看訊息內容')}</summary><p className="route-message">{text}</p></details>}
    {createPortal(<div className="route-sheets">{(all ? busy.map(van => van.id) : [vanId]).map(id => <Sheet key={id} snapshot={snapshot} plan={plan} vanId={id} w={w} />)}</div>, document.body)}
  </section>
}
