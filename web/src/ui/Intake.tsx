import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { parseIntake } from '../engine/intake'
import type { IntakeResult } from '../engine/intake'
import type { Disruption, World } from '../engine'
import { disruptionName } from './format'
import type { Words } from './format'

export default function Intake({ w, world, busy, apply }: { w: Words; world: World; busy: boolean; apply: (change: Disruption) => void }) {
  const { t, n } = w
  const [message, setMessage] = useState('')
  const [result, setResult] = useState<IntakeResult>()
  const change = result?.status === 'confirm' ? result.change : undefined
  const count = change && 'minutes' in change ? change.minutes : undefined
  return <div className="intake">
    <form onSubmit={event => {
      event.preventDefault()
      setResult(parseIntake(message, {
        vans: world.vans.map(({ id }) => ({ id })),
        sites: world.sites.map(({ id, name }) => ({ id, name })),
      }))
    }}>
      <label>{t('What changed?', '發生什麼變化？')}
        <input required value={message} maxLength={500} placeholder={t('Van 2 broke down, 40 minutes', '2 號車故障，需 40 分鐘修理')}
          onChange={event => { setMessage(event.currentTarget.value); setResult(undefined) }} />
      </label>
      <button type="submit" className="subtle">{t('Check message', '確認訊息內容')}</button>
    </form>
    {result && !change && <p role="status">{t('Add details such as a van number, site name, or number of meals.', '請補充車號、站點名稱或餐點份數等資訊。')}</p>}
    {change && <div className="known-change"><p>{disruptionName(change, w, world.sites)}
      {count !== undefined && ` · ${t(`${n(count)} min`, `${n(count)} 分鐘`)}`}
      {change.type === 'surge' && ` · ${t(`${n(change.added)} additional requests`, `新增 ${n(change.added)} 份需求`)}`}</p>
      <button type="button" className="primary" disabled={busy} onClick={() => apply(change)}>{t('Apply change', '套用變更')} <ArrowRight size={17} /></button>
    </div>}
  </div>
}
