import { ChevronDown, Move, Package, Plus, Route, Trash2 } from 'lucide-react'
import type { ReactNode } from 'react'
import { area, cityShare, limits, newFood } from '../engine/own-day'
import type { Food, Place, Setup, Stop, Vehicle } from '../engine/own-day'
import neighbourhoods from '../data/neighbourhoods.json' with { type: 'json' }
import { NumberField, TextField, TimeBar, TimeField } from './Fields'
import type { Words } from './format'
import { Boxes, Plate, VanFace, vanColors } from './Illustrations'

export const areaList = [...neighbourhoods].sort((a, b) => a.name.localeCompare(b.name, 'en'))
export const fieldId = ({ part, at, field }: Stop) => `${part}-${at ?? 'all'}-${field}`
const boxSize = (meals: number) => meals > 1000 ? 250 : 50

type FormProps = {
  setup: Setup; stops: Stop[]; day: [number, number]; w: Words
  /** `label` turns the edit into a step that can be undone. */
  edit: (setup: Setup, label?: string) => void
  /** Empty boxes are only marked once someone tried to start the day. */
  tried: boolean
}

function errorFor({ setup, stops, tried, w }: FormProps, part: Stop['part'], at: number | undefined, field: string) {
  const { t, time } = w
  const stop = stops.find(item => item.part === part && item.at === at && item.field === field)
  if (!stop || (stop.code === 'blank' && !tried && field !== 'name')) return undefined
  if (stop.code === 'same-name') return t('Another site has this name.', '已有同名的站點。')
  if (stop.code !== 'order' || at === undefined) return t('Fill this in.', '請填寫。')
  const from = part === 'sites' ? setup.sites[at].opens : part === 'vans' ? setup.vans[at].out : setup.food[at].readyAt
  return t(`Must be later than ${time(from!)}`, `要晚於${time(from!)}`)
}

const wholeNumber = (max: number, { t, n }: Words, min = 0) => t(`Whole number, ${n(min)} to ${n(max)}.`, `請填 ${n(min)} 到 ${n(max)} 的整數。`)

const shortList = 6

