/** Where each kind of day is kept in this browser. The demo day and a food bank's own day never share a key. */
export type Source = 'demo' | 'own'
export const sessionKeys: Record<Source, string> = { demo: 'foodequity-session-v1', own: 'foodequity-own-session-v1' }
export const sourceKey = 'foodequity-day'
export const setupKey = 'foodequity-own-setup-v1'

export function readStored(key: string) {
  try { return localStorage.getItem(key) } catch { return null }
}
/** Tells whether the browser kept it. */
export function store(key: string, value: string) {
  try { localStorage.setItem(key, value); return true } catch { return false }
}
export const readSource = (): Source => readStored(sourceKey) === 'own' && readStored(sessionKeys.own) ? 'own' : 'demo'
