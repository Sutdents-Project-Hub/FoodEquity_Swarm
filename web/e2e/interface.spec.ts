import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { join } from 'node:path'

const shots = process.env.FOODEQUITY_SHOTS
const languages = {
  en: {
    headline: 'Food rescue in Toronto', report: 'Simulate a setback', breakdown: 'Van 2 breaks down', replan: 'Replan delivery',
    compare: 'Compare the rules', select: 'Use this rule: Greatest benefit', review: 'Review dispatch', approve: 'Approve revised dispatch',
    drive: 'Open driver view', delivered: 'Delivered', receipt: /meals delivered to/, results: 'Results', data: 'Open the data',
    lost: /915 people still waiting/, recovered: /483 fewer people waiting/, return: /175[.,]44/, switch: '切換為繁體中文',
  },
  zh: {
    headline: '多倫多餐食救援', report: '模擬突發狀況', breakdown: '2 號車故障', replan: '重新規劃送餐',
    compare: '比較分配規則', select: '使用這項規則：優先照顧最需要的人', review: '審查送餐方案', approve: '核准修正版',
    drive: '開啟司機畫面', delivered: '確認送達', receipt: /已送達.*份餐點至/, results: '結果', data: '查看資料表',
    lost: /還有 915 人等餐/, recovered: /少了 483 人等餐/, return: /175[.,]44/, switch: 'Switch to English',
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
  if (shots && width !== 768) await page.screenshot({ path: join(shots, `${language}-${width}-${scene}.png`), fullPage: true, animations: 'disabled' })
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
      await expect(page.locator('.review-effects')).toContainText('176.67')
      await expect(page.locator('.review-effects')).toContainText('313')
      await expect(page.locator('.review-effects')).toContainText('1,718')
      await expect(page.locator('.review-effects')).toContainText(labels.return)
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
      await page.getByText(labels.data, { exact: true }).click()
      await expect(page.getByRole('table')).toBeVisible()
      await audit(page, width, language, 'results')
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
  const press = (name: string) => byKeyboard(page, page.getByRole('button', { name, exact: true }))
  await press(labels.report)
  await press(labels.breakdown)
  await expect(page.getByRole('heading', { name: labels.lost })).toBeVisible()
  await press(labels.replan)
  await press(labels.compare)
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
      if (shots) await page.screenshot({ path: join(shots, `${language}-${width}-review-${scene}.png`), fullPage: true, animations: 'disabled' })
    }
    await expect(summary).toContainText('1,718')
    await expect(summary).not.toContainText('1,405')
    await expect(page.getByRole('button', { name: labels.approve })).toHaveCount(0)
    await save('first')
    await expect(page.locator('.return-stamp')).toContainText(labels.return)
    await expect(card).toHaveAttribute('style', /62.5%/)
    await save('returned')
    await expect(card).toHaveAttribute('style', /37.5%/)
    await expect(card).toHaveClass(/returned/)
    await expect(summary).toContainText('1,405')
    await expect(page.getByRole('button', { name: labels.approve })).toBeVisible()
    await save('ready')
  })
}

test('raises the budget to the minimum cent and rechecks the first draft', async ({ page }) => {
  await page.goto('/')
  await openReview(page)
  await page.getByRole('button', { name: 'Skip to review result' }).click()
  await expect(page.locator('.review-summary')).toContainText('1,405')
  await page.getByRole('button', { name: /Raise limit to \$625\.45/ }).click()
  await page.getByRole('button', { name: 'Skip to review result' }).click()
  await expect(page.locator('.review-summary')).toContainText('1,718')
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
  await expect(page.getByRole('heading', { name: 'The plan needs changes' })).toBeVisible()
  await page.getByRole('button', { name: 'Remove limit' }).click()
  await page.getByRole('button', { name: 'Recheck plan' }).click()
  await expect(page.getByRole('button', { name: 'Approve dispatch' })).toBeVisible()
})

test('toggles the income layer and opens an equivalent site detail by keyboard', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.city-map')).toBeVisible()
  await byKeyboard(page, page.getByRole('button', { name: 'Low-income layer' }))
  await expect(page.getByText('Low-income share by neighbourhood')).toBeVisible()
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
    await page.getByText(language === 'en' ? 'Describe a different change' : '描述其他狀況', { exact: true }).click()
    await page.getByRole('textbox').fill(language === 'en' ? 'Van 2 broke down, 40 minutes' : '2 號車故障，需 40 分鐘修理')
    await page.getByRole('button', { name: language === 'en' ? 'Check message' : '確認訊息內容' }).click()
    await expect(page.locator('.known-change')).toContainText(language === 'en' ? '40 min' : '40 分鐘')
    if (language === 'zh') {
      await page.getByRole('button', { name: '套用變更' }).click()
      await expect(page.getByRole('heading', { name: labels.breakdown })).toBeVisible()
    }
  }
})

test('reports the gain from replanning and the shortfall against central routing for every rule', async ({ page }) => {
  await page.goto('/results')
  const result = page.locator('.results-story')
  for (const [rule, gain, gap] of [['equal', '66.3', '14.1'], ['low-income', '65.7', '10.6'], ['welfare', '115.2', '10.1']]) {
    await page.getByLabel('Sharing rule').selectOption(rule)
    await expect(result).toContainText(`+${gain}`)
    await expect(result).toContainText(`${gap} fewer meals per day`)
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
