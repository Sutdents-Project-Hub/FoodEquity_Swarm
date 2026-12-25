import { useState } from 'react'
import { Check, FileUp, TriangleAlert } from 'lucide-react'
import { areaAt } from '../data/shapes'
import { decodeFile, importSites, placeDraft, templateSites } from '../engine/own-csv'
import type { Column, Imported, Problem } from '../engine/own-csv'
import { area, limits } from '../engine/own-day'
import type { Setup } from '../engine/own-day'
import type { Words } from './format'

export function save(name: string, text: string, type: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

/** Reads one chosen file. The box is emptied so the same file can be chosen again after a fix. */
export function FileButton({ accept, label, onText }: { accept: string; label: string; onText: (text: string) => void }) {
  return <label className="subtle file-button"><FileUp size={18} aria-hidden="true" />{label}
    <input type="file" accept={accept} className="visually-hidden" onChange={event => {
      const { files } = event.currentTarget
      const [file] = files ?? []
      event.currentTarget.value = ''
      if (file) void file.slice(0, 1_000_000).arrayBuffer().then(bytes => onText(decodeFile(bytes)))
    }} /></label>
}

function problemText({ code, column, value }: Problem, { t, n }: Words) {
  const names: Record<Column, [string, string]> = {
    name: ['name', '站名'], neighbourhood: ['neighbourhood', '社區'], lat: ['lat, lng', '經緯度'], lng: ['lat, lng', '經緯度'], meals: ['meals', '份數'],
    opens: ['opens', '開始'], closes: ['closes', '結束'], low_income_percent: ['low income percent', '低收入比例'],
  }
  const label = t(...names[column])
  const short = value.length > 40 ? `${value.slice(0, 40)}…` : value
  switch (code) {
    case 'missing': return t(`There is no “${label}” column. The first row must hold the column names.`, `找不到「${label}」欄。第一列要放欄位名稱。`)
    case 'twice': return t(`Two columns both look like “${label}”: ${value}. Rename or remove one of them.`, `有兩欄都像是「${label}」：${value}。請改掉或刪掉其中一欄。`)
    case 'split': return short
      ? t(`“${short}” could be one number or two cells. For one number, write "${short}". For two cells, write "${short.replace(',', '","')}".`,
        `「${short}」可能是一個數字，也可能是兩格。一個數字請寫成 "${short}"，兩格請寫成 "${short.replace(',', '","')}"。`)
      : t('This row has more cells than columns. A number with a comma needs quotes, like "1,000".', '這一列的格子比欄位多。數字裡有逗號時要加引號，例如 "1,000"。')
    case 'empty': return column === 'neighbourhood' ? t('Add a neighbourhood, or lat and lng.', '請填社區，或填經緯度。') : t(`The ${label} cell is empty.`, `「${label}」是空的。`)
    case 'number': return t(`“${short}” in ${label} is not a whole number from 0 to ${n(limits.siteMeals)}.`, `「${label}」的「${short}」不是 0 到 ${n(limits.siteMeals)} 的整數。`)
    case 'percent': return t(`“${short}” in ${label} is not a number from 0 to 100.`, `「${label}」的「${short}」不是 0 到 100 的數字。`)
    case 'time': return t(`“${short}” in ${label} is not a time. Write it like 9:00 or 1:30 PM.`, `「${label}」的「${short}」不是時間，請寫成 9:00 或 13:30。`)
    case 'order': return t(`The site closes at ${short}, before it opens.`, `結束時間 ${short} 早於開始時間。`)
    case 'unknown-area': return t(`“${short}” is not a Toronto neighbourhood on the city’s list.`, `多倫多市的社區名單裡沒有「${short}」。`)
    case 'coordinates': return t(`“${short}” needs both a lat and a lng, as numbers.`, `「${short}」要同時有緯度和經度，而且是數字。`)
    case 'outside': return t(`${short} is outside Toronto. Lat is about 43.7 and lng about −79.4.`, `${short} 不在多倫多。緯度約 43.7，經度約 −79.4。`)
    case 'long': return t(`The name is longer than ${n(limits.name)} characters.`, `站名超過 ${n(limits.name)} 個字。`)
    case 'repeated': return t(`The same name is already in row ${short}.`, `和第 ${short} 列同名。`)
  }
}

export default function ImportSites({ setup, apply, w }: { setup: Setup; apply: (setup: Setup, note?: string) => void; w: Words }) {
  const { t, n } = w
  const [text, setText] = useState('')
  const [result, setResult] = useState<Imported>()
  const zh = w.locale === 'zh-TW'

  function read(source: string) {
    const next = importSites(source, setup, areaAt)
    setResult(next)
    if (next.added + next.updated) apply(next.setup, t(`Read ${n(next.added + next.updated)} ${next.added + next.updated === 1 ? 'site' : 'sites'}`, `已讀入 ${n(next.added + next.updated)} 站`))
  }

  function choose(problem: Problem, neighbourhoodId: number) {
    if (!result) return
    apply(placeDraft(setup, problem, neighbourhoodId), t(`Added ${problem.name}`, `已加入 ${problem.name}`))
    setResult({ ...result, added: result.added + 1, problems: result.problems.filter(item => item !== problem) })
  }

  const rows = new Set(result?.problems.map(problem => problem.line)).size
  // Column names have to be right before any row can be read.
  const wholeTable = ['missing', 'twice'].includes(result?.problems[0]?.code ?? '')
  return <div className="import-sites">
    <p>{t('One row per site: name, neighbourhood, meals, opens, closes.', '每列一站：站名、社區、份數、開始、結束。')}
      <button type="button" className="text-button" onClick={() => save(t('sites-template.csv', '站點範本.csv'), templateSites(zh), 'text/csv')}>{t('Download a template', '下載範本')}</button></p>
    <label htmlFor="sites-table">{t('Paste rows from a spreadsheet', '從試算表貼上')}</label>
    <textarea id="sites-table" rows={5} value={text} spellCheck={false} wrap="off" placeholder={zh ? '站名\t社區\t份數\n教會廚房\tAnnex\t60' : 'name\tneighbourhood\tmeals\nChurch kitchen\tAnnex\t60'}
      onChange={event => setText(event.currentTarget.value)} />
    <div className="button-row">
      <button type="button" className="primary" disabled={!text.trim()} onClick={() => read(text)}>{t('Read rows', '讀取')}</button>
      <FileButton accept=".csv,.tsv,.txt,text/csv" label={t('Choose a CSV file', '選擇 CSV 檔')} onText={value => { setText(value.replace(/^\ufeff/u, '')); read(value) }} />
    </div>
    <div role="status">{result && <>
      {result.added + result.updated > 0 && <p className="import-done"><Check size={18} aria-hidden="true" />{[
        result.added && t(`${n(result.added)} added`, `新增 ${n(result.added)} 站`), result.updated && t(`${n(result.updated)} updated`, `更新 ${n(result.updated)} 站`),
      ].filter(Boolean).join(t(', ', '、'))}</p>}
      {rows > 0 && !wholeTable && <p className="import-left"><TriangleAlert size={18} aria-hidden="true" />{t(`${n(rows)} ${rows === 1 ? 'row needs' : 'rows need'} a fix. Correct the text above and read it again.`, `有 ${n(rows)} 列需要修正。改好上面的內容再讀取一次。`)}</p>}
      {result.full.length > 0 && <p className="import-left"><TriangleAlert size={18} aria-hidden="true" />{t(`A day holds ${n(limits.sites)} sites. Left out from row ${n(result.full[0])}: ${n(result.full.length)}.`,
        `一天最多 ${n(limits.sites)} 站。從第 ${n(result.full[0])} 列起有 ${n(result.full.length)} 站沒有放進來。`)}</p>}
      {!result.added && !result.updated && !rows && !result.full.length && <p>{t('There are no rows under the column names.', '欄位名稱下面沒有資料。')}</p>}
    </>}</div>
    {result && result.problems.length > 0 && <ul className="import-problems">{result.problems.map((problem, index) => <li key={index}>
      <span>{!wholeTable && <b>{t(`Row ${n(problem.line)}`, `第 ${n(problem.line)} 列`)}{problem.name && ` · ${problem.name.slice(0, limits.name)}`}</b>} {problemText(problem, w)}</span>
      {problem.areas && problem.areas.length > 0 && (problem.draft && setup.sites.length < limits.sites
        ? <span className="area-options">{t('Did you mean', '是不是')} {problem.areas.map(id => <button type="button" className="subtle" key={id} onClick={() => choose(problem, id)}>{area(id)!.name}</button>)}</span>
        : <span>{t('Closest names: ', '最接近的名稱：')}{problem.areas.map(id => area(id)!.name).join(t(', ', '、'))}</span>)}
    </li>)}</ul>}
  </div>
}
