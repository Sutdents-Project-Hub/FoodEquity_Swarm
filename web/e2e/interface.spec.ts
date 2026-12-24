import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { join } from 'node:path'
import cases from '../bench/results/small-cases.json' with { type: 'json' }
import { capture, demo, onTimeGain, oneDecimal, wasteOf } from './demo'

const shots = process.env.FOODEQUITY_SHOTS
const languages = {
  en: {
    headline: 'Who is still waiting for a meal?', report: 'Simulate a setback', breakdown: 'Van 2 breaks down', replan: 'Replan delivery',
    compare: 'Compare the rules', select: 'Use this rule: Weighted shares', review: 'Review dispatch', approve: /^Approve the revised plan/, raise: /^Raise the limit to/,
    drive: 'Open driver view', delivered: 'Delivered', receipt: /meals delivered to/, results: 'Results', data: 'Open the data',
    lost: `${demo.unchanged} of ${demo.requested} people still waiting`, recovered: `${demo.saved} fewer people waiting`, switch: '切換為繁體中文',
  },
  zh: {
    headline: '今天誰還在等餐？', report: '模擬突發狀況', breakdown: '2 號車故障', replan: '重新規劃送餐',
    compare: '比較分配規則', select: '使用這項規則：加權分配', review: '審查送餐方案', approve: /^核准修正版/, raise: /^上限提高到/,
    drive: '開啟司機畫面', delivered: '確認送達', receipt: /已送達.*份餐點至/, results: '結果', data: '查看資料表',
    lost: `${demo.requested} 人中還有 ${demo.unchanged} 人等餐`, recovered: `少了 ${demo.saved} 人等餐`, switch: 'Switch to English',
  },
}

async function byKeyboard(page: Page, control: Locator) {
  await expect(control).toBeVisible()
  for (let step = 0; step < 100; step++) {
    if (await control.evaluate(element => element === document.activeElement)) {
      await page.keyboard.press('Enter')
      return
    }
    await page.keyboard.press('Tab')
  }
  throw new Error('Could not reach requested control by tabbing')
}

async function audit(page: Page, width: number, language: string, scene: string) {
  const audit = await new AxeBuilder({ page }).analyze()
  expect(audit.violations.map(violation => ({
    id: violation.id, nodes: violation.nodes.map(node => node.target),
  })), `${scene} · ${language} · ${width}px`).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  if (shots && width !== 768) await capture(page, join(shots, `${language}-${width}-${scene}.png`))
}

