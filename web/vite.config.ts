import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { Readable } from 'node:stream'
import type { ReadableStream } from 'node:stream/web'
import { defineConfig, loadEnv } from 'vite'
import type { Connect, Plugin } from 'vite'
import { createIntakeHandler } from './api/intake.ts'
import deployment from './vercel.json' with { type: 'json' }

export function intakeBridge(handler: (request: Request) => Promise<Response>): Plugin {
  const middleware: Connect.NextHandleFunction = (req, res, next) => {
    if (req.url?.split('?')[0] !== '/api/intake') return next()
    const controller = new AbortController()
    res.once('close', () => controller.abort())
    void (async () => {
      try {
        const method = req.method ?? 'GET'
        const headers = new Headers()
        for (const [name, value] of Object.entries(req.headers)) {
          if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(', ') : value)
        }
        const origin = new URL(`http://${req.headers.host ?? 'localhost'}`)
        const options: RequestInit & { duplex?: 'half' } = { method, headers, signal: controller.signal }
        if (method !== 'GET' && method !== 'HEAD') {
          options.body = Readable.toWeb(req) as ReadableStream<Uint8Array> as RequestInit['body']
          options.duplex = 'half'
        }
        const result = await handler(new Request(new URL('/api/intake', origin), options))
        if (res.destroyed) return
        res.writeHead(result.status, Object.fromEntries(result.headers))
        res.end(Buffer.from(await result.arrayBuffer()))
      } catch {
        if (!res.destroyed) { res.writeHead(500); res.end() }
      }
    })()
  }
  return {
    name: 'food-equity-intake',
    configureServer(server) { server.middlewares.use(middleware) },
    configurePreviewServer(server) { server.middlewares.use(middleware) },
  }
}

/** Puts the project's own licence next to `licenses.txt`, so a copy of `dist` carries both. */
function projectLicense(): Plugin {
  return {
    name: 'food-equity-license',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'LICENSE.txt', source: readFileSync(new URL('../LICENSE', import.meta.url), 'utf8') })
    },
  }
}

export const previewHeaders = Object.fromEntries(deployment.headers.flatMap(rule => rule.headers.map(({ key, value }) => [key, value])))

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'OPENAI_')
  const handler = createIntakeHandler(() => ({
    key: env.OPENAI_API_KEY?.trim(),
    model: env.OPENAI_MODEL?.trim() || undefined,
  }))
  return { plugins: [react(), projectLicense(), intakeBridge(handler)], build: { license: { fileName: 'licenses.txt' } }, preview: { headers: previewHeaders } }
})
