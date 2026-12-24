import { useState } from 'react'
import { ArrowRight, Check, MapPin, Truck } from 'lucide-react'
import type { DayState } from '../engine'
import type { Words } from './format'
import { siteName } from './format'
import { Boxes, Illustration, mealsPerBox, Plate } from './Illustrations'
import Map from './Map'
import { nextStop, plateData } from './plans'

export default function Drive({ state, vanId, w, busy, chooseVan, goReview, deliver }: {
  state: DayState; vanId: string; w: Words; busy: boolean; chooseVan: (id: string) => void; goReview: () => void;
  deliver: (vanId: string, stop: NonNullable<ReturnType<typeof nextStop>>, meals: number) => void;
}) {
  const { t, n, time, van } = w
  const world = state.snapshot.world
  const vehicle = world.vans.find(item => item.id === vanId)
  const itinerary = state.approved?.plan
  const stops = itinerary?.trips.filter(trip => trip.vanId === vanId).flatMap(trip => trip.stops) ?? []
  const visited = state.snapshot.receipts.filter(receipt => receipt.taskId === state.approved?.taskId && receipt.vanId === vanId).map(receipt => receipt.siteId)
  const stop = vehicle && nextStop(state, vehicle.id)
  const site = world.sites.find(item => item.id === stop?.siteId)
  const last = state.snapshot.receipts.findLast(receipt => receipt.vanId === vanId)
  const lastSite = world.sites.find(item => item.id === last?.siteId)
  const lastCount = last?.portions.reduce((sum, portion) => sum + portion.meals, 0)
  const reserved = stop?.portions.reduce((sum, portion) => sum + portion.meals, 0) ?? 0
  const [edit, setEdit] = useState<{ key: string; value: string }>()
  const options = world.vans.filter(item => nextStop(state, item.id))
  const task = `${state.approved?.taskId}/${stop?.id}`
  const value = edit?.key === task ? edit.value : String(reserved)
  return <>
    <header className="page-heading drive-heading"><div><h1 id="page-title" tabIndex={-1}>{vehicle ? van(vanId) : t('Delivery vans', '送餐車隊')}</h1>
      <p>{t('Check the next stop and confirm delivery.', '查看下一站，並登記實際送達的餐點。')}</p></div>
      {vehicle && <label className="van-picker"><Truck size={18} /><span className="visually-hidden">{t('Choose a van', '選擇車輛')}</span>
        <select value={vanId} onChange={event => chooseVan(event.currentTarget.value)}>
          {world.vans.map(item => <option key={item.id} value={item.id}>{van(item.id)}</option>)}
        </select></label>}
    </header>
    <div className="drive-grid">
      <section className="panel drive-card" aria-labelledby="drive-title">
        {!stop && <div className="drive-art"><Illustration kind="dispatch" /></div>}
        {last && <p className="receipt" role="status"><Check size={18} />{t(`${n(lastCount ?? 0)} meals delivered to ${siteName(lastSite)}.`,
          `已送達 ${n(lastCount ?? 0)} 份餐點至 ${siteName(lastSite)}。`)}</p>}
        {stop && site ? <>
          <p className="map-kicker"><MapPin size={17} />{t('Next drop-off', '下一站')}</p>
          <h2 id="drive-title">{siteName(site)}</h2>
          <div className="arrival"><span>{t('Arrival', '抵達時間')}</span><strong>{time(stop.arrive)}</strong></div>
          <figure className="drive-art"><Boxes meals={reserved} /><figcaption>{t(`Unload ${n(reserved)} meals, ${n(mealsPerBox)} to a box`, `卸下 ${n(reserved)} 份，每箱 ${n(mealsPerBox)} 份`)}</figcaption></figure>
          <form onSubmit={event => {
            event.preventDefault()
            deliver(vanId, stop, Number(value))
          }}><label>{t('Meals delivered', '實際送達份數')}
            <input type="number" min="0" max={reserved} required value={value}
              onChange={event => setEdit({ key: task, value: event.currentTarget.value })} />
          </label>
            <button type="submit" className="primary" disabled={busy}><Check size={19} />{t('Delivered', '確認送達')}</button>
          </form>
          {world.now < stop.arrive && <p className="arrival-note">{t('Confirming advances the simulation to arrival.', '確認後，模擬時間會快轉到抵達時刻。')}</p>}
        </> : <>
          <h2 id="drive-title">{state.approved ? t('No more stops for this van', '這輛車目前沒有其他站點') : t('Waiting for dispatch approval', '等待送餐方案核准')}</h2>
          {state.approved && options.length > 0 ? <button className="primary" onClick={() => chooseVan(options[0].id)}>
            {t(`Open ${van(options[0].id)}`, `查看${van(options[0].id)}`)} <ArrowRight size={18} />
          </button> : <button className="primary" onClick={goReview}>{t('Open review', '查看審查')} <ArrowRight size={18} /></button>}
        </>}
      </section>
      {itinerary && stops.length > 0 && <div className="driver-aside"><section className="panel driver-map" aria-labelledby="driver-map-title">
        <header><h2 id="driver-map-title">{t('Your route', '本車路線')}</h2></header>
        <Map w={w} world={world} plan={itinerary} plates={plateData(state)} vanId={vanId} nextSite={site?.id} completed={visited} />
        <div className="map-key drive-map-key">
          <span><svg aria-hidden="true" width="16" height="16" viewBox="-8 -8 16 16"><circle r="6" fill="#fff" stroke="#1f3640" strokeWidth="2" strokeDasharray="3.2 1.5" /></svg>{t('Next stop', '下一站')}</span>
          <span><Check size={16} />{t('Confirmed stop', '已確認站點')}</span>
        </div>
      </section><section className="panel route-summary" aria-labelledby="route-summary-title">
        <h2 id="route-summary-title">{t('On this van', '本車配送站點')}</h2>
        <ol>{stops.map(item => {
          const receipt = state.snapshot.receipts.find(receipt => receipt.stopId === item.id && receipt.taskId === state.approved?.taskId)
          const count = item.portions.reduce((sum, portion) => sum + portion.meals, 0)
          return <li key={item.id} aria-current={item.id === stop?.id ? 'step' : undefined}>
            <Plate size={35} fill={receipt ? receipt.portions.reduce((sum, portion) => sum + portion.meals, 0) / Math.max(1, count) : 0} />
            <span>{siteName(world.sites.find(site => site.id === item.siteId))}<small>{time(item.arrive)} · {t(`${n(count)} meals`, `${n(count)} 份餐點`)}</small></span>
            {receipt && <Check className="stop-done" size={20} aria-label={t('Delivered', '已送達')} />}
          </li>
        })}</ol>
      </section></div>}
    </div>
  </>
}
