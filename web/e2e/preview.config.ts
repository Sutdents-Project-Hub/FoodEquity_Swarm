import { defineConfig } from 'vite'
import { createIntakeHandler } from '../api/intake.ts'
import { intakeBridge, previewHeaders } from '../vite.config.ts'

const demoUpstream: typeof fetch = async (_url, request) => {
  const submitted = JSON.parse(String(request?.body))
  const { message, context } = JSON.parse(submitted.input)
  if (context.vans.some((van: Record<string, unknown>) => Object.keys(van).length !== 1) ||
    context.sites.some((site: Record<string, unknown>) => Object.keys(site).length !== 2)) return new Response(null, { status: 400 })
  if (/Van 2 broke down/.test(message)) {
    await new Promise((_, reject) => request?.signal?.addEventListener('abort', () => reject(request.signal?.reason), { once: true }))
  }
  if (/reefer|冷藏車/.test(message)) {
    await new Promise(resolve => setTimeout(resolve, 70))
    const change = { type: 'breakdown', vanId: 'van-2', siteId: null, minutes: 40, added: null, meals: null, readyIn: null, usableFor: null }
    return success({ status: 'confirm', change, question: null, approximate: true })
  }
  return success({ status: 'clarify', change: null, question: /\p{Script=Han}/u.test(message) ? '是哪一輛車？預計需要多久才能恢復送餐？' : 'Which van is affected, and how long will it be out?', approximate: false })
}

function success(value: unknown) {
  return Response.json({ status: 'completed', output: [{ type: 'reasoning' },
    { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] }] })
}

const handler = createIntakeHandler(request => request.headers.get('x-intake-fixture') === 'enabled'
  ? { key: 'local-test-only', timeoutMs: 450, requestsPerMinute: 250 }
  : {}, demoUpstream)

export default defineConfig({ plugins: [intakeBridge(handler)], preview: { headers: previewHeaders } })
