import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { limits, newFood, newPlace, newSetup, newVan } from '../src/engine/own-day'
import type { Place, Setup } from '../src/engine/own-day'
import { neighbourhoods } from '../src/engine/world'
import { demo } from './demo'

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' })
const go = (page: Page, name: string) => page.getByRole('link', { name, exact: true }).click()
const count = (value: number) => new Intl.NumberFormat('en-CA').format(value)

function filled(meals: number[], vans: number, supply: number, change: (place: Place, index: number) => Partial<Place> = () => ({})): Setup {
  const setup = newSetup()
  meals.forEach((need, index) => {
    const area = neighbourhoods[(index * 37 + 12) % neighbourhoods.length]
    const place = { ...newPlace(setup, area.id, area.point), meals: need }
    setup.sites.push({ ...place, ...change(place, index) })
  })
  return { ...setup, vans: Array.from({ length: vans }, newVan), food: [{ ...newFood(), meals: supply }] }
}

/** Opens Setup with a form that is already filled in, as if it had been typed on an earlier visit. */
async function openSetup(page: Page, setup?: Setup, language = 'en') {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(([setup, language]) => {
    if (sessionStorage.getItem('opened')) return
    sessionStorage.setItem('opened', 'yes')
    if (setup) localStorage.setItem('foodequity-own-setup-v1', setup)
    localStorage.setItem('foodequity-language', language)
  }, [setup ? JSON.stringify(setup) : '', language])
  await page.goto('/setup')
}

async function tapMap(page: Page, across: number, down: number) {
  const box = (await page.locator('.setup-map svg').boundingBox())!
  await page.mouse.click(box.x + box.width * across, box.y + box.height * down)
}

test('builds a day on the map, approves it and hands the route to a driver', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await button(page, 'Use your own sites').click()
  await expect(page.getByRole('heading', { name: 'Your day', exact: true })).toBeFocused()
  await button(page, 'Plan this day').click()
  await expect(page.getByLabel('Find a neighbourhood')).toBeFocused()

  await tapMap(page, .02, .02)
  await expect(page.getByText('Pick a spot inside Toronto.')).toBeVisible()
  const needs = [60, 45, 80]
  for (const [index, [across, down]] of [[.3, .5], [.45, .7], [.7, .4]].entries()) {
    await tapMap(page, across, down)
    await expect(page.locator('.setup-map [data-site]')).toHaveCount(index + 1)
    await page.getByLabel('Meals needed').fill(String(needs[index]))
  }
  await page.locator('.setup-name').first().click()
  await page.getByLabel('Name', { exact: true }).fill('Church kitchen')
  await button(page, /^Vans/).click()
  await button(page, 'Add a van').click()
  await button(page, 'Food: 1 to fill in or fix').click()
  await expect(page.getByLabel('Meals', { exact: true })).toBeFocused()
  const need = needs.reduce((sum, meals) => sum + meals, 0)
  await page.keyboard.type(String(need))
  await expect(page.locator('.enough dd')).toHaveText([count(need), count(need), count(newVan().capacity! * 2)])
  await button(page, 'Plan this day').click()

  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByRole('link', { name: 'Your data' })).toBeVisible()
  await expect(page.getByText(`3 sites, 2 vans, ${need} meals.`, { exact: false })).toBeVisible()
  await expect(page.getByText(/Simulat|Fictional/)).toHaveCount(0)
  await button(page, 'Report a change').click()
  await button(page, 'A van runs late').click()
  await button(page, 'Report it').click()
  await expect(page.getByLabel('How late')).toBeFocused()
  await page.keyboard.type('20')
  await button(page, 'Report it').click()
  await button(page, 'Replan delivery').click()
  await button(page, 'Review this plan').click()
  await button(page, 'Approve dispatch').click()
  await button(page, 'Open driver view').click()

  await button(page, 'Copy as a message').click()
  await expect(button(page, 'Copied')).toBeVisible()
  const message = await page.evaluate(() => navigator.clipboard.readText())
  expect(message).toMatch(/^Van \d, day 1\n.*Load \d+ meals: Batch 1 × \d+\n1\. /)
  expect(message).toContain('Times are estimates.')
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('.route-sheet').first()).toBeVisible()
  await expect(page.locator('.app-shell')).toBeHidden()
  await expect(page.locator('.route-sheet tbody tr')).toHaveCount(message.match(/^\d+\. /gm)!.length)
})

