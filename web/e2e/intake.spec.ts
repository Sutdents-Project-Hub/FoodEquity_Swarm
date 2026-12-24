import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

async function openIntake(page: Page, zh = false, model = false) {
  if (model) await page.route('**/api/intake', route => route.continue({
    headers: { ...route.request().headers(), 'x-intake-fixture': 'enabled' },
  }))
  await page.goto('/')
  if (zh) await page.getByRole('button', { name: '切換為繁體中文' }).click()
  await page.getByRole('button', { name: zh ? '模擬突發狀況' : 'Simulate a setback', exact: true }).click()
  await page.getByText(zh ? '描述其他狀況' : 'Describe a different change', { exact: true }).click()
  if (model) await expect(page.locator('#intake-disclosure')).toBeVisible()
}

for (const width of [390, 1440]) {
  for (const zh of [false, true]) {
    test(`shows a confirmed model report and preserves CSP at ${width}px (${zh ? 'zh' : 'en'})`, async ({ page }) => {
      await page.setViewportSize({ width, height: 960 })
      await page.addInitScript(() => {
        const violations: string[] = []
        Object.assign(window, { violations })
        addEventListener('securitypolicyviolation', event => violations.push(event.violatedDirective))
      })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await openIntake(page, zh, true)
      await page.getByRole('button', { name: zh ? '口語中文' : 'Casual English' }).click()
      await page.getByRole('button', { name: zh ? '確認訊息內容' : 'Check message' }).click()
      await expect(page.locator('.known-change')).toContainText(zh ? '由 GPT-6 Luna 讀取' : 'Read by GPT-6 Luna')
      await expect(page.locator('.known-change')).toContainText(zh ? '40 分鐘' : '40 min')
      await expect(page.locator('.known-change')).toContainText(zh ? '估計值' : 'Approximate')
      const initial = await page.locator('#map-title').innerText()
      expect((await new AxeBuilder({ page }).analyze()).violations.map(violation => violation.id)).toEqual([])
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await page.getByRole('button', { name: zh ? '套用變更' : 'Apply change' }).click()
      await expect(page.locator('#map-title')).not.toHaveText(initial)
      await page.getByRole('link', { name: zh ? '結果' : 'Results', exact: true }).click()
      await expect(page.locator('.results-story')).toBeVisible()
      expect(await page.evaluate(() => Reflect.get(window, 'violations'))).toEqual([])
    })
  }
}

test('asks a specific model question and keeps the original report', async ({ page }) => {
  await openIntake(page, false, true)
  await page.getByRole('button', { name: 'Missing details' }).click()
  await page.getByRole('button', { name: 'Check message' }).click()
  await expect(page.locator('.intake-question')).toContainText('Which van is affected, and how long will it be out?')
  await expect(page.getByRole('textbox')).toHaveValue('The van is having trouble')
  await expect(page.getByRole('button', { name: 'Apply change' })).toHaveCount(0)
})

test('uses built-in rules honestly, including donation times and a concrete clarification', async ({ page }) => {
  await openIntake(page)
  await expect(page.locator('#intake-disclosure')).toHaveCount(0)
  await page.getByRole('textbox').fill('Donation of 150 meals, usable for 3 hours, ready in 15 minutes')
  await page.getByRole('button', { name: 'Check message' }).click()
  await expect(page.locator('.known-change')).toContainText('Ready in 15 min · usable for 180 min')
  await expect(page.locator('.known-change')).toContainText('Read by built-in rules')
  await page.getByRole('textbox').fill('Van late')
  await page.getByRole('button', { name: 'Check message' }).click()
  await expect(page.locator('.intake-question')).toContainText('Which van is affected, and for how many minutes?')
})

test('falls back on timeout and discards canceled or edited responses', async ({ page }) => {
  await openIntake(page, false, true)
  const input = page.getByRole('textbox')
  const check = page.getByRole('button', { name: 'Check message' })
  await input.fill('Van 2 broke down, 40 minutes')
  await check.click()
  await expect(page.getByRole('button', { name: 'Cancel reading' })).toBeVisible()
  await expect(page.locator('.known-change')).toContainText('Read by built-in rules')
  await check.click()
  await page.getByRole('button', { name: 'Cancel reading' }).click()
  await expect(page.locator('.known-change')).toHaveCount(0)
  await check.click()
  await input.fill('Another report')
  await expect(page.locator('.known-change')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Cancel reading' })).toHaveCount(0)
})
