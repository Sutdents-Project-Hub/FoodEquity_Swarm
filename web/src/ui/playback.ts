import { useEffect, useState } from 'react'

/** The simulated minute being played, or `undefined` when the map shows the finished forecast. */
export type Clock = { get: () => number | undefined; subscribe: (listener: () => void) => () => void }

function createClock(minute: number | undefined) {
  const listeners = new Set<() => void>()
  return {
    get: () => minute,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    set: (value?: number) => { minute = value; listeners.forEach(listener => listener()) },
  }
}

export const stillClock: Clock = { get: () => undefined, subscribe: () => () => {} }

/** Plays one run of a plan and stops on the finished forecast. A new plan starts out finished. `still` ends any run at once. */
export function usePlayback(plan: unknown, from: number, until: number, autoplay: boolean, still: boolean) {
  const [clock] = useState(() => createClock(autoplay ? from : undefined))
  const [run, setRun] = useState<{ plan: unknown; status: 'playing' | 'paused' | 'ended' }>(
    () => ({ plan, status: autoplay ? 'playing' : 'ended' }))
  const [speed, setSpeed] = useState(1)
  if (still && run.status !== 'ended') setRun({ plan, status: 'ended' })
  const status = run.plan === plan && !still ? run.status : 'ended'

  useEffect(() => { if (status === 'ended') clock.set(undefined) }, [clock, status])

  useEffect(() => {
    if (status !== 'playing') return
    let last = performance.now()
    const timer = window.setInterval(() => {
      const now = performance.now()
      const next = (clock.get() ?? from) + (now - last) * speed / 60
      last = now
      if (next >= until) setRun({ plan, status: 'ended' })
      else clock.set(next)
    }, 65)
    return () => clearInterval(timer)
  }, [clock, from, plan, speed, status, until])

  return { clock, status, speed, setSpeed,
    toggle: () => setRun({ plan, status: status === 'playing' ? 'paused' : 'playing' }) }
}
