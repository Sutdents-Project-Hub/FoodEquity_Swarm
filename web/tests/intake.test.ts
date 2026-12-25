import { describe, expect, it } from 'vitest'
import { context as checkContext, readerHash, score, tunedSentences } from '../scripts/intake-check'
import results from '../bench/results/intake-reading.json' with { type: 'json' }
import { parseIntake } from '../src/engine'
import type { Disruption } from '../src/engine'
import { matchesMessage, supportedChanges } from '../src/engine/intake'
import { amounts, markUp, normalize } from '../src/engine/intake-numbers'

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

  it('gives the full-day card for the sentence in the video', () => {
    expect(parseIntake('Van 2 broke down and is not coming back today', context))
      .toEqual({ status: 'confirm', change: { type: 'breakdown', vanId: 'van-2' } })
  })

  it.each<[string, RegExp, Disruption[] | undefined]>([
    ['Van 2 is late 20 to 40 minutes', /How many minutes late/, [{ type: 'delay', vanId: 'van-2', minutes: 20 }, { type: 'delay', vanId: 'van-2', minutes: 40 }]],
    ['Van 2 broke down for the rest of the day, 40 minutes', /40 minutes or for the rest of the day/,
      [{ type: 'breakdown', vanId: 'van-2', minutes: 40 }, { type: 'breakdown', vanId: 'van-2' }]],
    ['Van 2 broke down, Van 3 is 20 minutes late', /one change at a time/, [{ type: 'breakdown', vanId: 'van-2' }, { type: 'delay', vanId: 'van-3', minutes: 20 }]],
    ['3 號車延誤 20 分鐘，不對，是 2 號', /到底是哪一輛車延誤/, [{ type: 'delay', vanId: 'van-2', minutes: 20 }, { type: 'delay', vanId: 'van-3', minutes: 20 }]],
    ['The radio in van 2 is broken', /keep Van 2 off the road/, [{ type: 'breakdown', vanId: 'van-2' }]],
    ['If van 2 breaks down, call me', /Is it confirmed/, [{ type: 'breakdown', vanId: 'van-2' }]],
    ['二號車昨天故障', /現在仍然是 2 號車/, [{ type: 'breakdown', vanId: 'van-2' }]],
    ['Van 2 broke down, tow truck arrives in 20 minutes', /How many minutes will Van 2 be out/, [{ type: 'breakdown', vanId: 'van-2' }]],
    ['Van 2 broke down next to a purple elephant', /Could not read “next purple elephant”/, [{ type: 'breakdown', vanId: 'van-2' }]],
    ['站點3現在有六十人', /比預定多了幾人/, undefined],
    ['Donate 40 meals, ready in 20 minutes, expires in 30 minutes', /from now, or 30 minutes after pickup/,
      [{ type: 'donation', meals: 40, readyIn: 20, usableFor: 10 }, { type: 'donation', meals: 40, readyIn: 20, usableFor: 30 }]],
    ['<script>alert(1)</script> Van 2 broke down', /code or an order and was ignored/, [{ type: 'breakdown', vanId: 'van-2' }]],
  ])('asks about the one unclear part and offers the answers: %s', (message, question, choices) => {
    const reading = parseIntake(message, context)
    expect(reading.status === 'clarify' && reading.question).toMatch(question)
    expect(reading.choices).toEqual(choices)
  })

  it('answers in the language of the report, within the length the interface accepts', () => {
    for (const { text } of tunedSentences()) {
      const reading = parseIntake(text, context)
      if (reading.status === 'confirm') continue
      expect(/\p{Script=Han}/u.test(reading.question.replace(/「.*」/u, ''))).toBe(/\p{Script=Han}/u.test(text))
      expect(reading.question.length).toBeLessThan(250)
    }
  })
})

