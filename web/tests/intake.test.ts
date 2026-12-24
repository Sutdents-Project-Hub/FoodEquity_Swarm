import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it } from 'vitest'
import { createIntakeHandler } from '../api/intake'
import { parseIntake } from '../src/engine'

const context = {
  vans: [{ id: 'van-2' }, { id: 'van-3' }],
  sites: [{ id: 'site-3', name: 'Fictional site · Weston-Pelham Park' }],
}

describe('rule-based intake', () => {
  it.each([
    ['Van 2 broke down', { type: 'breakdown', vanId: 'van-2' }],
    ['Van 2 broke down, 40 minutes', { type: 'breakdown', vanId: 'van-2', minutes: 40 }],
    ['2號車故障四十分鐘', { type: 'breakdown', vanId: 'van-2', minutes: 40 }],
    ['Van #3 delayed 1 hour', { type: 'delay', vanId: 'van-3', minutes: 60 }],
    ['站點3 多了二十五人', { type: 'surge', siteId: 'site-3', added: 25 }],
    ['Site 3 has 25 more people', { type: 'surge', siteId: 'site-3', added: 25 }],
    ['Road closed at Weston-Pelham Park for 75 minutes', { type: 'closure', siteId: 'site-3', minutes: 75 }],
    ['站點3前道路封閉九十分鐘', { type: 'closure', siteId: 'site-3', minutes: 90 }],
    ['Donation of 150 meals, usable for 3 hours, ready in 15 minutes', { type: 'donation', meals: 150, readyIn: 15, usableFor: 180 }],
    ['捐贈一百五十份餐，十五分鐘後到，可用兩小時', { type: 'donation', meals: 150, readyIn: 15, usableFor: 120 }],
    ['Donation 90 meals available now, good for 2 hours', { type: 'donation', meals: 90, readyIn: 0, usableFor: 120 }],
  ])('reads supported input %s', (message, change) => {
    expect(parseIntake(message, context)).toEqual({ status: 'confirm', change })
  })

  it.each([
    'Van late', 'Van 4 late for 60 minutes', 'Van 2 and Van 3 late 20 minutes',
    'Van 2 maybe delayed 40 minutes', 'Van 2 is not late for 40 minutes', 'Van 2 is late 20 to 40 minutes',
    'Van 2 delayed 20 minutes; donated 70 meals', 'Donation 90 meals',
    'Donation of 90 meals, ready in 30 minutes', 'Site 3 and site 44 have 20 more people',
    'Van 2 delayed 2.5 minutes', 'Van 2 broke down; repair by 10:30', '二號車可能遲到十分鐘',
  ])('asks before interpreting ambiguous or unknown input %s', message => {
    expect(parseIntake(message, context).status).toBe('clarify')
  })
})

const request = (value: unknown, method = 'POST') => new Request('http://localhost/api/intake', {
  method, headers: { 'content-type': 'application/json' },
  body: method === 'POST' ? JSON.stringify(value) : undefined,
})
const read = async (incoming: IncomingMessage) => {
  let body = ''
  for await (const chunk of incoming) body += chunk
  return JSON.parse(body) as Record<string, unknown>
}

async function withServer<T>(handle: (request: IncomingMessage, response: ServerResponse) => void,
  verify: (endpoint: string) => Promise<T>): Promise<T> {
  const server = createServer(handle)
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Could not bind a loopback port.')
    return await verify(`http://127.0.0.1:${address.port}/v1/chat/completions`)
  } finally {
    server.closeAllConnections()
    server.close()
  }
}

describe('optional model intake', () => {
  it('is disabled by default and rejects invalid requests before contacting the provider', async () => {
    const disabled = createIntakeHandler(() => ({}))
    expect((await disabled(request({ message: 'hello', context }))).status).toBe(503)
    expect((await disabled(request({}, 'GET'))).status).toBe(405)
    const active = createIntakeHandler(() => ({ key: 'test-only', model: 'fixture', endpoint: 'https://example.invalid' }))
    expect((await active(request({ message: 'a'.repeat(501), context }))).status).toBe(400)
    expect((await active(request({ message: 'a'.repeat(29_000), context }))).status).toBe(413)
    const malformed = new Request('http://localhost/api/intake', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{',
    })
    expect((await active(malformed)).status).toBe(400)
  })

  it('calls only a fake local server, validates suggested IDs and limits requests', async () => {
    let observed: Record<string, unknown> | undefined
    let n = 0
    await withServer((incoming, reply) => {
      void read(incoming).then(body => {
        observed = body
        n++
        const content = JSON.stringify({ status: 'confirm', change: { type: 'delay', vanId: n === 1 ? 'van-2' : 'van-99', minutes: 30 } })
        reply.setHeader('content-type', 'application/json')
        reply.end(JSON.stringify({ choices: [{ message: { content } }] }))
      })
    }, async endpoint => {
      const intake = createIntakeHandler(() => ({ key: 'test-only', endpoint, model: 'fixture', requestsPerMinute: 2 }))
      const first = await intake(request({ message: 'Van 2 is delayed for 30 minutes', context }))
      expect(await first.json()).toEqual({ status: 'confirm', change: { type: 'delay', vanId: 'van-2', minutes: 30 } })
      expect(observed?.model).toBe('fixture')
      const unknown = await intake(request({ message: 'unknown', context }))
      expect((await unknown.json()).status).toBe('clarify')
      expect((await intake(request({ message: 'too many', context }))).status).toBe(429)
      expect(n).toBe(2)
    })
  })

  it('times out on an unresponsive fake server and rejects malformed upstream JSON', async () => {
    await withServer(() => {}, async endpoint => {
      const intake = createIntakeHandler(() => ({ endpoint, key: 'test-only', model: 'fixture', timeoutMs: 35 }))
      expect((await intake(request({ message: 'timeout', context }))).status).toBe(504)
    })
    await withServer((_, reply) => reply.end('not JSON'), async endpoint => {
      const intake = createIntakeHandler(() => ({ endpoint, key: 'test-only', model: 'fixture' }))
      expect((await intake(request({ message: 'bad upstream', context }))).status).toBe(502)
    })
  })
})