test('imports the good rows of a list and explains the others', async ({ page }) => {
  await openSetup(page)
  await button(page, 'Import a list').click()
  const rows = ['Site name,Neighborhood,Meals,Open,Close', 'Church kitchen,Annex,60,9:00,12:00', '=1+1,Woburn North,40,8:30 AM,1 PM',
    'Library,Anex,30,9:00,12:00', 'Shelter,Annex,many,9:00,12:00', 'Hall,Annex,20,14:00,12:00']
  await page.getByLabel('Paste rows from a spreadsheet').fill(rows.join('\n'))
  await button(page, 'Read rows').click()
  await expect(page.locator('.import-done')).toHaveText('2 added')
  await expect(page.locator('.setup-name strong')).toHaveText(['Church kitchen', '=1+1'])
  await expect(page.locator('.import-problems li')).toHaveCount(3)
  await expect(page.locator('.import-problems')).toContainText('Row 4 · Library “Anex” is not a Toronto neighbourhood')
  await expect(page.locator('.import-problems')).toContainText('Row 5 · Shelter “many” in meals is not a whole number')
  await expect(page.locator('.import-problems')).toContainText('Row 6 · Hall The site closes at 12:00, before it opens.')
  await page.locator('.area-options').getByRole('button', { name: 'Annex' }).click()
  await expect(page.locator('.setup-name strong')).toHaveText(['Church kitchen', '=1+1', 'Library'])

  await page.getByText('Files and starting over').click()
  const [list] = await Promise.all([page.waitForEvent('download'), button(page, 'Export sites as CSV').click()])
  const text = Buffer.concat(await (await list.createReadStream()).toArray()).toString()
  // A spreadsheet must not run a site name as a formula.
  expect(text).toContain('\'=1+1')
  const [whole] = await Promise.all([page.waitForEvent('download'), button(page, 'Export everything').click()])
  const saved = Buffer.concat(await (await whole.createReadStream()).toArray())
  await button(page, 'Clear the form').click()
  await expect(page.locator('.setup-name')).toHaveCount(0)
  await page.getByLabel('Open an exported file').setInputFiles({ name: 'sites.csv', mimeType: 'text/csv', buffer: Buffer.from(rows.join('\n')) })
  await expect(page.getByRole('alert')).toContainText('not a day saved from this app')
  await page.getByLabel('Open an exported file').setInputFiles({ name: 'day.json', mimeType: 'application/json', buffer: saved })
  await expect(page.locator('.setup-name strong')).toHaveText(['Church kitchen', '=1+1', 'Library'])
  await button(page, 'Undo').click()
  await expect(page.locator('.setup-name')).toHaveCount(0)
})

test('keeps the own day after a refresh and next to the demo day', async ({ page }) => {
  await openSetup(page, filled([50, 40, 30], 2, 100))
  await button(page, 'Plan this day').click()
  await expect(page.locator('.headcount')).toHaveText('20')
  await page.reload()
  await expect(page.locator('.headcount')).toHaveText('20')
  await button(page, 'Edit your day').click()
  await expect(button(page, 'Back to your day')).toBeVisible()
  await page.getByLabel(/^Meals for/).first().fill('70')
  await button(page, 'Back to the demo day').click()
  await expect(page.getByRole('heading', { name: 'Your latest changes are not in use yet' })).toBeFocused()
  await button(page, 'Go to the demo').click()
  await expect(page.locator('.simulation')).toHaveText('Simulation')
  await expect(page.locator('.headcount')).toHaveText(demo.before)
  await page.reload()
  await expect(page.locator('.headcount')).toHaveText(demo.before)
  await button(page, 'Use your own sites').click()
  await expect(page.getByLabel(/^Meals for/).first()).toHaveValue('70')
  await button(page, 'Plan this day').click()
  await expect(page.locator('.headcount')).toHaveText('40')
})

