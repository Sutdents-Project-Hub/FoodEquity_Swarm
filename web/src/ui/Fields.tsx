import { useState } from 'react'
import type { ReactNode } from 'react'

type FieldProps = { id: string; label: string; hideLabel?: boolean; error?: string; note?: ReactNode; className?: string }

function Field({ id, label, hideLabel, error, note, className = '', children }: FieldProps & { children: ReactNode }) {
  return <div className={`field ${className}`}>
    <label htmlFor={id} className={hideLabel ? 'visually-hidden' : undefined}>{label}</label>
    {children}
    {note && <small id={`${id}-note`}>{note}</small>}
    {error && <small id={`${id}-error`} className="field-error">{error}</small>}
  </div>
}

const described = ({ id, error, note }: FieldProps) => ({
  id, 'aria-invalid': error ? true : undefined,
  'aria-describedby': [note && `${id}-note`, error && `${id}-error`].filter(Boolean).join(' ') || undefined,
})

export function TextField({ value, onChange, maxLength, ...field }: FieldProps & { value: string; onChange: (value: string) => void; maxLength: number }) {
  return <Field {...field}><input type="text" {...described(field)} value={value} maxLength={maxLength} autoComplete="off" onChange={event => onChange(event.currentTarget.value)} /></Field>
}

/** Keeps what was typed on screen, even when it is not a number that fits. `range` says what does fit. */
export function NumberField({ value, onChange, min = 0, max, decimals = false, range, unit, onEnter, onText, ...field }: FieldProps & {
  value: number | null; onChange: (value: number | null) => void; min?: number; max: number; decimals?: boolean; range: string; unit?: string; onEnter?: () => void;
  /** The text itself, for a box where empty and unusable mean different things. */
  onText?: (unusable: string) => void;
}) {
  const [draft, setDraft] = useState<string>()
  const [sent, setSent] = useState(value)
  // Undo, an import or another tab changed the value, so the typed text no longer belongs here.
  if (value !== sent) { setSent(value); setDraft(undefined) }
  const error = draft?.trim() && value === null ? range : field.error
  return <Field {...field} error={error}><span className="number-box">
    {/* A plain text box, because scrolling over a number box changes its value. */}
    <input type="text" inputMode={decimals ? 'decimal' : 'numeric'} {...described({ ...field, error })} autoComplete="off"
      value={draft ?? (value === null ? '' : String(value))} onFocus={event => event.currentTarget.select()}
      onChange={event => {
        const text = event.currentTarget.value
        const plain = text.normalize('NFKC').replace(/[\s,]/gu, '')
        const number = (decimals ? /^\d*\.?\d+$|^\d+\.$/u : /^\d+$/u).test(plain) ? Number(plain) : NaN
        const next = number >= min && number <= max ? number : null
        setDraft(text)
        setSent(next)
        onChange(next)
        onText?.(next === null ? text : '')
      }} onKeyDown={event => { if (event.key === 'Enter') onEnter?.() }}
      onBlur={() => { if (value !== null || !draft?.trim()) setDraft(undefined) }} />
    {unit && <span aria-hidden="true">{unit}</span>}</span>
  </Field>
}

const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`

export function TimeField({ value, onChange, ...field }: FieldProps & { value: number | null; onChange: (value: number | null) => void }) {
  return <Field {...field}><input type="time" {...described(field)} value={value === null ? '' : clock(value)} onChange={event => {
    const [hour, minute] = event.currentTarget.value.split(':').map(Number)
    onChange(Number.isInteger(hour) && Number.isInteger(minute) ? hour * 60 + minute : null)
  }} /></Field>
}

/** When something is open, out or usable, as part of the whole day. */
export function TimeBar({ from, to, day: [start, end], tone }: { from: number | null; to: number | null; day: [number, number]; tone?: string }) {
  const at = (minutes: number) => Math.max(0, Math.min(100, (minutes - start) / Math.max(1, end - start) * 100))
  const valid = from !== null && to !== null && from < to
  return <span className={`time-bar ${tone ?? ''}`} aria-hidden="true">{valid && <i style={{ left: `${at(from)}%`, width: `${Math.max(2, at(to) - at(from))}%` }} />}</span>
}
