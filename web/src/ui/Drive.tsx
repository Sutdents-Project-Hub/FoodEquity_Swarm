import { useState } from 'react'
import { ArrowRight, Check, MapPin, Truck } from 'lucide-react'
import type { DayState } from '../engine'
import type { Forecast } from '../engine/worker'
import type { Words } from './format'
import { siteName } from './format'
import { Boxes, Illustration, mealsPerBox, Plate } from './Illustrations'
import Map from './Map'
import { isHeld, nextStop, plateData } from './plans'
import RouteSheet, { aboard, batches, batchList } from './RouteSheet'

export default function Drive({ state, forecast, vanId, w, busy, chooseVan, goReview, goToday, replanRest, deliver }: {
  state: DayState; forecast: Forecast; vanId: string; w: Words; busy: boolean; chooseVan: (id: string) => void;
  goReview: () => void; goToday: () => void; replanRest: () => void;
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
  const planned = stop?.portions.reduce((sum, portion) => sum + portion.meals, 0) ?? 0
  const { meals: usable = 0, portions, blocked } = forecast.handovers[vanId] ?? {}
  const closed = forecast.stage === 'closed'
  const held = isHeld(forecast.handovers[vanId])
  // Another van brings these meals back, and has drops to confirm first.
  const waits = blocked === 'order'
  const reserved = held || closed || waits ? planned : usable
  // With one batch on board there is nothing to mix up.
  const trip = itinerary?.trips.find(trip => trip.stops.some(item => item === stop))
  const mixed = !!trip && batches(aboard(state.snapshot, trip).load).length > 1
  const unload = stop && mixed ? batches([{ portions: held || closed || waits ? stop.portions : portions ?? [] }]) : []
  const perBox = reserved > 60 * mealsPerBox ? mealsPerBox * 10 : mealsPerBox
  const [edit, setEdit] = useState<{ key: string; value: string }>()
  const options = world.vans.filter(item => nextStop(state, item.id) && !isHeld(forecast.handovers[item.id]))
  const task = `${state.approved?.taskId}/${stop?.id}`
  const value = edit?.key === task ? edit.value : String(reserved)
  const note = !stop || !site ? undefined
    : blocked === 'day' ? t('The day is over, so this drop can no longer be confirmed.', '今天的送餐已結束，這一站不能再登記送達。')
    : blocked === 'site' ? t(`This site closed at ${time(site.open[1])}, so the drop can no longer be confirmed.`, `這一站 ${time(site.open[1])} 已關閉，不能再登記送達。`)
    : blocked === 'shift' ? t('The driver could not get back before the shift ends, so the drop can no longer be confirmed.', '司機來不及在下班前回倉，這一站不能再登記送達。')
    : blocked === 'expiry' ? t('These meals are past their use-by time. Confirm 0 to move on.', '這批餐點已超過保存期限，請登記 0 份再前往下一站。')
    : waits ? t('Another van brings these meals back to the depot. Confirm its drops first.', '這批餐點由另一輛車帶回倉庫，請先登記那輛車的站點。')
    : blocked === 'load' ? t('These meals were not back at the depot in time to load, so this drop needs a new plan.', '裝車時這批餐點還沒回到倉庫，這一站要重新規劃。')
    : world.now > stop.arrive ? t('This drop is late. Confirming it means planning the remaining stops again.', '這一站晚了。登記後，其餘站點要重新規劃。')
    : world.now < stop.arrive ? world.own ? t('Confirm after the handover. The day’s clock then moves to this arrival time.', '交餐後再登記，今天的時間會跟著走到這個抵達時刻。')
      : t('Confirming advances the simulation to arrival.', '確認後，模擬時間會快轉到抵達時刻。') : undefined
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
          <figure className="drive-art"><Boxes meals={reserved} per={perBox} /><figcaption>{t(`Unload ${n(reserved)} meals, ${n(perBox)} to a box`, `卸下 ${n(reserved)} 份，每箱 ${n(perBox)} 份`)}
            {unload.length > 0 && <strong>{batchList(unload, w)}</strong>}</figcaption></figure>
          <form onSubmit={event => {
            event.preventDefault()
            deliver(vanId, stop, Number(value))
          }}><label>{t('Meals delivered', '實際送達份數')}
            <input type="number" min="0" max={reserved} required value={value}
              disabled={closed || held || waits} onChange={event => setEdit({ key: task, value: event.currentTarget.value })} />
          </label>
            <button type="submit" className="primary" disabled={busy || closed || held || waits} aria-describedby={note ? 'drop-note' : undefined}><Check size={19} />{t('Delivered', '確認送達')}</button>
          </form>
          {note && <p id="drop-note" className={closed || held ? 'arrival-note drop-closed' : 'arrival-note'}>{note}</p>}
          {closed ? <button type="button" className="subtle drop-next" onClick={goToday}>{t('Back to Today', '回到今天')} <ArrowRight size={18} /></button>
            : held && <button type="button" className="primary drop-next" disabled={busy} onClick={replanRest}>{t('Plan the rest again', '重新規劃其餘站點')} <ArrowRight size={18} /></button>}
        </> : <>
          <h2 id="drive-title">{closed ? t('The day is over', '今天的送餐已結束') : state.approved ? t('No more stops for this van', '這輛車目前沒有其他站點')
            : forecast.stage === 'lapsed' ? t('The rest of the day needs a new plan', '其餘站點要重新規劃') : t('Waiting for dispatch approval', '等待送餐方案核准')}</h2>
          {closed ? <button className="primary" onClick={goToday}>{t('Back to Today', '回到今天')} <ArrowRight size={18} /></button>
          : state.approved && options.length > 0 ? <button className="primary" onClick={() => chooseVan(options[0].id)}>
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
            <span>{siteName(world.sites.find(site => site.id === item.siteId))}<small>{time(item.arrive)} · {t(`${n(count)} ${count === 1 ? 'meal' : 'meals'}`, `${n(count)} 份餐點`)}</small></span>
            {receipt && <Check className="stop-done" size={20} aria-label={t('Delivered', '已送達')} />}
          </li>
        })}</ol>
      </section></div>}
      {itinerary && stops.length > 0 && <RouteSheet key={vanId} state={state} vanId={vanId} w={w} />}
    </div>
  </>
}