test('carries open requests to the next day and asks before it clears a day in progress', async ({ page }) => {
  await openSetup(page, filled([50, 40, 30], 2, 100))
  await button(page, 'Plan this day').click()
  await button(page, 'Close the day').click()
  await expect(page.getByRole('heading', { name: 'Day 1 is over' })).toBeVisible()
  await button(page, 'Start the next day').click()
  await expect(page.locator('.map-kicker').first()).toContainText('Day 2')
  await expect(page.locator('.map-heading')).toContainText('of 240 people')
  await expect(page.getByText('3 sites, 2 vans, 100 meals.', { exact: false })).toBeVisible()
  await button(page, 'Review today’s plan').click()
  await button(page, 'Approve dispatch').click()
  await go(page, 'Your data')
  await expect(page.getByText('Day 2, with 120 requests carried over.')).toBeVisible()
  await page.getByLabel(/^Meals for/).first().fill('55')
  await button(page, 'Use these changes').click()
  await expect(page.getByRole('heading', { name: 'Start day 2 again?' })).toBeFocused()
  await button(page, 'Keep today').click()
  await button(page, 'Start from day 1').click()
  await button(page, 'Use these changes').click()
  await button(page, 'Start again').click()
  await expect(page.locator('.map-kicker').first()).toContainText('Day 1')
  await expect(page.locator('.map-heading')).toContainText('of 125 people')
})

test('reads a report about a Chinese site name and sends nothing until asked, then only the message', async ({ page }) => {
  const names = ['教會廚房', '社區中心', '圖書館']
  const posts: unknown[] = []
  await page.route('**/api/intake', route => {
    if (route.request().method() === 'POST') posts.push(route.request().postDataJSON())
    return route.continue({ headers: { ...route.request().headers(), 'x-intake-fixture': 'enabled' } })
  })
  await openSetup(page, filled([50, 40, 30], 2, 120, (_, index) => ({ name: names[index] })), 'zh-Hant')
  await button(page, '開始規劃這一天').click()
  await button(page, '回報狀況').click()
  await expect(page.locator('#intake-disclosure')).toHaveText('訊息只在這個瀏覽器裡讀取，不會送出。')
  await page.getByRole('textbox', { name: '或用一句話回報' }).fill('社區中心多了 20 個人')
  await button(page, '讀取訊息').click()
  await expect(page.locator('.known-change')).toContainText('社區中心 來了更多人')
  expect(posts).toEqual([])
  await page.getByRole('checkbox').check()
  await expect(page.locator('#intake-disclosure')).toHaveText('內建規則看不懂時，會把你輸入的訊息傳送給 OpenAI，站點名單留在這個瀏覽器裡。請勿填寫個人資料。')
  const box = page.getByRole('textbox', { name: '或用一句話回報' })
  // A part of a name is settled here. The full name is in the message only when somebody typed it.
  await box.fill('去社區的路被樹擋住，45 分鐘')
  await button(page, '讀取訊息').click()
  await expect(page.locator('.intake-question')).toContainText('社區中心怎麼了？')
  expect(posts).toEqual([{ message: '去社區的路被樹擋住，45 分鐘', suggest: true }])
  posts.length = 0
  await box.fill('去社區中心的路被樹擋住，45 分鐘')
  await button(page, '讀取訊息').click()
  await expect.poll(() => posts).toEqual([{ message: '去社區中心的路被樹擋住，45 分鐘', kinds: ['closure'] }])
  await box.fill('社區中心多了 20 個人')
  await page.getByRole('checkbox').uncheck()
  await button(page, '讀取訊息').click()
  await button(page, /^套用變更/).click()
  await expect(page.locator('.impact')).toContainText('社區中心 來了更多人')
  await expect(page.locator('.map-heading')).toContainText('140')
  expect(posts).toHaveLength(1)
})

