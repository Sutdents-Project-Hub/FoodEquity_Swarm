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
    'Van 2 broke down and is not coming back today', "Van 2 died, it won't be back today", 'Truck two is toast, not back today',
    "Van 2 won't move and isn't going to be available", 'Van 2 is not moving', 'Van 2 is out of service, no longer drivable',
    '二號車拋錨了，今天回不來', '2號車壞了，沒辦法出車', '2 號車故障，今天不會回來',
  ])('hears that the van is out for the day in %s', message => {
    expect(parseIntake(message, context)).toEqual({ status: 'confirm', change: { type: 'breakdown', vanId: 'van-2' } })
  })

  it.each([
    "Van 2 isn't 20 minutes late", 'Van 2 was never 20 minutes late', "Site 3 doesn't have 25 more people", 'Van 2 has not broken down',
    '2號車沒遲到二十分鐘', '2號車沒故障', '2 號車不會延誤 20 分鐘', '不是2號車故障',
  ])('does not take a denial as a report in %s', message => {
    const reading = parseIntake(message, context)
    expect(reading.status === 'clarify' && reading.question).toMatch(/did not happen|沒有發生/)
    expect(reading.choices).toBeUndefined()
  })

  it.each([
    "Van 2 broke down but it's fixed now", 'Van 2 was 20 minutes late, running again', '2號車故障，已經修好了', '通往站點3的道路封閉30分鐘，解除了',
  ])('asks what is still affected when the report is over: %s', message => {
    const reading = parseIntake(message, context)
    expect(reading.status === 'clarify' && reading.question).toMatch(/already over|已經解決/)
  })

  it('still reads a repair that has not happened yet', () => {
    expect(parseIntake('Van 2 broke down, it will be fixed in 40 minutes', context))
      .toEqual({ status: 'confirm', change: { type: 'breakdown', vanId: 'van-2', minutes: 40 } })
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

  it.each([
    ['Van late', /Which van .* how many minutes/], ['Van 2 is late', /How many minutes late is Van 2/],
    ['A van is 20 minutes late', /^Which van is late/], ['Van 4 late for 60 minutes', /no Van 4 today/],
    ['Van 2 is late 20 to 40 minutes', /How many minutes late is Van 2/], ['The van is having trouble', /Which van .* late or broken down/],
    ['Van 2 is acting up', /Van 2\? Is it late or broken down/], ['Site 3 has more people', /How many more guests are at Weston-Pelham Park/],
    ['25 more people showed up', /Which site has 25 more guests/], ['Road closed at Weston-Pelham Park', /How many minutes will the road to Weston-Pelham Park/],
    ['Donation 90 meals', /when they will be ready and how long they stay usable/],
    ['Donation, ready in 30 minutes, usable for 2 hours', /tell us how many meals there are\.$/],
    ['車子好像有狀況', /哪一輛車.*延誤還是故障/], ['3 號車延誤', /3 號車會晚幾分鐘/], ['捐了一百份餐', /何時可以取餐、取餐後可以放多久/],
    ['人變多了', /哪一站.*多了幾人/],
  ])('asks for the missing item in %s', (message, question) => {
    const reading = parseIntake(message, context)
    expect(reading.status === 'clarify' && reading.question).toMatch(question)
  })

  it.each([
    ['reefer on the second truck just died, guy says maybe forty minutes', /Will Van 2 be out for 40 minutes/],
    ['冷藏車掛了，第二台，修好大概要四十分', /2 號車要修 40 分鐘，對嗎/],
  ])('reads a casual report but checks the estimate: %s', (message, question) => {
    const reading = parseIntake(message, context)
    expect(reading.status === 'clarify' && reading.question).toMatch(question)
    expect(reading.choices).toEqual([{ type: 'breakdown', vanId: 'van-2', minutes: 40 }])
  })

  it('offers only today’s vans when everything but the van is known', () => {
    expect(parseIntake('A van is 20 minutes late', context).choices).toEqual([
      { type: 'delay', vanId: 'van-2', minutes: 20 }, { type: 'delay', vanId: 'van-3', minutes: 20 }])
    expect(parseIntake('Van late', context).choices).toBeUndefined()
  })
})


