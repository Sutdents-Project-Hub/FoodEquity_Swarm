import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { closedDay, demo, fifthVanDays, openSession, sessions } from './demo'

const still = (page: Page) => page.emulateMedia({ reducedMotion: 'reduce' })
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' })
const go = (page: Page, name: string) => page.getByRole('link', { name, exact: true }).click()

test('keeps the approved plan and a returned review apart, also after a refresh', async ({ page }) => {
  await still(page)
  await page.goto('/')
  await button(page, 'Simulate a setback').click()
  await page.getByRole('textbox').fill('Van 2 broke down and is not coming back today')
  await button(page, 'Read message').click()
  await button(page, 'Apply change').click()
  await expect(page.locator('.impact-totals dd')).toHaveText([demo.before, demo.unchanged])
  for (const name of ['Replan delivery', 'Compare the rules', 'Use this rule: Weighted shares']) await button(page, name).click()
  await button(page, /^Approve the revised plan/).click()
  await expect(page.getByRole('heading', { name: 'Dispatch approved' })).toBeVisible()
  await go(page, 'Compare')
  await button(page, 'Use this rule: Equal shares').click()
  const [summary, inForce] = [page.locator('.review-summary'), page.locator('.in-force')]
  await expect(inForce).toContainText('Until you approve, vans follow the “Weighted shares” plan.')
  await page.getByText('Daily spending limit', { exact: false }).click()
  await page.getByRole('slider', { name: 'Budget in Canadian dollars' }).focus()
  await page.keyboard.press('Home')
  await button(page, 'Recheck plan').click()
  for (const visit of ['first', 'refreshed']) {
    if (visit === 'refreshed') await page.reload()
    await expect(summary.getByRole('heading')).toHaveText('This version did not pass')
    await expect(summary.locator('.map-kicker')).toHaveText('Equal shares')
    await expect(summary).toContainText('No delivery fits the $0.00 limit.')
    await expect(inForce).toContainText('Vans still follow the “Weighted shares” plan.')
    await expect(inForce.locator('dd')).toHaveText([demo.inForce.onTime, demo.inForce.waiting, `$${demo.inForce.cost}`, `$${demo.inForce.limit}`])
    await expect(page.getByText('Dispatch approved')).toHaveCount(0)
  }
  await go(page, 'Today')
  await expect(page.locator('.headcount')).toHaveText(demo.inForce.waiting)
})

test('offers no plan to approve when every van is out, even without a limit', async ({ page }) => {
  await still(page)
  await openSession(page, sessions.noVans)
  await page.goto('/')
  await expect(page.locator('.headcount')).toHaveText(demo.requested)
  await expect(page.locator('.impact')).toContainText('No plan to approve')
  await expect(page.locator('.impact')).not.toContainText('fewer people waiting')
  await go(page, 'Review')
  await expect(page.locator('.review-summary').getByRole('heading')).toHaveText('This version did not pass')
  await expect(page.locator('.review-summary')).toContainText('Wait for a repair, or close the day.')
  await expect(button(page, 'Approve dispatch')).toHaveCount(0)
  await button(page, 'Report a repair time').click()
  await expect(page).toHaveURL(/\/$/)
  await button(page, 'Report a repair time').click()
  await page.getByRole('textbox').fill('Van 2 broke down, 30 minutes')
  await button(page, 'Read message').click()
  await button(page, 'Apply change').click()
  await button(page, 'Replan delivery').click()
  await expect(page.getByText(/fewer people waiting/)).toBeVisible()
})

test('shows what was delivered once the day is over and takes no more drops', async ({ page }) => {
  await still(page)
  await openSession(page, sessions.closed)
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Day 1 is over' })).toBeVisible()
  await expect(page.locator('.impact-totals dd')).toHaveText([closedDay.delivered, closedDay.missed])
  await expect(page.locator('.headcount')).toHaveText(closedDay.missed)
  await go(page, 'Review')
  await expect(page.locator('.review-summary').getByRole('heading')).toHaveText('The day is over')
  await go(page, 'Drive')
  await expect(button(page, 'Delivered')).toBeDisabled()
  await expect(button(page, 'Delivered')).toHaveAccessibleDescription(/The day is over/)
  await go(page, 'Today')
  await button(page, 'Start the next day').click()
  await expect(page.locator('.map-kicker').first()).toContainText('Day 2')
})

test('asks for a new plan when a van is stuck at a closed site', async ({ page }) => {
  await still(page)
  await openSession(page, sessions.held)
  await page.goto('/drive/van-1')
  await expect(button(page, 'Delivered')).toBeDisabled()
  await expect(button(page, 'Delivered')).toHaveAccessibleDescription(/This site closed at/)
  await button(page, 'Plan the rest again').click()
  await expect(page).toHaveURL(/\/review$/)
  await expect(page.locator('.review-summary').getByRole('heading')).not.toHaveText(/Dispatch approved|Checking/)
})