test('leaves the clock and the approved routes alone when a report does not fit', async ({ page }) => {
  await openSetup(page, filled([301], 1, 301, () => ({ opens: 480, closes: 840 })))
  await button(page, 'Plan this day').click()
  await button(page, 'Review today’s plan').click()
  await button(page, 'Approve dispatch').click()
  await go(page, 'Today')
  await expect(page.locator('.headcount')).toHaveText('0')
  await button(page, 'Report a change').click()
  await page.getByLabel('When').fill('13:45')
  await expect(page.getByText('2 drops due before then are not confirmed', { exact: false })).toBeVisible()
  await page.getByRole('textbox', { name: 'Or say it in one sentence' }).fill('50 extra meals ready in 30 minutes, good for 2 hours')
  await button(page, 'Read message').click()
  await button(page, /^Apply change/).click()
  await expect(page.getByRole('alert')).toHaveText('That report does not fit today, so nothing changed.')
  const { commands } = await page.evaluate(() => JSON.parse(localStorage.getItem('foodequity-own-session-v1')!))
  expect(commands.map((command: { type: string }) => command.type)).not.toContain('advance')
  await page.reload()
  await expect(page.locator('.headcount')).toHaveText('0')
  await expect(button(page, 'Plan the rest again')).toBeHidden()
  await go(page, 'Drive')
  await expect(page.getByText('291', { exact: false }).first()).toBeVisible()
})

