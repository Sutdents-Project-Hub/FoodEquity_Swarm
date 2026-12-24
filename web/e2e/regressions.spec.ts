import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { demo, secondDayRequests } from './demo'

const key = 'foodequity-session-v1'

async function breakVan(page: Page) {
  await page.getByRole('button', { name: 'Simulate a setback', exact: true }).click()
  await page.getByRole('button', { name: 'Van 2 breaks down', exact: true }).click()
  await expect(page.getByRole('heading', { name: `${demo.unchanged} of ${demo.requested} people still waiting` })).toBeVisible()
}

async function openReview(page: Page) {
  await breakVan(page)
  await page.getByRole('button', { name: 'Replan delivery' }).click()
  await page.getByRole('button', { name: 'Compare the rules' }).click()
  await page.getByRole('button', { name: 'Use this rule: Weighted shares' }).click()
}

test('includes carried-over requests in day two plate and detail counts', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Close the day' }).click()
  await page.getByRole('button', { name: 'Start the next day' }).click()
  await expect(page.locator('.map-kicker').first()).toContainText('Day 2')
  await page.getByRole('button', { name: 'All 24 sites' }).click()
  const site = page.getByRole('button', { name: /South Riverdale/ })
  const requests = secondDayRequests('South Riverdale')
  await expect(site).toContainText(`of ${requests} waiting`)
  await site.click()
  await expect(page.locator('.site-detail')).toContainText(`of ${requests} covered`)
  await expect(page.locator('.site-detail')).toContainText('carried over from yesterday')
  expect(await page.locator('.site-row').evaluateAll(rows => rows.every(row => {
    const count = row.textContent?.match(/([\d,]+) of ([\d,]+) waiting/)
    return count && Number(count[1].replaceAll(',', '')) <= Number(count[2].replaceAll(',', ''))
  }))).toBe(true)
})

test('synchronizes a second tab and serializes simultaneous disruptions without dropping either', async ({ context, page }) => {
  await page.goto('/')
  const other = await context.newPage()
  await other.goto('/')
  await Promise.all([page, other].map(tab => tab.getByRole('button', { name: 'Simulate a setback', exact: true }).click()))
  await Promise.all([
    page.getByRole('button', { name: 'Van 2 breaks down', exact: true }).click(),
    other.getByRole('button', { name: 'Van 3 runs late', exact: true }).click(),
  ])
  // On a simultaneous conflict, the stale command must be visibly rejected or incorporated after synchronization.
  const stored = () => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? '{}').commands ?? [], key)
  const conflict = 'Another tab updated this day'
  const alerted = (tab: Page) => tab.getByRole('alert').filter({ hasText: conflict }).isVisible()
  await expect.poll(async () => (await stored()).length === 2 || await alerted(page) || await alerted(other)).toBe(true)
  const commands = await stored()
  if (commands.length === 1) {
    const staleTab = commands[0].change.vanId === 'van-2' ? other : page
    await expect(staleTab.getByRole('alert')).toContainText(conflict)
    await staleTab.getByRole('button', { name: commands[0].change.vanId === 'van-2' ? 'Van 3 runs late' : 'Van 2 breaks down',
      exact: true }).click()
  }
  await expect.poll(async () => (await stored()).length).toBe(2)
  const saved = await stored()
  expect(saved.map((command: { change: { vanId: string } }) => command.change.vanId).sort()).toEqual(['van-2', 'van-3'])
  const latest = saved.at(-1).change.vanId === 'van-2' ? 'Van 2 breaks down' : 'Van 3 runs late'
  await Promise.all([page, other].map(tab => expect(tab.getByRole('heading', { name: latest, exact: true })).toBeVisible()))
})

test('resets stale map phase after recovering corrupt session storage', async ({ page }) => {
  await page.goto('/')
  await breakVan(page)
  await page.getByRole('button', { name: 'Replan delivery' }).click()
  await expect(page.getByRole('button', { name: 'Compare the rules' })).toBeVisible()
  await page.evaluate(key => localStorage.setItem(key, '{bad json'), key)
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('fresh day')
  await breakVan(page)
  await expect(page.getByRole('button', { name: 'Replan delivery' })).toBeVisible()
})

test('keeps the finished review after refresh and updates Today after a partial receipt', async ({ page }) => {
  await page.goto('/')
  await openReview(page)
  await page.getByRole('button', { name: 'Skip to review result' }).click()
  await expect(page.getByRole('button', { name: /^Approve the revised plan/ })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('button', { name: /^Approve the revised plan/ })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Play review again' })).toBeVisible()
  await page.getByRole('button', { name: /^Approve the revised plan/ }).click()
  await page.getByRole('button', { name: 'Open driver view' }).click()
  await page.getByRole('spinbutton', { name: 'Meals delivered' }).fill('5')
  await page.getByRole('button', { name: 'Delivered', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '5 meals delivered' })).toBeVisible()
  await page.getByRole('link', { name: 'Today', exact: true }).click()
  const left = demo.afterShortDelivery(5)
  await expect(page.getByRole('heading', { name: `${left} of ${demo.requested} people still waiting` })).toBeVisible()
  await expect(page.locator('.impact-totals')).toContainText(left)
})

test('allows clearing and typing a new comparison weight', async ({ page }) => {
  await page.goto('/compare')
  await page.getByText('Comparison settings', { exact: true }).click()
  const input = page.getByRole('spinbutton', { name: 'Weight of a low-income request' })
  await input.fill('')
  await expect(input).toHaveValue('')
  await input.pressSequentially('3.5')
  await input.press('Tab')
  await expect(input).toHaveValue('3.5')
  await expect(page.locator('.compare-grid .city-map')).toHaveCount(3)
})