for (const width of [390, 768, 1440]) {
  for (const [language, labels] of Object.entries(languages)) {
    test(`audits the judge path in ${language} at ${width}px`, async ({ page }) => {
      test.setTimeout(90_000)
      const faults: string[] = []
      page.on('pageerror', error => faults.push(error.message))
      page.on('console', entry => { if (entry.type() === 'error') faults.push(entry.text()) })
      await page.setViewportSize({ width, height: width === 390 ? 844 : 960 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.goto('/')
      if (language === 'zh') await page.getByRole('button', { name: languages.en.switch }).click()
      await expect(page.getByRole('heading', { name: labels.headline })).toBeVisible()
      await expect(page.locator('.city-map')).toBeVisible()
      await audit(page, width, language, 'today')
      await page.getByRole('button', { name: labels.report, exact: true }).click()
      await audit(page, width, language, 'report')
      await page.getByRole('button', { name: labels.breakdown }).click()
      await expect(page.getByRole('heading', { name: labels.lost })).toBeVisible()
      await audit(page, width, language, 'breakdown')
      await page.getByRole('button', { name: labels.replan }).click()
      await expect(page.getByText(labels.recovered)).toBeVisible()
      await audit(page, width, language, 'replan')
      await page.getByRole('button', { name: labels.compare }).click()
      await expect(page.getByRole('button', { name: labels.select, exact: true })).toBeVisible()
      await expect(page.locator('.city-map')).toHaveCount(3)
      await audit(page, width, language, 'compare')
      await page.getByRole('button', { name: labels.select, exact: true }).click()
      await expect(page.getByRole('heading', { name: labels.review })).toBeVisible()
      await expect(page.getByRole('button', { name: labels.approve })).toBeVisible()
      await expect(page.locator('.review-effects .city-map')).toHaveCount(2)
      for (const figure of [demo.review.difference, demo.review.extraWaiting, demo.review.first.onTime, demo.review.over]) {
        await expect(page.locator('.review-effects')).toContainText(figure)
      }
      await audit(page, width, language, 'review')
      await page.getByRole('button', { name: labels.approve }).click()
      await page.getByRole('button', { name: labels.drive }).click()
      await expect(page.getByRole('button', { name: labels.delivered, exact: true })).toBeVisible()
      await audit(page, width, language, 'drive')
      const startingFill = await page.locator('.driver-map [data-site]').evaluateAll(sites =>
        sites.reduce((total, site) => total + Number(site.getAttribute('data-filled')), 0))
      await page.getByRole('button', { name: labels.delivered, exact: true }).click()
      await expect(page.getByRole('status').filter({ hasText: labels.receipt })).toBeVisible()
      expect(await page.locator('.driver-map [data-site]').evaluateAll(sites =>
        sites.reduce((total, site) => total + Number(site.getAttribute('data-filled')), 0))).toBeGreaterThan(startingFill)
      await audit(page, width, language, 'receipt')
      await page.getByRole('link', { name: labels.results, exact: true }).click()
      const topics = page.locator('.segmented button')
      await expect(topics).toHaveCount(6)
      for (let index = 0; index < 6; index++) {
        await topics.nth(index).click()
        // An open table stays open between questions that share it.
        if (!await page.getByRole('table').isVisible()) await page.getByText(labels.data, { exact: true }).click()
        await expect(page.getByRole('table')).toBeVisible()
        await audit(page, width, language, `results-${index + 1}`)
      }
      expect(faults).toEqual([])
    })
  }
}

test('completes the five steps using only the keyboard and restores progress', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto('/')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const started = Date.now()
  const labels = languages.en
  const press = (name: string | RegExp) => byKeyboard(page, page.getByRole('button', { name, exact: true }))
  await press(labels.report)
  await press(labels.breakdown)
  await expect(page.getByRole('heading', { name: labels.lost })).toBeVisible()
  await press(labels.replan)
  // The next step takes the focus, so Enter alone moves on.
  await expect(page.getByRole('button', { name: labels.compare })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/compare$/)
  await press(labels.select)
  await expect(page).toHaveURL(/\/review$/)
  await press(labels.approve)
  await press(labels.drive)
  await expect(page).toHaveURL(/\/drive\/van-\d$/)
  await press(labels.delivered)
  await expect(page.getByRole('status').filter({ hasText: labels.receipt })).toBeVisible()
  expect(Date.now() - started).toBeLessThan(60_000)
  await page.reload()
  await expect(page.getByRole('status').filter({ hasText: labels.receipt })).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('heading', { name: labels.review })).toBeVisible()
  await press(labels.switch)
  await expect(page.getByRole('heading', { name: languages.zh.review })).toBeVisible()
  await expect(page.getByRole('button', { name: languages.zh.drive })).toBeVisible()
})

async function openReview(page: Page, labels = languages.en) {
  for (const action of [labels.report, labels.breakdown, labels.replan, labels.compare, labels.select]) {
    await page.getByRole('button', { name: action, exact: true }).click()
  }
}