describe('numbers in a report', () => {
  it.each<[string, number[]]>([
    ['1,200', [1200]], ['12,000', [12000]], ['1,20', []], ['forty-five', [45]], ['one hundred and five', [105]], ['two thousand', [2000]], ['twenty thirty', []],
    ['一百二十', [120]], ['一百五', [150]], ['一百零五', [105]], ['一千二', [1200]], ['一萬二', [12000]], ['3百', [300]], ['1.2萬', [12000]], ['二〇', [20]], ['廿五', [25]],
    ['兩三', [2, 3]], ['二三十', [20, 30]], ['三、四十', [30, 40]], ['十五六', [15, 16]],
  ])('reads %s', (text, value) => expect(amounts(text)).toEqual(value))

  it.each<[string, number[]]>([
    ['half an hour', [30]], ['1½ hours', [90]], ['an hour and a half', [90]], ['three quarters of an hour', [45]], ['1 hour and 10 minutes', [70]], ['1h10', [70]],
    ['半小時', [30]], ['一個半小時', [90]], ['兩小時半', [150]], ['一點五小時', [90]], ['1小時10分', [70]], ['三刻鐘', [45]], ['２０分钟', [20]],
    ['20 to 30 minutes', [20, 30]], ['兩三分鐘', [2, 3]], ['十幾分鐘', []], ['a few minutes', []], ['一個多小時', []], ['2.5 minutes', []],
    ['⅓ hour', [20]], ['⅔ of an hour', [40]], ['¼ hour', [15]], ['1⅓ hours', [80]], ['1 ⅓ hours', [80]], ['１⅓小時', [80]], ['⅓小時', [20]], ['1/3 hour', [20]], ['1⁄3 of an hour', [20]],
    ['a third of an hour', [20]], ['two thirds of an hour', [40]], ['half of an hour', [30]], ['三分之一小時', [20]], ['三分之二個小時', [40]], ['⅛ hour', []], ['⅐ hour', []],
    ['a minute', [1]], ['one minute', [1]], ['一分鐘', [1]], ['another minute', [1]],
    ['20 minutes plus 20 minutes', [40]], ['20 minutes + 15 minutes', [35]], ['an hour plus 10 minutes', [70]], ['20 minutes plus another 20 minutes', [40]], ['0.5 of an hour', [30]],
    ['二十分鐘加二十分鐘', [40]], ['二十分鐘再加十分鐘', [30]], ['20 minutes plus 20 minutes plus 5 minutes', [45]],
  ])('reads %s as minutes', (text, values) => expect(markUp(text, []).items).toMatchObject([{ mark: 'T', values }]))

  it.each(['the better part of an hour', 'most of an hour', '20% of an hour', '20 minutes plus a few minutes', '20 to 30 minutes plus 10 minutes'])('asks about %s, which is not one number', text => {
    expect(parseIntake(`Van 2 broke down for ${text}`, context).status).toBe('clarify')
  })

  it('asks whether the same time twice is one time or their sum', () => {
    expect(parseIntake('Van 2 is late 20 minutes, then 20 minutes', context)).toMatchObject({ status: 'clarify', choices: [{ minutes: 20 }, { minutes: 40 }] })
    expect(parseIntake('Van 2 broke down, 20 minutes plus 20 minutes', context)).toEqual({ status: 'confirm', change: { type: 'breakdown', vanId: 'van-2', minutes: 40 } })
  })

  it('keeps full-width commas between digits only when they group thousands', () => {
    expect(normalize('站點３，２０人')).toBe('站點3, 20人')
    expect(normalize('１，２００人')).toBe('1,200人')
  })
})

describe('recorded reading check', () => {
  it('never proposes a wrong change for a sentence the rules were written with', () => {
    const { misses, ...tally } = score(tunedSentences())
    expect(misses.filter(miss => miss.outcome === 'wrongAndApplicable')).toEqual([])
    expect(tally.sentences).toBeGreaterThanOrEqual(180)
    expect(tally.correct / tally.sentences).toBeGreaterThan(0.95)
  })

  it('asks as soon as one word in a clear report is unknown', () => {
    const clear = tunedSentences().filter(({ expect }) => expect !== 'ask').map(({ text }) => text)
    for (const text of clear) {
      expect(parseIntake(`${text} zebra`, checkContext).status, text).toBe('clarify')
      expect(parseIntake(`斑馬${text}`, checkContext).status, text).toBe('clarify')
    }
  })

  it('makes the server agree with the clear reports and refuse a changed number, van or site', () => {
    for (const { text, expect: change } of tunedSentences()) {
      if (change === 'ask' || parseIntake(text, checkContext).status !== 'confirm') continue
      expect(matchesMessage(text, change, checkContext), text).toBe(true)
      const altered: Disruption[] = [
        ...'vanId' in change ? [{ ...change, vanId: change.vanId === 'van-1' ? 'van-2' : 'van-1' }] : [],
        ...'siteId' in change ? [{ ...change, siteId: change.siteId === 'site-1' ? 'site-2' : 'site-1' }] : [],
        ...'minutes' in change && change.minutes ? [{ ...change, minutes: change.minutes + 1 }] : [],
        ...change.type === 'surge' ? [{ ...change, added: change.added + 1 }] : [],
        ...change.type === 'donation' ? [{ ...change, meals: change.meals + 1 }, { ...change, readyIn: change.readyIn + 1 }, { ...change, usableFor: change.usableFor + 1 }] : [],
      ]
      for (const other of altered) expect(matchesMessage(text, other, checkContext), `${text} ${JSON.stringify(other)}`).toBe(false)
    }
  })

  it('records the rules that are in the repository', () => {
    expect(results.reader, 'Run pnpm intake:check').toBe(readerHash())
    expect(results.heldOut.firstRun.sentences).toBeGreaterThanOrEqual(40)
  })
})

