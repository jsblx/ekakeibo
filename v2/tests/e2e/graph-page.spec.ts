import { expect, test, type Page } from '@playwright/test'
import { expectPolicy, watchPolicy } from './policy.ts'

// The graphs must draw under the Content-Security-Policy of the built server.
let refused: string[]
test.beforeEach(async ({ page }) => {
  refused = await watchPolicy(page)
})
test.afterEach(async ({ page }) => {
  await expectPolicy(page, '/cash-flow')
  expect(refused).toEqual([])
})

/** A finger that moves from one point to another, as a touch screen reports it. */
async function swipe(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  const touch = await page.context().newCDPSession(page)
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [to] })
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await touch.detach()
}

test('a swipe down on the graph opens it over the whole page, and the handle or a swipe up closes it', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'Only on a phone, with a touch screen.')
  await page.goto('/cash-flow')
  const hero = page.locator('[data-hero]')
  const open = page.locator('[data-hero][data-expanded]')
  const hint = page.getByRole('button', { name: 'Show the graph on the full page' })
  await expect(hint).toBeVisible()
  const box = (await hero.boundingBox())!
  const from = { x: box.x + box.width / 2, y: box.y + 30 }

  await swipe(page, from, { x: from.x + 5, y: from.y + 200 })
  await expect(open).toBeVisible()
  // From the header to the tabs.
  const full = (await open.boundingBox())!
  const tabs = (await page.getByRole('navigation', { name: 'Main' }).boundingBox())!
  expect(Math.abs(full.y + full.height - tabs.y)).toBeLessThanOrEqual(1)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)

  await page.getByRole('button', { name: 'Close' }).tap()
  await expect(open).toHaveCount(0)

  await hint.tap()
  await expect(open).toBeVisible()
  // Up, from the graph: lower down is the room that scrolls.
  await swipe(page, { x: from.x, y: from.y + 90 }, { x: from.x + 5, y: from.y })
  await expect(open).toHaveCount(0)
})

test('on the full page the graph keeps its height, and the room under it scrolls without closing the page', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'Only on a phone, with a touch screen.')
  // Low enough that the categories of the month do not all fit under the graph.
  await page.setViewportSize({ width: 412, height: 560 })
  await page.goto('/cash-flow')
  const graph = page.locator('[data-hero] > div').first()
  const open = page.locator('[data-hero][data-expanded]')
  const before = (await graph.boundingBox())!

  await page.getByRole('button', { name: 'Show the graph on the full page' }).tap()
  await expect(open).toBeVisible()
  // The graph is as high as it was, and what is new stands under it.
  const after = (await graph.boundingBox())!
  expect(Math.abs(after.height - before.height)).toBeLessThanOrEqual(8)
  const more = page.locator('[data-hero-more]')
  await expect(more.getByRole('heading', { name: 'Spending' })).toBeVisible()
  const room = (await more.boundingBox())!
  expect(room.y).toBeGreaterThanOrEqual(after.y + after.height)
  // The way back comes to rest under it, once the full page has opened all the way.
  const close = page.getByRole('button', { name: 'Close' })
  await expect.poll(async () => (await close.boundingBox())!.y + 1).toBeGreaterThanOrEqual(room.y + room.height)

  // It scrolls, by a finger too, and neither closes the page nor moves the page behind it.
  expect(await more.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true)
  const from = { x: room.x + room.width / 2, y: room.y + room.height - 20 }
  await swipe(page, from, { x: from.x + 5, y: from.y - 120 })
  await more.evaluate((element) => element.scrollBy(0, 120))
  await expect.poll(() => more.evaluate((element) => element.scrollTop)).toBeGreaterThan(0)
  await swipe(page, { x: from.x, y: from.y - 120 }, { x: from.x + 5, y: from.y })
  await expect(open).toBeVisible()
  expect(await page.evaluate(() => window.scrollY)).toBe(0)

  // A swipe up that starts on the graph still closes it.
  await swipe(page, { x: after.x + after.width / 2, y: after.y + 100 }, { x: after.x + after.width / 2 + 5, y: after.y + 20 })
  await expect(open).toHaveCount(0)
})

test('the full page of Home has the month ends behind the line and the accounts with their shares', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'Only on a phone, with a touch screen.')
  await page.goto('/')
  const hero = page.locator('[data-hero]')
  await expect(page.getByRole('button', { name: 'Show the graph on the full page' })).toBeVisible()
  const box = (await hero.boundingBox())!
  const from = { x: box.x + box.width / 2, y: box.y + 30 }
  await swipe(page, from, { x: from.x + 5, y: from.y + 200 })
  await expect(page.locator('[data-hero][data-expanded]')).toBeVisible()

  const more = page.locator('[data-hero-more]')
  await expect(more.getByRole('heading', { name: 'At the end of each month' })).toBeVisible()
  const months = more.getByRole('table')
  await expect(months.getByRole('columnheader')).toHaveText(['In the accounts', 'Change'])
  await expect(months.getByRole('row', { name: /^Jan / })).toContainText(/C\$[\d,]+\.\d\d/)

  const accounts = more.getByRole('list', { name: /accounts$/ })
  await accounts.scrollIntoViewIfNeeded()
  await expect(more.getByRole('heading', { name: 'Where it is now' })).toBeVisible()
  expect(await accounts.getByRole('listitem').count()).toBeGreaterThan(1)
  await expect(accounts.getByRole('listitem').first()).toContainText(/\d+%.*C\$[\d,]+\.\d\d/)
  // Nothing is wider than the phone.
  expect(await more.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
})