for (const [language, width] of [['en', 1440], ['zh', 390]] as const) {
  test(`shows the first draft, return, and result in ${language}`, async ({ page }) => {
    test.setTimeout(45_000)
    const labels = languages[language]
    await page.setViewportSize({ width, height: width === 390 ? 844 : 960 })
    await page.goto('/')
    if (language === 'zh') await page.getByRole('button', { name: languages.en.switch }).click()
    await openReview(page, labels)
    const card = page.locator('.handoff-card')
    const summary = page.locator('.review-summary')
    const save = async (scene: string) => {
      if (shots) await capture(page, join(shots, `${language}-${width}-review-${scene}.png`))
    }
    const { first, revised, over } = demo.review
    await expect(summary).toContainText(first.onTime)
    await expect(summary).not.toContainText(revised.onTime)
    await expect(page.getByRole('button', { name: labels.approve })).toHaveCount(0)
    await save('first')
    await expect(page.locator('.return-stamp')).toContainText(over)
    await expect(card).toHaveAttribute('style', /62.5%/)
    await save('returned')
    await expect(card).toHaveAttribute('style', /37.5%/)
    await expect(card).toHaveClass(/returned/)
    await expect(summary).toContainText(revised.onTime)
    const [approve, raise] = [labels.approve, labels.raise].map(name => page.getByRole('button', { name }))
    await expect(approve).toContainText(revised.waiting)
    await expect(approve).toContainText(revised.wasted)
    await expect(raise).toContainText(first.waiting)
    await expect(raise).toContainText(first.wasted)
    const [approveBox, raiseBox] = [await approve.boundingBox(), await raise.boundingBox()]
    expect(Math.abs(approveBox!.width - raiseBox!.width)).toBeLessThan(1)
    expect(Math.abs(approveBox!.height - raiseBox!.height)).toBeLessThan(1)
    await save('ready')
  })
}

test('raises the budget to the minimum cent and rechecks the first draft', async ({ page }) => {
  await page.goto('/')
  await openReview(page)
  await page.getByRole('button', { name: 'Skip to review result' }).click()
  await expect(page.locator('.review-budget-note')).toContainText('not a real food bank’s budget')
  await page.getByRole('button', { name: `Raise the limit to $${demo.review.raisedLimit}` }).click()
  await page.getByRole('button', { name: 'Skip to review result' }).click()
  await expect(page.locator('.review-summary')).toContainText(demo.review.first.onTime)
  await expect(page.locator('.review-budget-note')).not.toContainText('real food bank')
  await expect(page.getByRole('button', { name: 'Approve dispatch' })).toBeVisible()
  await expect(page.locator('.return-stamp')).toHaveCount(0)
})

test('starts with separated vans and fills plates during map playback', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  const vans = page.locator('.city-map [data-van]')
  await expect(vans).toHaveCount(4)
  const original = await vans.evaluateAll(items => items.map(item => item.getAttribute('transform')))
  expect(new Set(original).size).toBe(4)
  expect(await vans.evaluateAll(items => {
    const plates = [...document.querySelectorAll('.map-plate')].map(item => item.getBoundingClientRect())
    return items.some(van => {
      const parked = van.getBoundingClientRect()
      return plates.some(plate => parked.right > plate.left && parked.left < plate.right && parked.bottom > plate.top && parked.top < plate.bottom)
    })
  })).toBe(false)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.getByLabel('Van playback speed').selectOption('4')
  await page.getByRole('button', { name: 'Play vans' }).click()
  await expect.poll(() => vans.evaluateAll(items => items.map(item => item.getAttribute('transform')))).not.toEqual(original)
  await expect.poll(() => page.locator('.city-map [data-site]').evaluateAll(sites => sites.some(site => Number(site.getAttribute('data-filled')) > 0))).toBe(true)
})

test('opens deep links and recovers from an impossible budget', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/drive/van-2')
  await expect(page.getByRole('heading', { name: 'Waiting for dispatch approval' })).toBeVisible()
  await page.getByRole('button', { name: 'Open review' }).click()
  await page.getByText('Daily spending limit', { exact: false }).click()
  const budget = page.getByRole('slider', { name: 'Budget in Canadian dollars' })
  await budget.focus()
  await page.keyboard.press('Home')
  await page.getByRole('button', { name: 'Recheck plan' }).click()
  await expect(page.getByRole('heading', { name: 'This version did not pass' })).toBeVisible()
  await page.getByRole('button', { name: 'Remove limit' }).click()
  await page.getByRole('button', { name: 'Recheck plan' }).click()
  await expect(page.getByRole('button', { name: 'Approve dispatch' })).toBeVisible()
})

