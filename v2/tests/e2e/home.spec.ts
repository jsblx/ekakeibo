import { expect, test, type Page } from '@playwright/test'
import { symbolOf } from '../../app/data/money.ts'
import { addMadeUpBooks, OWNER } from '../../scripts/made-up-books.ts'
import { rowAction, screenshot, signIn, startApp, type RunningApp } from './running-app.ts'
import { chooseCategory } from './choose-category.ts'

// Home next to the pages it draws from, in the signed-in app. Needs PostgreSQL. The browser has one
// fixed day, on which next month's rent may be entered already.

const TODAY = '2026-12-28'

let app: RunningApp

test.beforeEach(async ({ page }) => {
  app = await startApp((owner) => addMadeUpBooks(owner, { today: TODAY }))
  await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00`))
  await signIn(page, app.origin, OWNER)
})
test.afterEach(() => app.stop())

// An amount as the app writes it: the symbol of its currency right before the number. Where the two
// are set apart, the text as it is laid out has a space between them.
const amount = /-?(?:C\$|₱|\$)\s?[\d,]+\.\d\d/
/** An amount in this currency: "$" alone is the US dollar, not the end of "C$". */
const amountIn = (currency: string) =>
  new RegExp(`(?<!C)${symbolOf(currency).replace('$', '\\$')}\\s?[\\d,]+\\.\\d\\d`)
const hero = (page: Page) => page.locator('[data-hero]')

/** The large figure of the page that is open, once it is there. */
async function figure(page: Page) {
  const large = hero(page).locator('dd').first()
  await expect(large).toContainText(amount)
  return (await large.innerText()).replaceAll(/\s+/g, '')
}

// Until its heading is there, the page before is still on the screen, and a figure read now would be its figure.
const arrived = (page: Page, name: string) =>
  expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible()

async function openPage(page: Page, name: string) {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true }).click()
  await arrived(page, name)
}

/** What Home says was kept: the row, and the bars, which this changes to. */
async function thisMonth(page: Page, year = '2026') {
  // The name of the graph that shows: a tap goes to the other one.
  const line = page.getByRole('button', { name: 'In the accounts', exact: true })
  await expect(page.getByRole('group', { name: 'Graph' })).toBeVisible()
  if (await line.isVisible()) await line.click()
  const kept = page.getByRole('link', { name: /^Kept/ })
  const bars = page.getByRole('img', { name: new RegExp(`^Kept in each month of ${year}, in CAD`) })
  await expect(bars).toBeVisible()
  return { kept: await kept.innerText(), bars: (await bars.getAttribute('aria-label'))! }
}

interface Payment {
  date: string
  description: string
  out: string
  category?: string
  /** As the dialog names it, with its currency. */
  account?: string
  /** `out` came in instead of being paid. */
  received?: boolean
}

/** On the page that is open, which is Transactions here. */
async function addPayment(page: Page, payment: Payment) {
  const { date, description, out, category, account = 'Everyday Chequing (CAD)', received } = payment
  await page.getByRole('button', { name: 'Add transaction' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Date').fill(date)
  await dialog.getByLabel('What for').fill(description)
  await dialog.getByLabel('Account').selectOption({ label: account })
  if (category) await chooseCategory(dialog.getByLabel('Category'), category)
  if (received) await dialog.getByRole('radio', { name: /^Received in/ }).check()
  await dialog.getByLabel(`Amount in ${account.slice(-4, -1)}`).fill(out)
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toHaveCount(0)
}

const number = (text: string) => Number(amount.exec(text)![0].replaceAll(/[^\d.-]/g, ''))

test('the rent of 1 January is in the balance on Transactions, but not yet in any figure of Home', async ({ page }) => {
  const balance = await figure(page)
  const month = await thisMonth(page)

  await openPage(page, 'Transactions')
  await addPayment(page, { date: '2027-01-01', description: 'Rent', out: '1800' })
  // The balance on Transactions has it.
  await expect.poll(async () => number(await figure(page))).toBeCloseTo(number(balance) - 1800, 2)
  const after = await figure(page)
  await openPage(page, 'Home')
  expect(await figure(page)).toBe(balance)
  expect(await thisMonth(page)).toEqual(month)
  await screenshot(page, 'home-rent-entered')

  // In January it counts, and there is no month before it in the year.
  await page.clock.setFixedTime(new Date('2027-01-03T12:00:00'))
  await page.goto(app.origin)
  expect(await figure(page)).toBe(after)
  await expect(hero(page)).toContainText(/-C\$1,800\.00 this month/)
  await thisMonth(page, '2027')
  await expect(hero(page)).toContainText(/-C\$1,800\.00 in Jan so far/)
  await expect(hero(page)).not.toContainText('in Dec')
  await expect(page.getByRole('link', { name: /^Kept/ })).toContainText('1,800.00')
  await screenshot(page, 'home-january')
})

test('with the server, the five entries of the bar fit a narrow phone', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'The bar at the bottom is only on a phone.')
  const bar = page.getByRole('navigation', { name: 'Main' })
  const links = bar.locator('a').filter({ visible: true })
  await expect(links).toHaveText(['Home', 'Budgets', 'Cash Flow', 'Transactions', 'More'])
  await expect(bar.locator('[aria-current="page"]')).toHaveText('Home')

  for (const width of [320, 360]) {
    await page.setViewportSize({ width, height: 700 })
    await expect(hero(page)).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow, `Home scrolls sideways at ${width}px`).toBeLessThanOrEqual(0)
    const edges = await links.evaluateAll((all) =>
      all.map((link) => {
        const range = document.createRange()
        range.selectNodeContents(link.lastChild!)
        const { left, right } = range.getBoundingClientRect()
        return { left, right }
      }),
    )
    expect(edges[0]!.left, `at ${width}px`).toBeGreaterThanOrEqual(0)
    for (let i = 1; i < edges.length; i++) expect(edges[i]!.left, `at ${width}px`).toBeGreaterThan(edges[i - 1]!.right)
    expect(edges.at(-1)!.right, `at ${width}px`).toBeLessThanOrEqual(width)
  }
})

test('after payments are added on Transactions, going back to Home shows the new figures', async ({ page }) => {
  const balance = await figure(page)
  const month = await thisMonth(page)
  const budgets = page.getByRole('link', { name: /in the budgets|Over the budgets/ })
  const before = await budgets.innerText()

  await openPage(page, 'Transactions')
  await addPayment(page, { date: TODAY, description: 'Market run', out: '1000', category: 'Groceries' })
  await addPayment(page, { date: TODAY, description: 'Kite string', out: '1' })
  await openPage(page, 'Home')
  await expect.poll(async () => number(await figure(page))).toBeCloseTo(number(balance) - 1001, 2)
  await expect.poll(async () => (await thisMonth(page)).kept).not.toBe(month.kept)
  expect((await thisMonth(page)).bars).not.toBe(month.bars)
  await expect(budgets).not.toHaveText(before, { useInnerText: true })

  // Each is what the page behind it has.
  const home = { balance: await figure(page), budgets: await budgets.innerText() }
  await page.getByRole('link', { name: /^Kept/ }).click()
  await expect(page).toHaveURL(`${app.origin}/cash-flow?currency=CAD`)
  await arrived(page, 'Cash Flow')
  const flow = await figure(page)
  await openPage(page, 'Home')
  const kept = (await thisMonth(page)).kept
  expect(kept).toContain(/[\d,]+\.\d\d/.exec(flow)![0])
  await budgets.click()
  await expect(page).toHaveURL(`${app.origin}/budgets?currency=CAD`)
  await arrived(page, 'Budgets')
  expect(home.budgets).toContain(/[\d,]+\.\d\d/.exec(await figure(page))![0])
  await openPage(page, 'Transactions')
  expect(await figure(page)).toBe(home.balance)
})

/** Chooses another currency on Home, which shows CAD. */
async function homeIn(page: Page, currency: string) {
  await page.getByRole('button', { name: 'Currency: CAD. Change' }).click()
  await page.getByRole('dialog').getByRole('button', { name: currency }).click()
  await expect(hero(page).locator('dd').first()).toContainText(amountIn(currency))
}

test('with PHP chosen, each link opens its page on the PHP figure', async ({ page }) => {
  for (const [name, address, heading] of [
    [/^Kept/, '/cash-flow', 'Cash Flow'],
    [/in the budgets|Over the budgets/, '/budgets', 'Budgets'],
  ] as const) {
    await openPage(page, 'Home')
    await homeIn(page, 'PHP')
    const row = page.getByRole('link', { name })
    await expect(row).toContainText(/[\d,]+\.\d\d/)
    // The last amount of a row is its figure.
    const shown = (await row.innerText()).match(/[\d,]+\.\d\d/g)!.at(-1)!
    await row.click()
    await expect(page).toHaveURL(`${app.origin}${address}?currency=PHP`)
    await arrived(page, heading)
    await expect(hero(page).locator('dd').first()).toContainText('₱')
    expect(await figure(page), address).toContain(shown)
    await screenshot(page, `home-leads-to${address.replaceAll('/', '-')}`, { fullPage: false })
  }
})

test('the line about the end of the year opens the Forecast page, which has the same amount', async ({ page }) => {
  for (const currency of ['CAD', 'PHP']) {
    await openPage(page, 'Home')
    if (currency !== 'CAD') await homeIn(page, currency)
    const row = page.getByRole('link', { name: new RegExp(`^${currency} at the end of 2026`) })
    await expect(row).toContainText(amount)
    // The text of the row has the amount with the symbol of its currency.
    const shown = amount.exec((await row.textContent())!)![0].replaceAll(/\s+/g, '')
    await screenshot(page, `home-year-end-${currency}`)
    await row.click()
    await expect(page).toHaveURL(`${app.origin}/reports/forecast?currency=${currency}`)
    await expect(hero(page)).toContainText('at the end of 2026')
    expect(await figure(page)).toBe(shown)
  }
})

test('the line about what has no category opens Transactions, which has the same number', async ({ page }) => {
  const row = page.getByRole('link', { name: /without a category$/ })
  await expect(row).toBeVisible()
  const count = /^[\d,]+/.exec(await row.innerText())![0]
  await screenshot(page, 'home-to-look-at')
  await row.click()
  await expect(page).toHaveURL(`${app.origin}/transactions?category=none`)
  await expect(page.getByText(new RegExp(`^${count} transactions?(?![a-z])`))).toBeVisible()
  await screenshot(page, 'home-leads-to-no-category', { fullPage: false })
})

test('the lines about pairs and category rules open their pages, which have the same numbers', async ({ page }) => {
  // The made-up books suggest nothing. A pair: the same amount out of one account and into another.
  await openPage(page, 'Transactions')
  const savings = 'Rainy Day Savings (CAD)'
  await addPayment(page, { date: TODAY, description: 'To the jar', out: '1234.56' })
  await addPayment(page, { date: TODAY, description: 'From daily', out: '1234.56', account: savings, received: true })
  // A rule: the category of the same merchant corrected twice.
  for (const description of ['Harbour Books 11', 'Harbour Books 12']) {
    await addPayment(page, { date: TODAY, description, out: '12' })
    const row = page.getByRole('row').filter({ hasText: description })
    await rowAction(page, row, new RegExp(`^Edit ${description},`), 'Edit')
    const dialog = page.getByRole('dialog')
    await chooseCategory(dialog.getByLabel('Category'), 'Groceries')
    await dialog.getByRole('button', { name: 'Save', exact: true }).click()
    await expect(dialog).toHaveCount(0)
  }

  for (const { line, address, heading, ofOne } of [
    { line: /pairs? that looks? like/, address: '/transfers', heading: 'Transfers', ofOne: /^Not a transfer: / },
    {
      line: /category rules? suggested$/,
      address: '/category-rules',
      heading: 'Category rules',
      ofOne: /^Dismiss the suggested rule: /,
    },
  ]) {
    await page.goto(app.origin)
    const row = page.getByRole('link', { name: line })
    await expect(row).toBeVisible()
    const count = Number(/^\d+/.exec(await row.innerText())![0])
    expect(count).toBeGreaterThan(0)
    await screenshot(page, `home-suggests${address}`.replaceAll('/', '-'))
    await row.click()
    await expect(page).toHaveURL(`${app.origin}${address}`)
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
    // A stacked row has its buttons in the menu that holding it opens, not in the list.
    if (test.info().project.use.isMobile) {
      const list = page.getByRole('table', { name: /suggest/i })
      await expect(list.locator('[data-row-button]')).toHaveCount(count)
    } else await expect(page.getByRole('button', { name: ofOne })).toHaveCount(count)
    await screenshot(page, `home-leads-to${address}`.replaceAll('/', '-'))
  }
})

test('Home asks only for what it shows and changes nothing', async ({ page, isMobile }) => {
  // All is asked for, so that nothing of this first opening is counted below.
  await expect(page.getByRole('link', { name: /^CAD at the end of 2026/ })).toBeVisible()
  const requests: string[] = []
  const lists: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/')) requests.push(`${request.method()} ${pathname}`)
    if (pathname === '/api/transactions') lists.push(new URL(request.url()).search)
  })
  const forecasts = () => requests.filter((one) => one === 'GET /api/reports/forecast').length
  // Opened again, so that what it asks for on opening is seen.
  await page.reload()
  // Nothing is suggested in the made-up books: only what has no category is to look at.
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([
    'December so far',
    'Budgets low or over',
    'Where this is going',
    'To look at',
  ])
  for (const name of ['CAD', 'PHP', 'USD']) {
    await page.getByRole('button', { name: /^Currency: / }).click()
    await page.getByRole('dialog').getByRole('button', { name }).click()
    await expect(hero(page).locator('dd').first()).toContainText(amountIn(name))
    await expect(page.getByRole('region', { name: 'Budgets low or over' })).not.toContainText('Loading…')
    await expect(page.getByRole('link', { name: new RegExp(`^${name} at the end of 2026`) })).toBeVisible()
    // Once for each currency that has been shown.
    if (name !== 'USD') expect(forecasts()).toBe(name === 'CAD' ? 1 : 2)
    // Adding a transaction is the only thing that can be added here.
    await expect(page.getByRole('main').getByRole('button', { name: /^add /i })).toHaveCount(1)
    await expect(page.getByRole('main').getByRole('button', { name: 'Add transaction' })).toBeVisible()
    await expect(page.getByRole('main').getByRole('link', { name: /add|edit|delete/i })).toHaveCount(0)
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
  expect(requests).toContain('GET /api/budgets')
  // Each once, and not again for another currency.
  for (const list of ['transfer-suggestions', 'rule-suggestions']) {
    expect(requests.filter((one) => one === `GET /api/${list}`)).toHaveLength(1)
  }
  // Of the reports only the year ahead, and of the transactions only the count of those without a category, once.
  // A phone also has the pages of the bar drawn ahead for the swipe: Transactions asks for its list, once.
  expect(requests.filter((one) => /reports(?!\/forecast)/.test(one))).toEqual([])
  expect(lists.sort()).toEqual(isMobile ? ['', '?category=none'] : ['?category=none'])
  expect(requests.filter((one) => !one.startsWith('GET '))).toEqual([])
})

test('a transaction added on Home is in the currency that Home shows', async ({ page }) => {
  await homeIn(page, 'PHP')
  const balance = number(await figure(page))
  await page.getByRole('button', { name: 'Add transaction' }).click()
  const dialog = page.getByRole('dialog')
  const offered = dialog.getByLabel('Account').locator('option')
  await expect(offered.first()).toContainText('(PHP)')
  for (const name of await offered.allInnerTexts()) expect(name).toContain('(PHP)')
  await screenshot(page, 'home-add-php', { fullPage: false })
  await dialog.getByLabel('What for').fill('Kite string')
  await dialog.getByLabel('Amount in PHP').fill('100')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(async () => number(await figure(page))).toBeCloseTo(balance - 100, 2)
  await expect(hero(page).locator('dd').first()).toContainText('₱')
})

for (const { currency, account, out } of [
  { currency: 'CAD', account: 'Everyday Chequing (CAD)', out: '5000' },
  { currency: 'PHP', account: 'Pocket Wallet (PHP)', out: '90000' },
]) {
  test(`a ${currency} budget on Home offers what Budgets does, and has the same amount there`, async ({ page, isMobile }) => {
    // Spent over its budget, so that there is a row for certain.
    await openPage(page, 'Transactions')
    await addPayment(page, { date: TODAY, description: 'Market run', out, category: 'Groceries', account })
    await openPage(page, 'Home')
    if (currency !== 'CAD') await homeIn(page, currency)

    const group = page.getByRole('region', { name: 'Budgets low or over' })
    const row = group.getByRole('row').filter({ hasText: /^Groceries/ })
    await expect(row).toContainText(/[\d,]+\.\d\d\s*over/)
    // The amount of the row: a table has it among its columns, a stacked row on the right.
    const shown = /[\d,]+\.\d\d over/.exec((await row.innerText()).replaceAll(/\s+/g, ' '))![0]

    // In the made-up books the CAD one is a favourite already, the PHP one is not. It is turned over.
    const was = currency === 'CAD'
    if (was) await expect(row).toContainText('favourite')
    else await expect(row).not.toContainText('favourite')
    const entry = was ? 'Remove from favourites' : 'Add to favourites'

    if (isMobile) {
      const tap = row.getByRole('button', { name: 'Groceries', exact: true })
      await tap.click()
      await expect(row).toContainText('Counts for')
      await expect(page).toHaveURL(`${app.origin}/`)
      // Held, and let go: the menu, and the row stays as it was. At its top: the details lie over the rest.
      await tap.click({ delay: 800, position: { x: 20, y: 10 } })
      const menu = page.getByRole('dialog', { name: 'Actions for Groceries' })
      for (const name of [entry, 'See transactions', 'Edit budget', 'Delete budget…']) {
        await expect(menu.getByRole('button', { name })).toBeVisible()
      }
      await screenshot(page, `home-budget-menu-${currency}`, { fullPage: false })
      await menu.getByRole('button', { name: entry }).click()
    } else {
      for (const name of ['See transactions', 'Edit budget', 'Delete budget']) {
        await expect(row.getByRole('button', { name: `${name}: Groceries (${currency})` })).toBeVisible()
      }
      const toggle = row.getByRole('button', { name: `Favourite: Groceries (${currency})` })
      await expect(toggle).toHaveAttribute('aria-pressed', String(was))
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-pressed', String(!was))
    }
    if (was) await expect(row).not.toContainText('favourite')
    else await expect(row).toContainText('favourite')
    await screenshot(page, `home-budgets-${currency}`)

    await page.getByRole('link', { name: /in the budgets|Over the budgets/ }).click()
    await expect(page).toHaveURL(`${app.origin}/budgets?currency=${currency}`)

    const budgets = page.getByRole('table', { name: 'Budgets' })
    // Its own name, which the favourite mark and the period follow.
    const there = budgets.getByRole('row').filter({ hasText: /^Groceries/ })
    await expect(there).toContainText(shown)
    if (was) await expect(there).not.toContainText('favourite')
    else await expect(there).toContainText('favourite')
    if (isMobile) await expect(hero(page)).toContainText(amountIn(currency))
    else await expect(page.getByRole('button', { name: `Currency: ${currency}. Change` })).toBeVisible()
  })
}
