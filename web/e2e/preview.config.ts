import { defineConfig } from 'vite'
import { createIntakeHandler } from '../api/intake.ts'
import { intakeBridge, previewHeaders } from '../vite.config.ts'

const demoUpstream: typeof fetch = async (_url, request) => {
  const { report, options } = JSON.parse(JSON.parse(String(request?.body)).input) as { report: string; options?: string[] }
  if (!options) {
    const meals = /lasagnas|千層麵/.test(report)
    return success({ happened: meals ? 'donation' : 'none', van: null, place: null, minutes: null, count: meals ? 90 : null })
  }
  if (!options.length) return new Response(null, { status: 400 })
  if (/wrong turn/.test(report)) {
    await new Promise((_, reject) => request?.signal?.addEventListener('abort', () => reject(request.signal?.reason), { once: true }))
  }
  await new Promise(resolve => setTimeout(resolve, 70))
  return success({ happened: /nail|釘子/.test(report) ? 'breakdown' : 'none' })
}

function success(value: unknown) {
  return Response.json({ status: 'completed', output: [{ type: 'reasoning' },
    { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] }] })
}

const handler = createIntakeHandler(request => request.headers.get('x-intake-fixture') === 'enabled'
  ? { key: 'local-test-only', timeoutMs: 450, requestsPerMinute: 250 }
  : {}, demoUpstream)

export default defineConfig({ plugins: [intakeBridge(handler)], preview: { headers: previewHeaders } })