test('counts down with the vans and announces only the finished number', async ({ page }) => {
  await page.goto('/')
  const headline = page.locator('.headcount')
  const spoken = page.locator('.map-heading [role=status]')
  const shown = async () => Number((await headline.innerText()).replace(',', ''))
  const final = `${demo.before} of ${demo.requested} people still waiting`
  await expect(headline).toBeVisible()
  const early = await shown()
  expect(early).toBeGreaterThan(Number(demo.before))
  await expect(spoken).toHaveText('')
  await page.getByLabel('Van playback speed').selectOption('4')
  await expect.poll(shown).toBeLessThan(early)
  await expect(page.locator('.map-clock')).not.toContainText('Forecast')
  await expect(headline).toHaveText(demo.before, { timeout: 9_000 })
  await expect(spoken).toHaveText(final)
  await expect(page.locator('.map-clock')).toContainText('Forecast')
})

test('shows the finished forecast at once when motion is reduced', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await expect(page.locator('.headcount')).toHaveText(demo.before)
  await expect(page.getByRole('button', { name: 'Play vans' })).toHaveCount(0)
})

test('marks only the sites that changed and carries the same plan into Review', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await page.getByRole('button', { name: languages.en.report, exact: true }).click()
  await page.getByRole('button', { name: languages.en.breakdown, exact: true }).click()
  const [worse, better] = ['worse', 'better'].map(mark => page.locator(`.city-map [data-mark=${mark}]`))
  await expect(page.locator('.headcount')).toHaveText(demo.unchanged)
  await expect(worse).toHaveCount(demo.affected.worse)
  await expect(better).toHaveCount(0)
  await expect(page.getByText('Fewer waiting')).toHaveCount(0)
  await page.getByRole('button', { name: languages.en.replan }).click()
  await expect(page.getByText(languages.en.recovered)).toBeVisible()
  await expect(worse).toHaveCount(demo.recovered.worse)
  await expect(better).toHaveCount(demo.recovered.better)
  await expect(page.locator('.impact-totals dd')).toHaveText([demo.before, demo.unchanged, demo.replanned])
  await page.getByRole('link', { name: 'Review', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Which plan goes out?' })).toBeVisible()
  await expect(page.getByRole('button', { name: languages.en.raise })).toContainText(`${demo.replanned} people wait`)
  await expect(page.locator('.review-effects')).toContainText(`${demo.review.first.onTime} on time`)
})

test('names the differing sites A, B and C on the map and in the list, with a short list first on phones', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/compare')
  const cards = page.locator('.compare-card')
  await expect(cards).toHaveCount(3)
  for (const card of await cards.all()) {
    const listed = await card.locator('.site-tag').allInnerTexts()
    expect(listed).toEqual(['A', 'B', 'C'].slice(0, listed.length))
    await expect(card.locator('.map-tag text')).toHaveCount(listed.length)
    expect((await card.locator('.map-tag text').allTextContents()).sort()).toEqual(listed)
  }
  const glance = page.locator('.compare-glance')
  await expect(glance.getByRole('listitem')).toHaveCount(3)
  expect((await glance.boundingBox())!.y).toBeLessThan((await cards.first().boundingBox())!.y)
  expect(await glance.locator('b').allInnerTexts()).toEqual(await page.locator('.compare-count strong').allInnerTexts())
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(glance).toBeHidden()
  await page.getByRole('button', { name: 'See the 200-day averages' }).click()
  await expect(page).toHaveURL(/\/results$/)
  await expect(page.getByRole('heading', { name: 'Who does each rule reach?' })).toBeVisible()
})

