import { useEffect, useRef, useState } from 'react'
import { ArrowRight, MessageSquareText, Send } from 'lucide-react'
import neighbourhoods from '../data/neighbourhoods.json' with { type: 'json' }
import { askAfterModel, openChanges, readReport, soundsLike } from '../engine/own-report'
import { askAfterSuggestion, needsSuggestion } from '../engine/intake-suggest'
import type { IntakeContext, Reading } from '../engine/intake'
import type { Disruption, World } from '../engine'
import { disruptionName, siteName } from './format'
import type { Words } from './format'
import { Illustration } from './Illustrations'
import { readStored, store } from './own'

const english = 'reefer on the second truck just died, guy says maybe forty minutes'
const chinese = '冷藏車掛了，第二台，修好大概要四十分'
const readerKey = 'foodequity-own-reader'

function modelName(model: string) {
  return model === 'gpt-6-luna' ? 'GPT-6 Luna' : model
}

export default function Intake({ w, world, busy, apply }: { w: Words; world: World; busy: boolean; apply: (change: Disruption) => void }) {
  const { t, n } = w
  const [message, setMessage] = useState('')
  const [model, setModel] = useState<string>()
  // What a food bank types about its own day stays in the browser until someone here says otherwise.
  const [shared, setShared] = useState(() => !world.own || readStored(readerKey) === 'openai')
  const capability = shared ? model : undefined
  const [read, setRead] = useState<{ result: Reading; model?: string; approximate: boolean }>()
  const [reading, setReading] = useState(false)
  const outstanding = useRef<AbortController | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const controller = new AbortController()
    void fetch('/api/intake', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(4000)]) })
      .then(response => response.ok ? response.json() : null)
      .then(value => {
        if (!controller.signal.aborted && value?.enabled === true && typeof value.model === 'string') setModel(value.model)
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

  async function check(message: string) {
    cancel()
    setRead(undefined)
    const context: IntakeContext = {
      vans: world.vans.map(({ id }) => ({ id })),
      sites: world.sites.map(({ id, name }) => ({ id, name })),
    }
    const rules = { result: readReport(message, context), approximate: false }
    const open = capability ? openChanges(message, context) : []
    const lost = !!capability && !open.length && needsSuggestion(message, context)
    if (!open.length && !lost) {
      setRead(rules)
      return
    }
    const request = new AbortController()
    outstanding.current = request
    setReading(true)
    try {
      const response = await fetch('/api/intake', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(lost ? { message, suggest: true } : { message, kinds: open.map(change => change.type) }),
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(13_000)]),
      })
      if (!response.ok) throw new Error('Unable to read the message')
      // What the model says is checked against the message and becomes a question with answers, never a change that is ready.
      const asked = (lost ? askAfterSuggestion : askAfterModel)(message, context, await response.json())
      if (outstanding.current === request) setRead(asked ? { ...asked, approximate: false } : rules)
    } catch {
      if (outstanding.current === request && !request.signal.aborted) setRead(rules)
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
  const helped = t('Van 3 ran over a nail, 25 minutes', '三號車輾到釘子，要二十五分鐘')
  const vague = t('The van is having trouble', '車子好像有狀況')
  const casual = t('A church just dropped off 90 lasagnas', '有間教會剛送來九十份千層麵')
  const van = Math.min(2, world.vans.length)
  const site = siteName(world.sites[0])
  const examples = world.own ? [t(`Van ${van} is stuck, about 30 minutes`, `${van}號車塞車，大概晚30分鐘`), t(`20 more people at ${site}`, `${site}多了20人`), vague]
    : w.locale === 'en-CA' ? capability ? [english, casual, helped] : [english, vague, chinese] : capability ? [chinese, casual, helped] : [chinese, vague, english]
  const length = (choice: Disruption) => 'minutes' in choice && choice.minutes ? t(`${n(choice.minutes)} ${choice.minutes === 1 ? 'minute' : 'minutes'}`, `${n(choice.minutes)} 分鐘`) : undefined
  /** One answer is a yes. Several answers name only what sets them apart. */
  const answer = (choice: Disruption, choices: Disruption[]) => {
    if (choices.length === 1) return length(choice) ? t(`Yes, ${length(choice)}`, `對，${length(choice)}`) : t('Yes', '對')
    if (choices.some(other => other.type !== choice.type)) return [disruptionName(choice, w, world.sites), length(choice)].filter(Boolean).join(' · ')
    if ('vanId' in choice && choices.some(other => 'vanId' in other && other.vanId !== choice.vanId)) return w.van(choice.vanId)
    if ('siteId' in choice && choices.some(other => 'siteId' in other && other.siteId !== choice.siteId)) {
      const [site, ...others] = [choice, ...choices].map(item => world.sites.find(site => 'siteId' in item && site.id === item.siteId)!)
      const alike = others.some(other => other !== site && soundsLike(other.name, site.name))
      return [siteName(site), alike && neighbourhoods.find(area => area.id === site.neighbourhoodId)?.name].filter(Boolean).join(' · ')
    }
    if (choice.type === 'surge') return t(`${n(choice.added)} more`, `多 ${n(choice.added)} 人`)
    if (choice.type === 'donation') return t(`Usable for ${n(choice.usableFor)} minutes after pickup`, `取餐後可放 ${n(choice.usableFor)} 分鐘`)
    return length(choice) ?? t('Rest of the day', '今天都不能出車')
  }
  return <section className="intake" aria-labelledby="intake-title">
    <form onSubmit={event => { event.preventDefault(); void check(message) }}>
      <label id="intake-title" htmlFor="intake-message"><MessageSquareText size={20} aria-hidden="true" />{t('Or say it in one sentence', '或用一句話回報')}</label>
      <div className="intake-box">
        <textarea id="intake-message" ref={box} required rows={2} value={message} maxLength={500} placeholder={t(`Van ${van} broke down, 40 minutes`, `${van} 號車故障，需 40 分鐘修理`)}
          aria-describedby={capability || world.own ? 'intake-disclosure' : undefined} onChange={event => edit(event.currentTarget.value)}
          onKeyDown={event => {
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return
            event.preventDefault()
            event.currentTarget.form?.requestSubmit()
          }} />
        <button type="submit" className="primary" disabled={reading}><Send size={18} />{t('Read message', '讀取訊息')}</button>
      </div>
    </form>
    <div className="intake-examples" aria-label={t('Example reports', '回報範例')} role="group">
      <span aria-hidden="true">{t('Try', '試試看')}</span>
      {examples.map(example => <button type="button" className="subtle" key={example} lang={/\p{Script=Han}/u.test(example) ? 'zh-Hant' : 'en'}
        onClick={() => { edit(example); void check(example) }}>{example}</button>)}
    </div>
    {reading && <p className="intake-reading" role="status">{t('Reading the report…', '正在讀取回報…')}
      <button type="button" className="subtle" onClick={cancel}>{t('Cancel reading', '取消讀取')}</button></p>}
    {result?.status === 'clarify' && <div className="intake-question">
      <p role="status">{result.question}</p>
      <div className="intake-answers">
        {result.choices?.map((choice, _, choices) => <button type="button" className="subtle" key={JSON.stringify(choice)}
          onClick={() => setRead({ result: { status: 'confirm', change: choice }, model: choice === choices[0] ? read?.model : undefined, approximate: result.approximate ?? false })}>{answer(choice, choices)}</button>)}
        <button type="button" className="text-button" onClick={() => {
          box.current?.focus()
          box.current?.setSelectionRange(message.length, message.length)
        }}>{t('Add it to the message', '補進訊息')}</button>
        <small>{source}</small>
      </div>
    </div>}
    {change && <div className="known-change" role="group" aria-label={t('Check before applying', '套用前請確認')}>
      <div className="known-picture"><Illustration kind={change.type} van={'vanId' in change ? Number(change.vanId.slice(4)) : undefined} /></div>
      <div><p role="status"><strong>{disruptionName(change, w, world.sites)}</strong>
        {count !== undefined && ` · ${t(`${n(count)} min`, `${n(count)} 分鐘`)}`}
        {change.type === 'breakdown' && count === undefined && ` · ${t('rest of the day', '今天都不能出車')}`}
        {change.type === 'surge' && ` · ${t(`${n(change.added)} additional requests`, `新增 ${n(change.added)} 份需求`)}`}</p>
        {change.type === 'donation' && <p>{t(`Ready in ${n(change.readyIn)} min · usable for ${n(change.usableFor)} min`,
          `${n(change.readyIn)} 分鐘後到貨 · 可保存 ${n(change.usableFor)} 分鐘`)}</p>}
        {read?.approximate && <p>{t('Approximate value. Please confirm.', '數字是估計值，請確認後再套用。')}</p>}
        <small>{source}</small>
      </div>
      <button type="button" className="primary" disabled={busy} onClick={() => apply(change)}>{t('Apply change', '套用變更')} <ArrowRight size={17} /></button>
    </div>}
    {world.own ? <div className="intake-reader">
      {model && <label><input type="checkbox" checked={shared} onChange={event => {
        setShared(event.currentTarget.checked)
        store(readerKey, event.currentTarget.checked ? 'openai' : 'rules')
        edit(message)
      }} />{t(`Read with ${modelName(model)} from OpenAI`, `改用 OpenAI 的 ${modelName(model)} 讀取`)}</label>}
      <p id="intake-disclosure"><small>{capability ? t('When the built-in rules need help, the message you typed is sent to OpenAI. Your site list stays in this browser. Please leave out personal information.', '內建規則看不懂時，會把你輸入的訊息傳送給 OpenAI，站點名單留在這個瀏覽器裡。請勿填寫個人資料。')
        : t('Messages are read in this browser. Nothing is sent.', '訊息只在這個瀏覽器裡讀取，不會送出。')}</small></p>
    </div> : capability && <p id="intake-disclosure"><small>{t('When the built-in rules need help, the message you typed is sent to OpenAI. Please leave out personal information.',
      '內建規則看不懂時，會把你輸入的訊息傳送給 OpenAI。請勿填寫個人資料。')}</small></p>}
  </section>
}
