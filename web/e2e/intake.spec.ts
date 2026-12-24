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
      // One tap on an example fills the box and reads it.
      await page.getByRole('button', { name: zh ? /冷藏車掛了/ : /reefer on the second truck/ }).click()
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
  await page.getByRole('button', { name: 'The van is having trouble' }).click()
  await expect(page.locator('.intake-question')).toContainText('Which van is affected, and how long will it be out?')
  await expect(page.getByRole('textbox')).toHaveValue('The van is having trouble')
  await expect(page.getByRole('button', { name: 'Apply change' })).toHaveCount(0)
})

test('uses built-in rules honestly, including donation times and a concrete clarification', async ({ page }) => {
  await openIntake(page)
  await expect(page.locator('#intake-disclosure')).toHaveCount(0)
  await page.getByRole('textbox').fill('Donation of 150 meals, usable for 3 hours, ready in 15 minutes')
  await page.getByRole('button', { name: 'Read message' }).click()
  await expect(page.locator('.known-change')).toContainText('Ready in 15 min · usable for 180 min')
  await expect(page.locator('.known-change')).toContainText('Read by built-in rules')
  await page.getByRole('textbox').fill('Van late')
  await page.getByRole('button', { name: 'Read message' }).click()
  await expect(page.locator('.intake-question')).toContainText('Which van is it, and for how many minutes?')
})

test('asks only for what the built-in rules could not read, and lets people answer with one tap', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openIntake(page)
  const input = page.getByRole('textbox')
  const question = page.locator('.intake-question')
  const read = async (message: string) => { await input.fill(message); await input.press('Enter') }
  await read('Van 3 is late')
  await expect(question).toContainText('How many minutes late is Van 3?')
  await read('more guests at Milliken')
  await expect(question).toContainText('How many more guests are at Milliken?')
  await read('A van broke down for 40 minutes')
  await expect(question).toContainText('Which van broke down?')
  expect((await new AxeBuilder({ page }).analyze()).violations.map(violation => violation.id)).toEqual([])
  await question.getByRole('button', { name: 'Van 2' }).click()
  await expect(page.locator('.known-change')).toContainText('Van 2 breaks down · 40 min')
  await expect(page.locator('.impact')).toHaveCount(0)
  await page.getByRole('button', { name: 'Apply change' }).click()
  await expect(page.getByRole('heading', { name: 'Van 2 breaks down' })).toBeVisible()
})

test('gives a card only when the whole sentence is clear, and names the answers it offers', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openIntake(page)
  const input = page.getByRole('textbox')
  const question = page.locator('.intake-question')
  const card = page.locator('.known-change')
  const read = async (message: string) => { await input.fill(message); await input.press('Enter') }
  await read('Van 2 broke down and is not coming back today')
  await expect(card).toContainText('Van 2 breaks down · rest of the day')
  await read('Site 3 has 1,200 more people')
  await expect(card).toContainText('1,200 additional requests')
  await read('The radio in van 4 is broken')
  await expect(question).toContainText('Does this keep Van 4 off the road')
  await expect(card).toHaveCount(0)
  await read('Van 1 broke down, van 2 is 40 minutes late')
  await expect(question.getByRole('button', { name: 'Van 1 breaks down' })).toBeVisible()
  expect((await new AxeBuilder({ page }).analyze()).violations.map(violation => violation.id)).toEqual([])
  await question.getByRole('button', { name: 'Van 2 runs late · 40 minutes' }).click()
  await expect(card).toContainText('Van 2 runs late · 40 min')
  await expect(card).not.toContainText('Approximate')
  await read('Van 3 is probably 17 minutes late')
  await question.getByRole('button', { name: 'Yes, 17 minutes' }).click()
  await expect(card).toContainText('Approximate')
})

test('asks in Chinese and offers both numbers when a report names two', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 960 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openIntake(page, true)
  await page.getByRole('textbox').fill('二號車遲到兩三分鐘')
  await page.getByRole('textbox').press('Enter')
  const question = page.locator('.intake-question')
  await expect(question).toContainText('2 號車會晚幾分鐘')
  await expect(question.getByRole('button', { name: '2 分鐘' })).toBeVisible()
  expect((await new AxeBuilder({ page }).analyze()).violations.map(violation => violation.id)).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await question.getByRole('button', { name: '3 分鐘' }).click()
  await expect(page.locator('.known-change')).toContainText('2 號車延誤 · 3 分鐘')
})

test('falls back on timeout and discards canceled or edited responses', async ({ page }) => {
  await openIntake(page, false, true)
  const input = page.getByRole('textbox')
  const check = page.getByRole('button', { name: 'Read message' })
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