const request = (value: unknown, method = 'POST', extra?: HeadersInit) => new Request('http://localhost/api/intake', {
  method, headers: { 'content-type': 'application/json', ...extra },
  body: method === 'POST' ? JSON.stringify(value) : undefined,
})
const report = { message: 'Van 2 is delayed for 30 minutes', context }
const fields = { type: 'delay', vanId: 'van-2', siteId: null, minutes: 30, added: null, meals: null, readyIn: null, usableFor: null }
const output = (value: unknown) => ({
  status: 'completed', output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] }],
  usage: { input_tokens: 10, output_tokens: 20 },
})
const valid = output({ status: 'confirm', change: fields, question: null, approximate: false })

describe('optional model intake', () => {
  it('advertises disabled intake and only counts valid same-origin requests', async () => {
    let calls = 0
    const upstream: typeof fetch = async () => { calls++; return Response.json(valid) }
    const disabled = createIntakeHandler(() => ({}), upstream)
    expect(await (await disabled(request({}, 'GET'))).json()).toEqual({ enabled: false })
    expect((await disabled(request(report))).status).toBe(503)
    expect((await disabled(request({}, 'OPTIONS'))).status).toBe(405)
    const active = createIntakeHandler(() => ({ key: 'fixture', requestsPerMinute: 1 }), upstream)
    expect((await active(request(report, 'POST', { origin: 'https://foreign.example' }))).status).toBe(403)
    expect((await active(request({ ...report, message: 'z'.repeat(501) }))).status).toBe(400)
    expect((await active(request({ message: 'z'.repeat(193_000) }))).status).toBe(413)
    expect((await active(new Request('http://localhost/api/intake', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{',
    }))).status).toBe(400)
    const maxContext = { ...context, sites: Array.from({ length: 158 }, (_, i) => ({ id: `site-${i}`.padEnd(64, 'a'), name: '\x01'.repeat(180) })) }
    expect((await active(request({ ...report, context: maxContext }))).status).toBe(200)
    expect((await active(request(report))).status).toBe(429)
    expect(calls).toBe(1)
  })

  it('uses Responses, keeps storage disabled and sends only the allowed context', async () => {
    const upstream: typeof fetch = async (url, init) => {
      expect(url).toBe('https://api.openai.com/v1/responses')
      const payload = JSON.parse(String(init?.body))
      expect(payload).toMatchObject({ model: 'gpt-6-luna', store: false, reasoning: { effort: 'low' },
        text: { format: { type: 'json_schema', strict: true, schema: { type: 'object', additionalProperties: false } } } })
      expect(payload.temperature).toBeUndefined()
      expect(JSON.parse(payload.input)).toEqual(report)
      return Response.json(valid)
    }
    const active = createIntakeHandler(() => ({ key: 'fixture' }), upstream)
    expect(await (await active(request(report))).json()).toEqual({
      result: { status: 'confirm', change: { type: 'delay', vanId: 'van-2', minutes: 30 } },
      approximate: false, model: 'gpt-6-luna', usage: { input_tokens: 10, output_tokens: 20 },
    })
  })

  it.each([
    { status: 'incomplete', output: [] },
    { status: 'completed', output: [{ type: 'message', content: [{ type: 'refusal', refusal: 'refused' }] }] },
    output({ status: 'confirm', change: { ...fields, vanId: 'van-99' }, question: null, approximate: false }),
    output({ status: 'confirm', change: { ...fields, minutes: 31 }, question: null, approximate: false }),
    output({ malformed: true }),
  ])('rejects an unusable upstream extraction %#', async body => {
    const handler = createIntakeHandler(() => ({ key: 'fixture' }), async () => Response.json(body))
    expect((await handler(request(report))).status).toBe(502)
  })

  it('handles rate limits, malformed provider JSON, and timeout', async () => {
    const settings = () => ({ key: 'fixture', timeoutMs: 20 })
    expect((await createIntakeHandler(settings, async () => new Response(null, { status: 429 }))(request(report))).status).toBe(429)
    expect((await createIntakeHandler(settings, async () => new Response('invalid'))(request(report))).status).toBe(502)
    const stalled: typeof fetch = (_input, init) => new Promise((_, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
    })
    expect((await createIntakeHandler(settings, stalled)(request(report))).status).toBe(504)
  })
})
