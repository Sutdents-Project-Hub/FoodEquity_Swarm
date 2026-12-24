import { useEffect, useRef, useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { intakeResultSchema, parseIntake } from '../engine/intake'
import type { IntakeContext, IntakeResult } from '../engine/intake'
import type { Disruption, World } from '../engine'
import { disruptionName } from './format'
import type { Words } from './format'

const examples = [
  'reefer on the second truck just died, guy says maybe forty minutes',
  '冷藏車掛了，第二台，修好大概要四十分',
]

function modelName(model: string) {
  return model === 'gpt-6-luna' ? 'GPT-6 Luna' : model
}

export default function Intake({ w, world, busy, apply }: { w: Words; world: World; busy: boolean; apply: (change: Disruption) => void }) {
  const { t, n } = w
  const [message, setMessage] = useState('')
  const [capability, setCapability] = useState<string>()
  const [read, setRead] = useState<{ result: IntakeResult; model?: string; approximate: boolean }>()
  const [reading, setReading] = useState(false)
  const outstanding = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    void fetch('/api/intake', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]) })
      .then(response => response.ok ? response.json() : null)
      .then(value => {
        if (!controller.signal.aborted && value?.enabled === true && typeof value.model === 'string') setCapability(value.model)
      }).catch(() => {})
    return () => { controller.abort(); outstanding.current?.abort() }
  }, [])

  function cancel() {
    outstanding.current?.abort()
    outstanding.current = null
    setReading(false)
  }

  function edit(value: string) {
    cancel()
    setMessage(value)
    setRead(undefined)
  }

  async function check() {
    cancel()
    setRead(undefined)
    const context: IntakeContext = {
      vans: world.vans.map(({ id }) => ({ id })),
      sites: world.sites.map(({ id, name }) => ({ id, name })),
    }
    if (!capability) {
      setRead({ result: parseIntake(message, context), approximate: false })
      return
    }
    const request = new AbortController()
    outstanding.current = request
    setReading(true)
    try {
      const response = await fetch('/api/intake', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message, context }),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(13_000)]),
      })
      if (!response.ok) throw new Error('Unable to read the message')
      const body = await response.json()
      const validated = intakeResultSchema.safeParse(body?.result)
      if (!validated.success || typeof body?.model !== 'string') throw new Error('Invalid reply')
      if (outstanding.current === request) setRead({ result: validated.data, model: body.model, approximate: body.approximate === true })
    } catch {
      if (outstanding.current === request && !request.signal.aborted) setRead({ result: parseIntake(message, context), approximate: false })
    } finally {
      if (outstanding.current === request) {
        outstanding.current = null
        setReading(false)
      }
    }
  }

  const result = read?.result
  const change = result?.status === 'confirm' ? result.change : undefined
  const count = change && 'minutes' in change ? change.minutes : undefined
  const source = read?.model ? t(`Read by ${modelName(read.model)}`, `由 ${modelName(read.model)} 讀取`)
    : t('Read by built-in rules', '由內建規則讀取')
  return <div className="intake">
    <div className="intake-examples" aria-label={t('Example reports', '回報範例')} role="group">
      {[...examples, t('The van is having trouble', '車子好像有狀況')].map((example, index) => <button type="button" className="subtle" key={example} onClick={() => edit(example)}>
        {index === 0 ? t('Casual English', '口語英文') : index === 1 ? t('Casual Chinese', '口語中文') : t('Missing details', '資訊不足')}
      </button>)}
    </div>
    <form onSubmit={event => { event.preventDefault(); void check() }}>
      <label>{t('What changed?', '發生什麼變化？')}
        <input required value={message} maxLength={500} placeholder={t('Van 2 broke down, 40 minutes', '2 號車故障，需 40 分鐘修理')}
          aria-describedby={capability ? 'intake-disclosure' : undefined} onChange={event => edit(event.currentTarget.value)} />
      </label>
      <button type="submit" className="subtle" disabled={reading}>{t('Check message', '確認訊息內容')}</button>
      {reading && <button type="button" className="subtle" onClick={cancel}>{t('Cancel reading', '取消讀取')}</button>}
    </form>
    {capability && <p id="intake-disclosure"><small>{t('Reports are sent to OpenAI when checked. Please leave out personal information.',
      '確認訊息時，文字會傳送給 OpenAI，請勿填寫個人資料。')}</small></p>}
    {reading && <p role="status">{t('Reading the report…', '正在讀取回報…')}</p>}
    {result?.status === 'clarify' && <div className="intake-question" role="status"><p>{result.question}</p><small>{source}</small></div>}
    {change && <div className="known-change">
      <div><p>{disruptionName(change, w, world.sites)}
        {count !== undefined && ` · ${t(`${n(count)} min`, `${n(count)} 分鐘`)}`}
        {change.type === 'surge' && ` · ${t(`${n(change.added)} additional requests`, `新增 ${n(change.added)} 份需求`)}`}</p>
        {change.type === 'donation' && <p>{t(`Ready in ${n(change.readyIn)} min · usable for ${n(change.usableFor)} min`,
          `${n(change.readyIn)} 分鐘後到貨 · 可保存 ${n(change.usableFor)} 分鐘`)}</p>}
        {read?.approximate && <p>{t('Approximate value. Please confirm.', '數字是估計值，請確認後再套用。')}</p>}
        <small>{source}</small>
      </div>
      <button type="button" className="primary" disabled={busy} onClick={() => apply(change)}>{t('Apply change', '套用變更')} <ArrowRight size={17} /></button>
    </div>}
  </div>
}
