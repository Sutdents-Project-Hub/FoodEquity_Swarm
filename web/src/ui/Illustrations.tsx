import { useId } from 'react'

export const vanColors = ['#285071', '#9b3827', '#544078', '#306752', '#5e431f', '#a02f6b', '#0d6a80', '#5c6212']

/** `worse` puts a dashed ring around a site that loses meals, `better` a diamond on one that gains them. */
export function PlateFace({ fill, mark }: { fill: number; mark?: 'worse' | 'better' | 'selected' }) {
  const id = useId()
  return <>
    <defs><clipPath id={id}><circle r="7.4" /></clipPath></defs>
    {mark === 'worse' && <circle r="14" fill="#fff8ea" stroke="#a8432e" strokeWidth="2" strokeDasharray="2.5 2" />}
    {mark === 'selected' && <circle r="13.5" fill="#fff8ea" stroke="#1f3640" strokeWidth="2.5" />}
    <circle cy="1.4" r="11.75" fill="#1f3640" opacity=".18" />
    <circle r="11" fill="#fffcf5" stroke="#1f3640" strokeWidth="1.25" />
    <circle r="7.4" fill="#f2b85f" />
    <g clipPath={`url(#${id})`}><rect className="plate-fill" x="-8" y="-8" width="16" height="16" fill="#336b62"
      style={{ transform: `translateY(${16 * (1 - Math.max(0, Math.min(1, fill)))}px)` }} /></g>
    <circle r="7.4" fill="none" stroke="#1f3640" strokeOpacity=".54" strokeWidth=".65" />
    {mark === 'better' && <g transform="translate(9.5 -9.5)"><Diamond /></g>}
  </>
}

function Diamond() {
  return <path d="M0-6.5 6.5 0 0 6.5-6.5 0Z" fill="#336b62" stroke="#fff8ea" strokeWidth="1.5" />
}

/** The same marks as on the map, for keys and lists. */
export function ChangeMark({ better }: { better: boolean }) {
  return <svg aria-hidden="true" width="16" height="16" viewBox="-8 -8 16 16">{better ? <Diamond />
    : <circle r="6" fill="#fff8ea" stroke="#a8432e" strokeWidth="2" strokeDasharray="2.5 2" />}</svg>
}