export function SiteForms({ selected, select, move, all, setAll, ...form }: FormProps & {
  selected?: string; select: (id?: string) => void; move: (id: string) => void; all: boolean; setAll: (all: boolean) => void;
}) {
  const { setup, edit, day, stops, tried, w } = form
  const { t, n, time, pct } = w
  const change = (at: number, value: Partial<Place>, label?: string) => edit({ ...setup, sites: setup.sites.with(at, { ...setup.sites[at], ...value }) }, label)
  const long = setup.sites.length > shortList + 1
  return <><ul className="setup-sites">{setup.sites.map((site, at) => {
    const open = selected === site.id
    if (long && !all && at >= shortList && !open) return null
    const field = (name: string) => ({ id: fieldId({ code: 'blank', part: 'sites', at, field: name }), error: errorFor(form, 'sites', at, name) })
    const hidden = !open && stops.some(stop => stop.part === 'sites' && stop.at === at && stop.field !== 'meals' && (stop.code !== 'blank' || tried))
    return <li key={site.id} className={open ? 'open' : undefined}>
      <div className="setup-row">
        <button type="button" className="setup-name" aria-expanded={open} onClick={() => select(open ? undefined : site.id)}>
          <Plate fill={0} size={38} /><span><strong>{site.name || t('No name', '未命名')}</strong>
            <small>{site.opens !== null && site.closes !== null ? `${time(site.opens)}–${time(site.closes)}` : t('No hours', '未填時段')}</small>
            {hidden && <small className="field-error">{t('Open to fix', '點開修正')}</small>}</span><ChevronDown size={18} aria-hidden="true" /></button>
        <NumberField {...field('meals')} label={t(`Meals for ${site.name}`, `${site.name}的份數`)} hideLabel className="meals-field" value={site.meals} max={limits.siteMeals}
          range={wholeNumber(limits.siteMeals, w)} unit={t('meals', '份')} onChange={meals => change(at, { meals })} />
      </div>
      {open && <div className="setup-editor">
        <TextField {...field('name')} label={t('Name', '站名')} className="wide" value={site.name} maxLength={limits.name} onChange={name => change(at, { name })} />
        <TimeField {...field('opens')} label={t('Opens', '開始')} value={site.opens} onChange={opens => change(at, { opens })} />
        <TimeField {...field('closes')} label={t('Closes', '結束')} value={site.closes} onChange={closes => change(at, { closes })} />
        <TimeBar from={site.opens} to={site.closes} day={day} />
        <NumberField {...field('lowIncome')} label={t('Low-income guests', '低收入比例')} className="wide" value={site.lowIncome} max={100} decimals unit="%"
          range={t('A number from 0 to 100.', '請填 0 到 100 的數字。')} onChange={lowIncome => change(at, { lowIncome })}
          note={t(`The 2021 census says ${pct(cityShare(site.neighbourhoodId) / 100)} of ${area(site.neighbourhoodId)!.name} residents. Change it if you know your guests better.`,
            `2021 年普查中，${area(site.neighbourhoodId)!.name} 居民的比例是 ${pct(cityShare(site.neighbourhoodId) / 100)}。你更了解來的人，可以修改。`)} />
        <div className="field wide"><label htmlFor={`area-${site.id}`}>{t('Neighbourhood', '社區')}</label>
          <select id={`area-${site.id}`} value={site.neighbourhoodId} onChange={event => {
            const next = area(Number(event.currentTarget.value))!
            change(at, relocate(site, next.id, next.point), t(`Moved ${site.name}`, `已移動 ${site.name}`))
          }}>{areaList.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></div>
        <div className="button-row wide"><button type="button" className="subtle" onClick={() => move(site.id)}><Move size={17} />{t('Move on the map', '在地圖上移動')}</button>
          <button type="button" className="subtle remove" onClick={() => {
            select(undefined)
            edit({ ...setup, sites: setup.sites.filter(item => item !== site) }, t(`Removed ${site.name}`, `已刪除 ${site.name}`))
          }}><Trash2 size={17} />{t('Remove', '刪除')}</button></div>
      </div>}
    </li>
  })}{setup.sites.length >= limits.sites && <li><small>{t(`A day holds up to ${n(limits.sites)} sites.`, `一天最多 ${n(limits.sites)} 站。`)}</small></li>}</ul>
    {long && <button type="button" className="subtle site-toggle" aria-expanded={all} onClick={() => setAll(!all)}>
      {all ? t('Show fewer sites', '收起站點清單') : t(`All ${n(setup.sites.length)} sites`, `全部 ${n(setup.sites.length)} 個站點`)}</button>}</>
}

/** The city's share follows the site, unless someone typed their own. */
export const relocate = (site: Place, neighbourhoodId: number, point: Place['point']): Partial<Place> => ({
  neighbourhoodId, point, ...(site.lowIncome === cityShare(site.neighbourhoodId) ? { lowIncome: cityShare(neighbourhoodId) } : {}),
  ...(site.name.replace(/ \d+$/u, '') === area(site.neighbourhoodId)!.name ? { name: area(neighbourhoodId)!.name } : {}),
})

function Card({ picture, title, remove, children, w }: { picture: ReactNode; title: string; remove?: () => void; children: ReactNode; w: Words }) {
  return <li><div className="setup-card" role="group" aria-label={title}>
    <header>{picture}<h3>{title}</h3>{remove && <button type="button" className="icon-button remove" aria-label={w.t(`Remove ${title}`, `刪除${title}`)} title={w.t(`Remove ${title}`, `刪除${title}`)} onClick={remove}><Trash2 size={18} /></button>}</header>
    <div className="setup-editor">{children}</div>
  </div></li>
}

const BoxKey = ({ meals, w }: { meals: number | null; w: Words }) => <div className="box-stack"><Boxes meals={meals ?? 0} per={boxSize(meals ?? 0)} />
  <small>{w.t(`1 box = ${w.n(boxSize(meals ?? 0))} meals`, `一箱 ${w.n(boxSize(meals ?? 0))} 份`)}</small></div>

export function VanForms(form: FormProps) {
  const { setup, edit, day, w } = form
  const { t, n } = w
  const pace = (name: string) => ({ id: fieldId({ code: 'blank', part: 'vans', field: name }), error: errorFor(form, 'vans', undefined, name) })
  const change = (at: number, value: Partial<Vehicle>) => edit({ ...setup, vans: setup.vans.with(at, { ...setup.vans[at], ...value }) })
  return <><ul className="setup-cards">{setup.vans.map((van, at) => {
    const field = (name: string) => ({ id: fieldId({ code: 'blank', part: 'vans', at, field: name }), error: errorFor(form, 'vans', at, name) })
    const name = w.van(`van-${at + 1}`)
    return <Card key={at} w={w} title={name} remove={setup.vans.length > 1 ? () => edit({ ...setup, vans: setup.vans.toSpliced(at, 1) }, t(`Removed ${name}`, `已刪除${name}`)) : undefined}
      picture={<svg width="76" height="46" viewBox="-19 -12 38 23" aria-hidden="true"><VanFace color={vanColors[at]} number={at + 1} /></svg>}>
      <BoxKey meals={van.capacity} w={w} />
      <NumberField {...field('capacity')} label={t('Holds', '一次載')} value={van.capacity} min={1} max={limits.vanMeals} range={wholeNumber(limits.vanMeals, w, 1)} unit={t('meals', '份')} onChange={capacity => change(at, { capacity })} />
      <TimeField {...field('out')} label={t('Leaves from', '最早出車')} value={van.out} onChange={out => change(at, { out })} />
      <TimeField {...field('back')} label={t('Back by', '最晚收車')} value={van.back} onChange={back => change(at, { back })} />
      <TimeBar from={van.out} to={van.back} day={day} tone="van" />
      <details className="wide"><summary>{t('Costs', '進階：成本')}</summary><div className="setup-editor">
        <NumberField {...field('perKm')} label={t('Per km', '每公里')} value={van.perKm} min={0.01} max={100} decimals range={t('0.01 to 100.', '請填 0.01 到 100。')} unit="$" onChange={perKm => change(at, { perKm })} />
        <NumberField {...field('perHour')} label={t('Per hour', '每小時')} value={van.perHour} min={0.01} max={1000} decimals range={t('0.01 to 1,000.', '請填 0.01 到 1,000。')} unit="$" onChange={perHour => change(at, { perHour })} />
        <small className="wide">{t('Only used to compare plans. The starting values are examples.', '只用來比較方案。預設值是範例。')}</small>
      </div></details>
    </Card>
  })}</ul>
  {setup.vans.length < limits.vans ? <button type="button" className="subtle add-row" onClick={() => edit({ ...setup, vans: [...setup.vans, { ...setup.vans.at(-1)! }] }, t('Added a van', '已新增一台車'))}><Plus size={18} />{t('Add a van', '新增一台車')}</button>
    : <small>{t(`A day holds up to ${n(limits.vans)} vans.`, `一天最多 ${n(limits.vans)} 台車。`)}</small>}
  <ul className="setup-cards"><Card w={w} title={t('On the road', '路上的時間')} picture={<Route size={26} aria-hidden="true" />}>
    <NumberField {...pace('stay')} label={t('Stop at each site', '每站停留')} value={setup.pace.stay} min={1} max={limits.stay} range={wholeNumber(limits.stay, w, 1)} unit={t('min', '分鐘')}
      onChange={stay => edit({ ...setup, pace: { ...setup.pace, stay } })} />
    <NumberField {...pace('speed')} label={t('Average speed', '平均車速')} value={setup.pace.speed} min={limits.speed[0]} max={limits.speed[1]} decimals range={t(`${n(limits.speed[0])} to ${n(limits.speed[1])}.`, `請填 ${n(limits.speed[0])} 到 ${n(limits.speed[1])}。`)} unit={t('km/h', '公里/時')}
      onChange={speed => edit({ ...setup, pace: { ...setup.pace, speed } })} />
    <small className="wide">{t('Lower the speed for rush hour or snow.', '遇到尖峰時段或下雪，把車速調低。')}</small>
  </Card></ul></>
}

export function FoodForms(form: FormProps) {
  const { setup, edit, day, w } = form
  const { t, n } = w
  const change = (at: number, value: Partial<Food>) => edit({ ...setup, food: setup.food.with(at, { ...setup.food[at], ...value }) })
  return <><ul className="setup-cards">{setup.food.map((batch, at) => {
    const field = (name: string) => ({ id: fieldId({ code: 'blank', part: 'food', at, field: name }), error: errorFor(form, 'food', at, name) })
    const name = w.batch(`batch-${at + 1}`)
    return <Card key={at} w={w} title={name} remove={setup.food.length > 1 ? () => edit({ ...setup, food: setup.food.toSpliced(at, 1) }, t(`Removed ${name}`, `已刪除${name}`)) : undefined}
      picture={<Package size={26} aria-hidden="true" />}>
      <BoxKey meals={batch.meals} w={w} />
      <NumberField {...field('meals')} label={t('Meals', '份數')} value={batch.meals} min={1} max={limits.batchMeals} range={wholeNumber(limits.batchMeals, w, 1)} unit={t('meals', '份')} onChange={meals => change(at, { meals })} />
      <TimeField {...field('readyAt')} label={t('Ready to load', '可裝車')} value={batch.readyAt} onChange={readyAt => change(at, { readyAt })} />
      <TimeField {...field('useBy')} label={t('Eat by', '最晚食用')} value={batch.useBy} onChange={useBy => change(at, { useBy })} />
      <TimeBar from={batch.readyAt} to={batch.useBy} day={day} tone="food" />
    </Card>
  })}</ul>
  {setup.food.length < limits.batches ? <button type="button" className="subtle add-row" onClick={() => edit({ ...setup, food: [...setup.food, { ...newFood(), readyAt: setup.food.at(-1)?.readyAt ?? 480, useBy: setup.food.at(-1)?.useBy ?? 840 }] }, t('Added a batch', '已新增一批'))}><Plus size={18} />{t('Add a batch', '新增一批')}</button>
    : <small>{t(`A day holds up to ${n(limits.batches)} batches.`, `一天最多 ${n(limits.batches)} 批。`)}</small>}</>
}