for (const language of ['en', 'zh-Hant']) {
  test(`keeps the drops of a van on the road when guests turn up elsewhere (${language})`, async ({ page }) => {
    const say = (en: string, chinese: string) => language === 'en' ? en : chinese
    await page.setViewportSize({ width: 390, height: 844 })
    const { id, point } = neighbourhoods.find(({ name }) => name === 'Annex')!
    const setup = filled([100, 100, 0], 1, 200, (_, index) => ({ name: ['Annex', 'Bloor', 'North Hall'][index], neighbourhoodId: id, point, opens: 480, closes: 720 }))
    await openSetup(page, { ...setup, vans: setup.vans.map(van => ({ ...van, capacity: 100 })) }, language)
    await button(page, say('Plan this day', '開始規劃這一天')).click()
    await button(page, say('Review today’s plan', '審查今天的方案')).click()
    await button(page, say('Approve dispatch', '核准送餐')).click()
    await button(page, say('Open driver view', '開啟司機畫面')).click()
    await button(page, say('Delivered', '確認送達')).click()
    await expect(page.locator('#drive-title')).toHaveText('Bloor')
    const arrival = await page.locator('.arrival strong').textContent()
    await go(page, say('Today', '今天'))
    await expect(page.locator('.headcount')).toHaveText('0')
    await button(page, say('Report a change', '回報狀況')).click()
    // The van is out with its last load.
    await page.locator('#report-at').fill('08:47')
    await button(page, say('More guests come', '來了更多人')).click()
    await page.locator('#report-site').selectOption({ label: 'North Hall' })
    await page.locator('#report-amount').fill('5')
    await button(page, say('Report it', '送出回報')).click()
    await button(page, say('Replan delivery', '重新規劃送餐')).click()
    await expect(page.locator('.headcount')).toHaveText('5')
    await button(page, say('Review this plan', '審查這份方案')).click()
    await expect(page.locator('.gauges dd').first()).toHaveText('200')
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
    await button(page, say('Approve dispatch', '核准送餐')).click()
    await button(page, say('Open driver view', '開啟司機畫面')).click()
    await expect(page.locator('#drive-title')).toHaveText('Bloor')
    await expect(page.locator('.arrival strong')).toHaveText(arrival!)
    await button(page, say('Delivered', '確認送達')).click()
    await expect(page.locator('.receipt')).toContainText('100')
  })

  test(`asks which number and which site a report means on a phone (${language})`, async ({ page }) => {
    const zh = language !== 'en'
    const say = (en: string, chinese: string) => zh ? chinese : en
    await page.setViewportSize({ width: 390, height: 844 })
    const check = async () => {
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
      for (const answer of await page.locator('.intake-answers .subtle').all()) expect((await answer.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }
    const names = ['社区中心', '社區中心', 'North Hall']
    await openSetup(page, filled([50, 40, 30], 1, 120, (_, index) => ({ name: names[index] })), language)
    await button(page, say('Plan this day', '開始規劃這一天')).click()
    await button(page, say('Report a change', '回報狀況')).click()
    const box = page.getByRole('textbox', { name: say('Or say it in one sentence', '或用一句話回報') })
    const answers = page.locator('.intake-answers .subtle')
    await box.fill(say('20 more people at North Hall, sorry, 30', 'North Hall多了20人，不對，30人'))
    await button(page, say('Read message', '讀取訊息')).click()
    await expect(answers).toHaveText([say('30 more', '多 30 人'), say('20 more', '多 20 人')])
    await check()
    await answers.first().click()
    await expect(page.locator('.known-change')).toContainText(say('30 additional requests', '新增 30 份需求'))
    await box.fill(say('20 more people at 社區中心', '社區中心多了20人'))
    await button(page, say('Read message', '讀取訊息')).click()
    await button(page, say('Apply change', '套用變更')).click()
    await expect(page.locator('.impact')).toContainText('社區中心')
    await expect(page.locator('.map-heading')).toContainText('140')
  })

  test(`says who is served when every site has equally many people waiting (${language})`, async ({ page }) => {
    const zh = language !== 'en'
    await page.setViewportSize({ width: 390, height: 844 })
    await openSetup(page, filled([100], 1, 50, () => ({ lowIncome: 50 })), language)
    await button(page, zh ? '開始規劃這一天' : 'Plan this day').click()
    await go(page, zh ? '比較' : 'Compare')
    await expect(page.locator('.compare-takeaway')).toContainText(zh ? '人數都一樣，但等的人不同' : 'the same number waiting under all three rules, but not the same people')
    await expect(page.locator('.compare-takeaway')).toContainText('100%')
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  })
}

test('works from an empty form to an approved plan by keyboard alone', async ({ page }) => {
  await openSetup(page)
  const reach = async (target: ReturnType<Page['locator']>) => {
    for (let step = 0; step < 60; step++) {
      if (await target.evaluate(element => element === document.activeElement).catch(() => false)) return
      await page.keyboard.press('Tab')
    }
    await expect(target).toBeFocused()
  }
  await reach(page.getByLabel('Find a neighbourhood'))
  await page.keyboard.type('Anex')
  await page.keyboard.press('Enter')
  await reach(page.locator('.near').getByRole('button', { name: 'Annex' }))
  await page.keyboard.press('Enter')
  await expect(page.getByLabel('Meals needed')).toBeFocused()
  await page.keyboard.type('60')
  await page.keyboard.press('Enter')
  await expect(page.getByLabel('Find a neighbourhood')).toBeFocused()
  await page.keyboard.type('woburn north')
  await page.keyboard.press('Enter')
  await page.keyboard.type('30')
  await reach(button(page, /^Food/).first())
  await page.keyboard.press('Enter')
  await reach(page.getByLabel('Meals', { exact: true }))
  await page.keyboard.type('90')
  await reach(button(page, 'Plan this day'))
  await page.keyboard.press('Enter')
  for (const name of ['Review today’s plan', 'Approve dispatch', 'Open driver view', 'Print this van']) {
    await expect(button(page, name)).toBeVisible()
    await reach(button(page, name))
    if (name !== 'Print this van') await page.keyboard.press('Enter')
  }
})

test('says what is wrong before it plans, and never shows a broken number', async ({ page }) => {
  const late = filled([900, 0, 50], 1, 20, (_, index) => index === 2 ? { opens: 60, closes: 120 } : {})
  await openSetup(page, late)
  await expect(page.locator('.ready-list')).toContainText('No van can get there while it is open')
  await expect(page.locator('.ready-list')).toContainText('Needs more than the vans can bring in two loads each')
  await expect(page.locator('.ready-list')).toContainText('There is food for 2.1% of people')
  await button(page, 'Plan this day').click()
  await expect(page.locator('.headcount')).toHaveText('930')
  for (const name of ['Compare', 'Review', 'Drive', 'Results', 'Today']) {
    await go(page, name)
    await expect(page.locator('#page-title')).toBeVisible()
    await expect(page.locator('main')).not.toContainText(/NaN|Infinity|undefined/)
  }
  await button(page, 'Edit your day').click()
  await page.locator('.setup-name').first().click()
  await page.getByLabel('Closes').fill('08:00')
  await expect(page.locator('.setup-editor .field-error')).toContainText('Must be later than 9:00')
  await page.getByLabel(/^Meals for/).nth(1).fill('12.5')
  await expect(page.locator('.setup-row .field-error').last()).toContainText(`0 to ${count(limits.siteMeals)}`)
  await button(page, 'Plan this day').click()
  await expect(page).toHaveURL(/\/setup$/)
})

test('follows a day started in another tab', async ({ page, context }) => {
  await openSetup(page, filled([50, 40], 1, 60))
  const other = await context.newPage()
  await other.emulateMedia({ reducedMotion: 'reduce' })
  await other.goto('/')
  await expect(other.locator('.simulation')).toHaveText('Simulation')
  await button(page, 'Plan this day').click()
  await expect(other.getByRole('link', { name: 'Your data' })).toBeVisible()
  await expect(other.locator('.headcount')).toHaveText('30')
})

test('prints a sheet for every van on the road', async ({ page }) => {
  await openSetup(page, filled(Array.from({ length: 12 }, () => 70), 4, 840))
  await page.evaluate(() => { window.print = () => {} })
  await button(page, 'Plan this day').click()
  await button(page, 'Review today’s plan').click()
  await button(page, 'Approve dispatch').click()
  await button(page, 'Open driver view').click()
  await expect(page.locator('.route-sheet')).toHaveCount(1)
  await button(page, 'Print all vans').click()
  const vans = await page.locator('.route-sheet h2').allTextContents()
  expect(vans.length).toBeGreaterThan(1)
  expect(new Set(vans).size).toBe(vans.length)
})

test('falls back to the demo when the saved own day cannot be read, and keeps the sites', async ({ page }) => {
  await openSetup(page, filled([50, 40], 1, 60))
  await button(page, 'Plan this day').click()
  await expect(page.locator('.headcount')).toHaveText('30')
  await page.evaluate(() => localStorage.setItem('foodequity-own-session-v1', '{"format":1,"world":{}}'))
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('Your own day could not be opened')
  await expect(page.locator('.headcount')).toHaveText(demo.before)
  await button(page, 'Use your own sites').click()
  await expect(page.locator('.setup-name')).toHaveCount(2)
  await button(page, 'Plan this day').click()
  await expect(page.locator('.headcount')).toHaveText('30')
})

for (const width of [390, 768, 1440]) {
  for (const language of ['en', 'zh-Hant']) {
    test(`fits ${width}px without accessibility problems (${language})`, async ({ page }) => {
      test.slow()
      const zh = language !== 'en'
      await page.setViewportSize({ width, height: 900 })
      const check = async () => {
        expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
        expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
      }
      await openSetup(page, undefined, language)
      await check()
      await button(page, zh ? '匯入清單' : 'Import a list').click()
      await page.locator('#sites-table').fill('name,neighbourhood,meals\nA,Anex,1\nB,Annex,x')
      await button(page, zh ? '讀取' : 'Read rows').click()
      await check()
      const full = filled(Array.from({ length: limits.sites }, (_, index) => 30 + index * 2), limits.vans, 2400)
      await page.evaluate(setup => localStorage.setItem('foodequity-own-setup-v1', setup), JSON.stringify(full))
      await page.reload()
      await page.locator('.setup-name').first().click()
      await check()
      for (const part of ['vans', 'food']) {
        await page.locator(`#part-${part}`).click()
        await check()
      }
      await button(page, zh ? '開始規劃這一天' : 'Plan this day').click()
      await button(page, zh ? '回報狀況' : 'Report a change').click()
      await button(page, zh ? '多了捐贈餐點' : 'Extra meals arrive').click()
      await expect(page.locator('.today-grid .city-map')).toBeVisible()
      await check()
      await button(page, zh ? '取消' : 'Cancel').click()
      await button(page, zh ? '審查今天的方案' : 'Review today’s plan').click()
      await button(page, zh ? '核准送餐' : 'Approve dispatch').click()
      await button(page, zh ? '開啟司機畫面' : 'Open driver view').click()
      await page.locator('.route-handout summary').click()
      await check()
    })
  }
}