test('toggles the income layer and opens an equivalent site detail by keyboard', async ({ page }) => {
  test.setTimeout(45_000)
  await page.goto('/')
  await expect(page.locator('.city-map')).toBeVisible()
  await byKeyboard(page, page.getByRole('button', { name: 'Low-income layer' }))
  await expect(page.getByText('Low-income share by neighbourhood (2020 income)')).toBeVisible()
  await byKeyboard(page, page.getByRole('button', { name: 'All 24 sites' }))
  await expect(page.locator('.site-row')).toHaveCount(24)
  const site = page.getByRole('button', { name: /Thistletown-Beaumond Heights/ })
  await byKeyboard(page, site)
  await expect(site).toHaveAttribute('aria-expanded', 'true')
  await expect(page.locator('.site-detail')).toContainText('covered')
})

test('confirms typed reports in both languages before applying them', async ({ page }) => {
  for (const language of ['en', 'zh'] as const) {
    await page.goto('/')
    const labels = languages[language]
    if (language === 'zh') await page.getByRole('button', { name: languages.en.switch }).click()
    await page.getByRole('button', { name: labels.report, exact: true }).click()
    await page.getByRole('textbox').fill(language === 'en' ? 'Van 2 broke down, 40 minutes' : '2 號車故障，需 40 分鐘修理')
    await page.getByRole('button', { name: language === 'en' ? 'Read message' : '讀取訊息' }).click()
    await expect(page.locator('.known-change')).toContainText(language === 'en' ? '40 min' : '40 分鐘')
    if (language === 'zh') {
      await page.getByRole('button', { name: '套用變更' }).click()
      await expect(page.getByRole('heading', { name: labels.breakdown })).toBeVisible()
    }
  }
})

test('reports gains and shortfalls with the same weight for every rule', async ({ page }) => {
  await page.goto('/results')
  const result = page.locator('.results-story')
  await expect(result.locator('article')).toHaveCount(3)
  await expect(result).toContainText('No clear difference from “Equal shares”')
  await page.getByRole('button', { name: 'Waiting', exact: true }).click()
  await expect(page.getByLabel('Sharing rule')).toHaveValue('welfare')
  const rules = ['equal', 'low-income', 'welfare'] as const
  for (const topic of ['Waiting', 'Waste']) {
    await page.getByRole('button', { name: topic, exact: true }).click()
    for (const rule of rules) {
      await page.getByLabel('Sharing rule').selectOption(rule)
      const [gain, gap] = await result.locator('.difference').all()
      await expect(gain).toContainText(oneDecimal(onTimeGain(rule, 'fixed')))
      await expect(gain).toHaveAttribute('data-tone', 'better')
      await expect(gap).toContainText(oneDecimal(-onTimeGain(rule, 'central')))
      await expect(gap).toHaveAttribute('data-tone', 'worse')
      if (topic === 'Waste') await expect(result.locator('.bar-row strong')).toHaveText(
        (['fixed', 'central', 'swarm'] as const).map(routing => oneDecimal(wasteOf(rule, routing))))
    }
    await expect(result).toContainText('A real dispatcher may move more stops by phone')
  }
  const gaps = rules.map(rule => -onTimeGain(rule, 'central'))
  await page.getByRole('button', { name: 'Waiting', exact: true }).click()
  await expect(result).toContainText(`${oneDecimal(Math.min(...gaps))} to ${oneDecimal(Math.max(...gaps))} more meals out on time`)
  await page.getByRole('button', { name: 'Best possible' }).click()
  for (const { sites, optimum, results } of cases) {
    const card = result.locator('article').filter({ hasText: `${sites} sites` })
    await expect(card.locator('.bar-row strong')).toHaveText([optimum.meals, ...(['fixed', 'central', 'swarm'] as const)
      .map(routing => results.find(entry => entry.routing === routing)!.meals)].map(String))
  }
})

if (shots) {
  test('captures the public social card from the delivery screen', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 630 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/')
    const labels = languages.en
    for (const action of [labels.report, labels.breakdown, labels.replan]) {
      await page.getByRole('button', { name: action, exact: true }).click()
    }
    await expect(page.getByText(labels.recovered)).toBeVisible()
    await expect(page.locator('.city-map .new-route').first()).toBeVisible()
    await page.screenshot({ path: join(shots, 'social-card.png') })
  })
}