test('the full page of Cash Flow has three graphs of the year, the month against its average and every month', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'Only on a phone, with a touch screen.')
  await page.goto('/cash-flow')
  const hero = page.locator('[data-hero]')
  const box = (await hero.boundingBox())!
  const from = { x: box.x + box.width / 2, y: box.y + 30 }
  await swipe(page, from, { x: from.x + 5, y: from.y + 200 })
  const more = page.locator('[data-hero][data-expanded] [data-hero-more]')
  await expect(more).toBeVisible()

  // What was kept, what came in and what went out, each with a bar for every month.
  for (const name of ['Kept', 'Income', 'Spending']) {
    // The name goes on to say where a zoomed scale starts.
    const graph = more.getByRole('img', { name: new RegExp(`^${name} in each month`) })
    await expect(graph).toBeVisible()
    await expect(graph.locator('[data-month]')).toHaveCount(12)
  }
  await expect(more.getByRole('heading', { name: /against the average month/ })).toBeVisible()
  await expect(more.getByText(/^Savings rate, /).first()).toBeVisible()

  // Every month in numbers, each amount with its symbol, within the width of the phone.
  const list = more.locator('section', { has: page.getByRole('heading', { name: 'Every month' }) })
  await expect(list.getByRole('columnheader')).toHaveText(['In', 'Out', 'Kept', 'Kept so far'])
  await list.scrollIntoViewIfNeeded()
  expect(await list.getByRole('row').count()).toBeGreaterThan(1)
  await expect(list.getByRole('row').nth(1).getByRole('cell').first()).toHaveText(/^C\$[\d,]+\.\d\d$/)
  expect(await more.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  // The name of each month fits beside its four amounts.
  const name = list.getByRole('row').nth(1).getByRole('rowheader')
  expect(await name.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  // The categories of the month are still there.
  await expect(more.getByRole('heading', { name: 'Spending' })).toBeVisible()
})

test('the full page of Budgets has the figures of the month and a bar with a pace mark for each budget', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'Only on a phone, with a touch screen.')
  await page.goto('/budgets')
  const hero = page.locator('[data-hero]')
  await expect(page.getByRole('button', { name: 'Show the graph on the full page' })).toBeVisible()
  const box = (await hero.boundingBox())!
  const from = { x: box.x + box.width / 2, y: box.y + 30 }
  await swipe(page, from, { x: from.x + 5, y: from.y + 200 })
  await expect(page.locator('[data-hero][data-expanded]')).toBeVisible()

  const more = page.locator('[data-hero-more]')
  await expect(more.getByText('Budgeted')).toBeVisible()
  await expect(more.getByRole('heading', { name: 'Each budget' })).toBeVisible()
  const bars = more.locator('[data-budget-bar]')
  await expect(bars.first()).toBeVisible()
  expect(await bars.count()).toBeGreaterThan(1)
  await expect(more.locator('[data-budget-bar] [data-pace]')).toHaveCount(await bars.count())
  await expect(more.getByRole('heading', { name: 'Month by month' })).toBeAttached()
  // Nothing is wider than the phone.
  expect(await more.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath('budgets-full-page.png') })
})

test('the full page of Transactions shows, for each account, the key figures of its balance and the end of each month', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'Only on a phone, with a touch screen.')
  await page.goto('/transactions')
  const hero = page.locator('[data-hero]')
  const open = page.locator('[data-hero][data-expanded]')
  const more = page.locator('[data-hero-more]')
  await expect(page.getByRole('table', { name: 'Transactions' }).getByRole('cell').first()).toBeVisible()
  const year = String(new Date().getFullYear())

  for (const [account, symbol] of [
    ['Everyday Chequing', 'C$'],
    ['Rainy Day Savings', 'C$'],
    ['Peso Savings', '₱'],
    ['Pocket Wallet', '₱'],
    ['Travel Card', '$'],
  ] as const) {
    await page.getByRole('button', { name: /^Account: .*Change$/ }).tap()
    await page.getByRole('dialog', { name: 'Which account?' }).getByRole('button', { name: account }).tap()
    await expect(page.getByRole('button', { name: `Account: ${account}. Change` })).toBeVisible()
    const box = (await hero.boundingBox())!
    const from = { x: box.x + box.width / 2, y: box.y + 30 }
    await swipe(page, from, { x: from.x + 5, y: from.y + 200 })
    await expect(open).toBeVisible()

    const amount = new RegExp(`^-?${symbol.replace('$', '\\$')}[\\d,]+\\.\\d\\d$`)
    await expect(more.getByRole('heading', { name: `Balance in ${year}` })).toBeVisible()
    for (const label of ['Start of year', 'Now', 'Change', /^Highest, /, /^Lowest, /, 'In', 'Out', 'Net']) {
      await expect(more.locator('dt', { hasText: label }).first().locator('+ dd')).toHaveText(amount)
    }
    await expect(more.getByRole('heading', { name: 'In and out in' })).toBeVisible()
    await expect(more.getByRole('heading', { name: 'End of each month' })).toBeAttached()
    // A row for each month of the year so far, each with its balance and its change.
    const rows = more.getByRole('table').locator('tbody tr')
    await expect(rows).toHaveCount(new Date().getMonth() + 1)
    await expect(rows.first()).toContainText('Jan')
    for (const cell of await rows.last().getByRole('cell').all()) await expect(cell).toHaveText(amount)
    // The dots of the accounts are still there, and nothing is wider than the screen.
    await expect(hero.getByRole('img', { name: new RegExp(`^${account}, `) })).toBeVisible()
    expect(await more.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
    await page.screenshot({ path: `test-results/transactions-full-page-${account.replaceAll(' ', '-')}.png` })

    await page.getByRole('button', { name: 'Close' }).tap()
    await expect(open).toHaveCount(0)
  }
})