describe('changes a message can support', () => {
  const breakdown = (minutes?: number): Disruption => ({ type: 'breakdown', vanId: 'van-2', ...(minutes ? { minutes } : {}) })
  it.each<[string, Disruption]>([
    ['The second truck gave up the ghost, guy reckons forty minutes', breakdown(40)],
    ['Van 2 is a write-off for the next half hour', breakdown(30)],
    ['站點3多了1,200人', { type: 'surge', siteId: 'site-3', added: 1200 }],
    ['Donating 150 trays of meals, 150 meals in all, ready in 15 minutes, good for 3 hours', { type: 'donation', meals: 150, readyIn: 15, usableFor: 180 }],
  ])('accepts words the rules do not know when every value is in the message: %s', (message, change) => {
    expect(matchesMessage(message, change, context)).toBe(true)
  })

  it.each<[string, Disruption]>([
    ['站點3多了1,200人', { type: 'surge', siteId: 'site-3', added: 200 }],
    ['Van 2 broke down for half an hour', breakdown()],
    ['Van 2 broke down, tow truck arrives in 20 minutes', breakdown(20)],
    ['Van 2 broke down, tow truck arrives in 20 minutes', breakdown()],
    ['Van 2 has not broken down', breakdown()],
    ['Van 2 broke down yesterday', breakdown()],
    ['The radio in van 2 is broken', breakdown()],
    ['The van broke down', breakdown()],
    ['Van 3 broke down', breakdown()],
    ['Van 2 is 20 to 40 minutes late', { type: 'delay', vanId: 'van-2', minutes: 20 }],
    ['Van 2 is 40 minutes late', breakdown(40)],
    ['Site 3 has 60 people in total', { type: 'surge', siteId: 'site-3', added: 60 }],
    ['Donate 40 meals, ready in 20 minutes, expires in 30 minutes', { type: 'donation', meals: 40, readyIn: 20, usableFor: 30 }],
  ])('rejects %s read as %o', (message, change) => {
    expect(matchesMessage(message, change, context)).toBe(false)
  })

  it('finds at most one change of each kind', () => {
    for (const { text } of tunedSentences()) {
      const changes = supportedChanges(text, checkContext)
      expect(new Set(changes.map(change => change.type)).size, text).toBe(changes.length)
    }
  })
})

describe('a breakdown that has not happened', () => {
  it.each([
    '二號車就要沒電了', '二號車就要拋錨了', '二號車又要壞了', '二號車要爆胎了', '二號車快要拋錨了', '二號車會壞掉', '二號車會拋錨', '二號車要掛了', '二號車引擎要壞了，要修30分鐘',
    '二號車即將拋錨', 'Van 2 is about to break down', 'Van 2 almost broke down for 30 minutes', 'Van 2 nearly died',
  ])('is a question: %s', message => {
    expect(parseIntake(message, checkContext).status).toBe('clarify')
  })

  it.each([
    ['二號車沒電了', undefined], ['二號車又壞了', undefined], ['二號車拋錨了，要修30分鐘', 30], ['二號車爆胎，要30分鐘', 30], ['二號車故障，要停30分鐘', 30], ['Van 2 is dead', undefined],
  ])('does not cast doubt on one that has: %s', (message, minutes) => {
    expect(parseIntake(message, checkContext)).toEqual({ status: 'confirm', change: { type: 'breakdown', vanId: 'van-2', ...(minutes ? { minutes } : {}) } })
  })
})

it('asks when a fraction has two readings, and writes one minute as one minute', () => {
  expect(parseIntake('二號車會晚三分之一、二小時', checkContext).status).toBe('clarify')
  expect(parseIntake('二號車會晚三分之一小時', checkContext)).toMatchObject({ status: 'confirm', change: { minutes: 20 } })
  expect(parseIntake('Van 2 is maybe 1 minute late', checkContext)).toMatchObject({ status: 'clarify', question: 'Is Van 2 1 minute late?' })
})