export function Plate({ fill, size = 42 }: { fill: number; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="-14 -14 28 28"><PlateFace fill={fill} /></svg>
}

export function VanFace({ color, number, broken = false }: { color: string; number?: number; broken?: boolean }) {
  return <>
    <path d="M-14 4h29v3h-29z" fill="#1f3640" opacity=".18" />
    <path d="M-14 3V-8q0-2 2-2H4v3h6l5 6v5H-14Z" fill={color} stroke="#fff8ea" strokeWidth="1.5" />
    <path d="M6-5h3l3 4H6Z" fill="#ddecE5" />
    <circle cx="-8" cy="5" r="2.75" fill="#1f3640" stroke="#fff8ea" strokeWidth="1" />
    <circle cx="9" cy="5" r="2.75" fill="#1f3640" stroke="#fff8ea" strokeWidth="1" />
    {number ? <text x="-5" y=".5" textAnchor="middle" fill="#fff" fontSize="8" fontWeight="900">{number}</text>
      : <path d="M-9-5h8m-5 0v5" fill="none" stroke="#fff8ea" strokeWidth="1.4" />}
    {broken && <g transform="translate(13 -9)"><circle r="5.5" fill="#a8432e" stroke="#fff8ea" />
      <path d="m-2-2 4 4m0-4-4 4" stroke="#fff8ea" strokeWidth="1" /></g>}
  </>
}

export function Illustration({ kind, van = kind === 'delay' ? 3 : 2 }: { van?: number; kind: 'breakdown' | 'delay' | 'surge' | 'closure' | 'donation' | 'dispatch' }) {
  return <svg className={`illustration illustration-${kind}`} aria-hidden="true" viewBox="0 0 112 74" fill="none">
    <path d="M9 62h94M19 67h14m43 0h15" stroke="#a3b6aa" strokeWidth="1.3" strokeLinecap="round" />
    <path d="M17 53c-7-10 4-34 19-34 15 1 21-13 37-10 21 3 28 18 23 34-3 13-13 17-43 17s-31 0-36-7Z" fill={kind === 'breakdown' || kind === 'closure' ? '#f6e0cc' : '#ddece5'} />
    {(kind === 'breakdown' || kind === 'delay') && <>
      <g transform="translate(52 46) scale(2.35)"><VanFace color={vanColors[van - 1] ?? vanColors[0]} number={van} broken={kind === 'breakdown'} /></g>
      {kind === 'delay' && <g stroke="#1f3640" strokeWidth="2"><circle cx="83" cy="22" r="13" fill="#fff8ea" /><path d="M83 15v8h6" strokeLinecap="round" /></g>}
    </>}
    {kind === 'closure' && <g stroke="#1f3640" strokeWidth="2" strokeLinejoin="round">
      <path d="M31 39v20m49-20v20M24 59h14m35 0h14" /><path d="M21 30h70v16H21z" fill="#f2b85f" />
      <path d="m27 46 12-16m5 16 12-16m5 16 12-16m5 16 12-16" stroke="#a8432e" strokeWidth="4" />
    </g>}
    {kind === 'surge' && <g transform="translate(56 39)">
      <g transform="translate(-21 -1) scale(1.15)"><PlateFace fill={.3} /></g>
      <g transform="translate(21 -1) scale(1.15)"><PlateFace fill={.25} /></g>
      <g transform="translate(0 9) scale(1.55)"><PlateFace fill={.14} /></g>
      <path d="M0-28v12m-6-6H6" stroke="#336b62" strokeWidth="2" strokeLinecap="round" />
    </g>}
    {(kind === 'donation' || kind === 'dispatch') && <g stroke="#1f3640" strokeWidth="1.5" strokeLinejoin="round">
      <path d="m25 32 17-12h41L65 32z" fill="#ffe1a7" /><path d="m65 32 18-12v29L65 61z" fill="#c58548" />
      <path d="M25 32h40v29H25z" fill="#f2b85f" /><path d="M25 41h40m-40 10h40m0-10 18-12m-18 22 18-12" />
      <path d="M36 36h17m-17 10h17m-17 10h17" stroke="#fff8ea" strokeLinecap="round" />
      <path d="m42 20 9-6h23l-9 6z" fill="#fff8ea" /><path d="M42 20h23v11H42z" fill="#ddece5" />
      <path d="m65 20 9-6v11l-9 6z" fill="#336b62" />
      <g transform="translate(84 46)"><circle r="12" fill="#336b62" stroke="#fff8ea" />
        <path d={kind === 'dispatch' ? 'm-5 0 3 3 7-7' : 'M-5 0H5M0-5V5'} stroke="#fff8ea" strokeWidth="2" strokeLinecap="round" /></g>
    </g>}
  </svg>
}

export const mealsPerBox = 10

/** One box for every ten meals in this drop. The last box shows how many it really holds. */
export function Boxes({ meals, per = mealsPerBox }: { meals: number; per?: number }) {
  const count = Math.max(1, Math.ceil(meals / per))
  const perRow = Math.min(count, count > 24 ? 10 : 8)
  const rows = Math.ceil(count / perRow)
  return <svg className="boxes" aria-hidden="true" viewBox={`-2 -2 ${perRow * 26 + 2} ${rows * 21 + 6}`} width={perRow * 26 + 2}>
    <path d={`M-2 ${rows * 21 + 1}H${perRow * 26}`} stroke="#a3b6aa" strokeWidth="1.5" />
    {Array.from({ length: count }, (_, index) => {
      const share = Math.min(1, Math.max(0, meals / per - index))
      return <g key={index} transform={`translate(${index % perRow * 26} ${(rows - 1 - Math.floor(index / perRow)) * 21})`}>
        <rect width="23" height="19" rx="2" fill="#fff8ea" />
        <rect y={19 * (1 - share)} width="23" height={19 * share} rx="2" fill="#f2b85f" />
        <path d="M0 6h23M9 0v6h5V0" fill="none" stroke="#1f3640" strokeWidth="1.2" />
        <rect width="23" height="19" rx="2" fill="none" stroke="#1f3640" strokeWidth="1.4" />
      </g>
    })}
  </svg>
}

/** How many people one figure stands for, so that even the longest row stays short. */
export const figureSize = (most: number) => [1, 5, 10, 50, 100, 500, 1000].find(size => most / size <= 25) ?? 5000

export function Crowd({ people, per }: { people: number; per: number }) {
  const count = people ? Math.max(1, Math.round(people / per)) : 0
  return <svg className="crowd" aria-hidden="true" viewBox={`0 0 ${Math.max(1, count) * 13} 24`} height="24">
    {Array.from({ length: count }, (_, index) => <g key={index} transform={`translate(${index * 13 + 6.5} 1)`} fill="#f2b85f" stroke="#1f3640" strokeWidth="1">
      <circle cy="4" r="3.2" /><path d="M-4.6 10.5q4.6-3 9.2 0l1 6H3l-.7 5.5h-4.6L-3 16.5h-2.6Z" />
    </g>)}
  </svg>
}

export function People({ fill }: { fill: number }) {
  return <svg aria-hidden="true" viewBox="0 0 120 18" width="120" height="18">
    {Array.from({ length: 10 }, (_, index) => <g key={index} transform={`translate(${index * 12 + 6} 0)`}
      fill={index < Math.round(fill * 10) ? '#336b62' : '#fff8ea'} stroke="#336b62" strokeWidth="1">
      <circle cy="4" r="2.1" /><path d="M-3 8q3-2 6 0l1 4H2l-.5 4h-3l-.5-4h-2Z" />
    </g>)}
  </svg>
}

export function Workstation({ stage }: { stage: number }) {
  const colors = ['#32665c', '#285071', '#8b4931', '#544078']
  return <svg className="workstation" aria-hidden="true" viewBox="0 0 145 112" fill="none">
    <path d="M20 91c-10-11-6-50 18-66 23-16 57-20 78 3 21 25 19 49 8 63Z" fill="#e8f0e3" />
    <path d="M14 99h116M29 105h14m54 0h22" stroke="#9eafa3" strokeLinecap="round" />
    <g stroke="#1f3640" strokeWidth="1.7" strokeLinejoin="round">
      <path d="M53 79v-9c0-15 7-22 21-22 12 0 20 9 20 22v9Z" fill={colors[stage]} />
      <path d="m68 50 6 9 5-9" fill="#fff8ea" />
      <path d="M64 36c0-7 5-12 12-12 13 0 16 22 1 26-9 1-15-5-13-14Z" fill={stage === 1 ? '#b88261' : '#e9b892'} />
      <path d={stage === 0 ? 'M63 37q-4-14 10-15 11-1 13 10l-8-5q-2 6-15 10Z' :
        stage === 1 ? 'M62 38q-1-15 12-17 13 0 14 12-15-5-20 3l-4 8Z' :
        stage === 2 ? 'M61 31q-1-12 15-11 12 0 12 13l-11-4-8 5Z' : 'M64 33q-4-11 8-16 14-3 16 11l-5 4-7-6Z'} fill="#1f3640" />
      <path d="M48 69h13m27 0h9" strokeLinecap="round" />
      <path d="M28 81h90v7H28Z" fill="#f3c278" /><path d="M34 88v11m78-11v11" />
      {stage === 0 && <><path d="M31 77v-9h17v13H31Z" fill="#fff8ea" /><path d="m35 69 4 4 5-4M67 36q-7 0-6 7m0-5h4v6h-4m4-1 4 2" /></>}
      {stage === 1 && <><path d="M88 59h24l-5 17H82Z" fill="#fff8ea" /><path d="m87 72 7-8 4 5 8-5" stroke="#336b62" /><path d="M80 77h30" strokeWidth="2.5" /></>}
      {stage === 2 && <><path d="M90 58h16v22H88Z" fill="#fff8ea" /><path d="M94 63h8m-9 5h8m-8 5h5" /><path d="M68 37h6v4h-6Zm9 0h6v4h-6Zm-3 1h3" fill="#fff8ea" /></>}
      {stage === 3 && <><path d="M34 73h21v8H34Z" fill="#f2b85f" /><path d="M39 73v-7q0-5 5-5t5 5v7" fill="#fff8ea" /><path d="m92 75 5 3 7-9" stroke="#336b62" strokeWidth="3" strokeLinecap="round" /></>}
    </g>
  </svg>
}