/** The headline and the whole list, read in the same frame. */
const shown = (page: Page) => page.evaluate(() => {
  const number = (text?: string | null) => Number(text?.replaceAll(',', ''))
  return {
    headline: number(document.querySelector('.headcount')?.textContent),
    list: [...document.querySelectorAll('.site-row')].reduce((sum, row) => sum + number(row.textContent?.match(/([\d,]+) of [\d,]+ waiting/)?.[1]), 0),
  }
})

test('counts the site list down with the headline', async ({ page }) => {
  await page.goto('/')
  await button(page, 'All 24 sites').click()
  await expect(page.locator('.site-row')).toHaveCount(24)
  await page.getByLabel('Van playback speed').selectOption('4')
  const seen = new Set<number>()
  await expect.poll(async () => {
    const { headline, list } = await shown(page)
    expect(list).toBe(headline)
    seen.add(headline)
    return headline
  }, { intervals: [120], timeout: 12_000 }).toBe(Number(demo.before))
  expect(seen.size).toBeGreaterThan(2)
})

test('ends a paused run on the finished number when motion is reduced', async ({ page }) => {
  await page.goto('/')
  await button(page, 'Pause vans').click()
  expect((await shown(page)).headline).toBeGreaterThan(Number(demo.before))
  await still(page)
  await expect(page.locator('.headcount')).toHaveText(demo.before)
  await expect(page.locator('.map-clock')).toContainText('Forecast')
  await expect(page.getByLabel('Van playback speed')).toHaveCount(0)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await expect(button(page, 'Play vans')).toBeVisible()
  await expect(page.locator('.headcount')).toHaveText(demo.before)
})

test('lists the days a fifth van brought more, the same or fewer meals', async ({ page }) => {
  await page.goto('/results')
  await button(page, 'Fifth van').click()
  for (const rule of ['equal', 'low-income', 'welfare'] as const) {
    await page.getByLabel('Sharing rule').selectOption(rule)
    await expect(page.locator('.day-split > div')).toHaveText((['central', 'swarm'] as const).map(routing => {
      const { better, same, worse } = fifthVanDays(rule, routing)
      return new RegExp(`${better} more${same} the same${worse} fewer`)
    }))
    // A van that brings no more meals is still paid for.
    await expect(page.getByText('Keeping it ready still costs $42.00 a day.')).toBeVisible()
    // The three parts share one bar.
    expect(new Set(await page.locator('.split-bar').first().locator('i').evaluateAll(parts => parts.map(part => part.getBoundingClientRect().top))).size).toBe(1)
  }
})

test('publishes the project licence next to the software credits', async ({ page }) => {
  await page.goto('/')
  const link = page.getByRole('link', { name: 'MIT license' })
  const file = await page.request.get(await link.getAttribute('href') ?? '')
  expect(await file.text()).toMatch(/MIT License[\s\S]*FoodEquity Swarm team/)
})

const scenes = [['returned', '/review'], ['returned', '/drive'], ['noVans', '/'], ['noVans', '/review'], ['noVans', '/compare'],
  ['closed', '/'], ['closed', '/review'], ['closed', '/drive'], ['closed', '/compare'], ['held', '/'], ['held', '/review'], ['held', '/drive/van-1']] as const
for (const width of [390, 768, 1440]) {
  for (const language of ['en', 'zh-Hant']) {
    test(`audits days that went wrong in ${language} at ${width}px`, async ({ browser }) => {
      test.setTimeout(90_000)
      for (const name of new Set(scenes.map(([name]) => name))) {
        const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: 'reduce' })
        const page = await context.newPage()
        const faults: string[] = []
        page.on('pageerror', error => faults.push(error.message))
        await openSession(page, sessions[name], language)
        for (const [, path] of scenes.filter(scene => scene[0] === name)) {
          await page.goto(path)
          await expect(page.locator('h1')).toBeVisible()
          if (path !== '/compare') await expect(page.locator('main .primary:visible, main .subtle:visible').first()).toBeVisible()
          const { violations } = await new AxeBuilder({ page }).analyze()
          expect(violations.map(({ id, nodes }) => [id, nodes.map(node => node.target)]), `${name} ${path}`).toEqual([])
          expect(await page.evaluate(() => document.documentElement.scrollWidth), `${name} ${path}`).toBeLessThanOrEqual(width)
        }
        expect(faults).toEqual([])
        await context.close()
      }
    })
  }
}
