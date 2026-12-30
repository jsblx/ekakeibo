import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { today } from '../../app/data/dates.ts'
import { addMadeUpBooks, MEMBER, OWNER } from '../../scripts/made-up-books.ts'
import {
  expectGoodLayout,
  hold,
  openAccounts,
  rowAction,
  screenshot,
  searchField,
  signIn,
  startApp,
  type RunningApp,
} from './running-app.ts'

// Everything that needs the server, on five years of made-up data. The tests share it, so each one
// works with records of its own.

let app: RunningApp
/** The session of the owner: signing in again for each test would reach the limit for that. */
let session: Awaited<ReturnType<BrowserContext['cookies']>> = []
const problems: string[] = []

test.beforeAll(async () => {
  session = []
  app = await startApp((owner) => addMadeUpBooks(owner, { today: today() }))
})
test.afterAll(() => app?.stop())

test.beforeEach(async ({ page }) => {
  problems.length = 0
  page.on('console', (message) => ['error', 'warning'].includes(message.type()) && problems.push(message.text()))
  page.on('pageerror', (error) => problems.push(error.message))
  if (session.length === 0) {
    await signIn(page, app.origin, OWNER)
    session = await page.context().cookies()
  } else {
    await page.context().addCookies(session)
    await page.goto(app.origin)
    await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible()
  }
})
test.afterEach(() => expect(problems).toEqual([]))

/** The bar of a phone has only some of the pages; the others are behind "More". */
async function open(page: Page, name: string) {
  const link = page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true })
  if (!(await link.isVisible())) await page.getByRole('link', { name: 'More', exact: true }).click()
  await page.getByRole('link', { name, exact: true }).filter({ visible: true }).click()
  await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible()
}

const row = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text })

/** The reports are chosen in the title. */
async function openReport(page: Page, name: string) {
  await page.getByRole('button', { name: /^Report: / }).click()
  await page.getByRole('navigation', { name: 'Reports' }).getByRole('link', { name }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

test('all pages show their data, fit the screen and can be tapped', async ({ page }) => {
  for (const name of ['Budgets', 'Cash Flow', 'Transactions', 'Projects', 'Categories']) {
    await open(page, name)
    await expect(page.getByRole('table').getByRole('cell').first()).toBeVisible()
    await expectGoodLayout(page)
    await screenshot(page, name.toLowerCase().replace(' ', '-'), { fullPage: false })
  }
  await page.goto(`${app.origin}/more`)
  await expect(page.getByRole('heading', { name: 'More' })).toBeVisible()
  await screenshot(page, 'more', { fullPage: false })
})

test('"Rename" and "Sign out" under "You" stand apart on a wide screen', async ({ page, isMobile }) => {
  await page.goto(`${app.origin}/more`)
  const you = page.getByRole('table', { name: 'You' })
  await expect(you.getByRole('cell').first()).toBeVisible()
  const rename = you.getByRole('button', { name: 'Rename', exact: true })
  const signOut = you.getByRole('button', { name: 'Sign out', exact: true })
  if (isMobile) {
    // There, holding the row offers both.
    await expect(rename).toBeHidden()
    await expect(signOut).toBeHidden()
    return
  }
  const left = (await rename.boundingBox())!
  const right = (await signOut.boundingBox())!
  expect(right.y).toBe(left.y)
  expect(right.x - (left.x + left.width)).toBeGreaterThanOrEqual(8)
})

test('home shows what there is in each currency, and leads to the pages behind it', async ({ page, isMobile }) => {
  await open(page, 'Home')
  const figure = page.locator('[data-hero] dd')
  await expect(figure).toContainText(/C\$[\d,]+\.\d\d/)
  await expect(page.locator('[data-hero]')).toContainText('in 2 accounts')
  await expect(page.getByRole('img', { name: /^Money in CAD accounts at the end of each month/ })).toBeVisible()
  await expect(page.getByRole('region', { name: 'Where this is going' })).toContainText(/CAD at the end of \d{4}/)
  await page.getByRole('button', { name: 'In the accounts', exact: true }).click()
  await expect(page.getByRole('img', { name: /^Kept in each month of \d{4}, in CAD/ })).toBeVisible()
  // Nothing is suggested in these books: "To look at" has only what has no category.
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([
    / so far$/,
    'Budgets low or over',
    'Where this is going',
    'To look at',
  ])
  // Its figure too, so that the layout and the screenshot have it.
  await expect(page.getByRole('link', { name: /at the end of \d{4}/ })).toBeVisible()
  await expectGoodLayout(page)
  await screenshot(page, 'home')

  // The currency goes with the person to the page behind a row.
  await page.getByRole('button', { name: 'Currency: CAD. Change' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'PHP' }).click()
  await expect(figure).toContainText(/₱[\d,]+\.\d\d/)
  await page.getByRole('link', { name: /^Kept/ }).click()
  await expect(page).toHaveURL(/\/cash-flow\?currency=PHP$/)
  await open(page, 'Home')
  await page.getByRole('button', { name: 'Currency: CAD. Change' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'PHP' }).click()
  await page.getByRole('link', { name: /in the budgets|Over the budgets/ }).click()
  await expect(page).toHaveURL(/\/budgets\?currency=PHP$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Budgets' })).toBeVisible()
  if (isMobile) await expect(page.locator('[data-hero]')).toContainText('₱')
  else await expect(page.getByRole('button', { name: 'Currency: PHP. Change' })).toBeVisible()
})

test('each report shows its figures', async ({ page, isMobile }) => {
  await open(page, 'Reports')
  for (const [tab, table] of [
    ['By month', 'Actual by month'],
    ['Forecast', 'Forecast'],
    ['Year on year', 'Year on year'],
    ['Cost ratios', 'Cost ratios'],
    ['3-month trend', 'Three-month trend'],
  ] as const) {
    await openReport(page, tab)
    // On a phone, the report by month lists its months instead of the table.
    const name = tab === 'By month' && isMobile ? 'Kept each month' : table
    await expect(page.getByRole('table', { name }).getByRole('cell').first()).toBeVisible()
    await expect(page.locator('main')).toContainText(/C\$[\d,]+\.\d\d/)
    await expectGoodLayout(page)
    await screenshot(page, `report-${table.toLowerCase().replaceAll(' ', '-')}`, { fullPage: false })
  }

  // This year is never over, also in December.
  await openReport(page, 'By month')
  const thisYear = Number(today().slice(0, 4))
  const months = page.getByRole('table', { name: 'Kept each month' })
  if (isMobile) {
    // Only the months that have begun.
    await expect(months.locator('[data-row-button]')).toHaveCount(Number(today().slice(5, 7)))
    await expect(months).toContainText('so far')
    await expect(page.getByText('opens on a bigger screen')).toBeVisible()
  } else {
    await expect(page.getByText('Year to date')).toBeVisible()
  }
  await expect(page.getByText('Cash now')).toBeVisible()

  // The choice stays when moving to another report.
  await page.getByRole('button', { name: 'Currency: CAD. Change' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'PHP' }).click()
  await openReport(page, 'By month')
  await page.getByRole('button', { name: 'Filter' }).click()
  await page.getByLabel('Year').selectOption(String(thisYear - 1))
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByText(isMobile ? `Cash after ${thisYear - 1}` : 'Whole year')).toBeVisible()
  await expect(page.getByRole('table')).toContainText(/₱[\d,]+\.\d\d/)
  await expect(page.getByRole('table')).not.toContainText('CAD')
  if (isMobile) {
    await expect(months.locator('[data-row-button]')).toHaveCount(12)
    await expect(months).not.toContainText('so far')
    await expectGoodLayout(page)
    await screenshot(page, 'report-months')

    // A tap shows the figures, and holding leads to the month in Cash Flow.
    const march = months.getByRole('button', { name: 'Mar', exact: true })
    await march.click()
    await expect(months).toContainText('Money at the end')
    // On its name: the middle of an open row is taken by its figures.
    await march.click({ delay: 600, position: { x: 30, y: 20 } })
    await page.getByRole('dialog').getByRole('button', { name: 'See this month' }).click()
    await expect(page).toHaveURL(new RegExp(`/cash-flow\\?month=${thisYear - 1}-03&currency=PHP$`))
    await expect(page.locator('[data-hero]')).toContainText('₱')
    await expect(page.getByRole('button', { name: /^Month: / })).toContainText(`March ${thisYear - 1}`)
    await open(page, 'Cash Flow')
    await expect(page).toHaveURL(/\/cash-flow$/)
    await expect(page.getByRole('button', { name: /^Month: / })).not.toContainText(String(thisYear - 1))
  } else {
    const matrix = page.getByRole('table')
    const before = (await matrix.getByRole('rowheader').first().boundingBox())!.x
    await matrix.evaluate((element) => element.scrollTo(700, 150))
    await expect.poll(async () => (await matrix.getByRole('rowheader').first().boundingBox())!.x).toBe(before)
    const cut = await matrix
      .getByRole('cell')
      .evaluateAll((cells) => cells.filter((cell) => cell.scrollWidth > cell.clientWidth).map((cell) => cell.textContent))
    expect(cut).toEqual([])
    await screenshot(page, 'report-scrolled', { fullPage: false })
  }
})

test('a transaction can be added, changed and deleted, and the balance follows', async ({ page }) => {
  await open(page, 'Transactions')
  await page.getByRole('button', { name: 'Add transaction' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('What for').fill('Kite string')
  await dialog.getByLabel('Account').selectOption({ label: 'Pocket Wallet (PHP)' })
  await dialog.getByLabel('Category').selectOption('Groceries')
  await dialog.getByLabel('Amount in PHP').fill('1.234')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByRole('alert')).toContainText('number')
  await dialog.getByLabel('Amount in PHP').fill('12.50')
  await expectGoodLayout(page)
  await screenshot(page, 'add-transaction', { fullPage: false })
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toHaveCount(0)
  const added = row(page, 'Kite string')
  await expect(added).toContainText(/-₱12\.50/)
  await expect(added).toContainText('Groceries')
  // With all accounts, a phone shows no running balance.
  await page.getByRole('button', { name: /^Account: / }).click()
  await page.getByRole('dialog').getByRole('button', { name: /^Pocket Wallet/ }).click()
  await expect(page.getByRole('button', { name: 'Account: Pocket Wallet. Change' })).toBeVisible()
  await expect(added.getByText(/^Balance/)).toBeVisible()

  // With one account, the code is only read out, so it is not in the text as it is on the screen.
  const balance = async () => Number(/Balance (-?)₱([\d,.]+)/.exec((await added.textContent())!)!.slice(1).join('').replaceAll(',', ''))
  const before = await balance()
  await rowAction(page, added, /Edit Kite string/, 'Edit')
  await dialog.getByLabel('Amount in PHP').fill('2.50')
  await dialog.getByLabel('Paid or received').selectOption('Received in PHP')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(added).toContainText(/\+₱2\.50/)
  await expect.poll(balance).toBeCloseTo(before + 15, 2)

  await rowAction(page, added, /Edit Kite string/, 'Edit')
  await dialog.getByRole('button', { name: 'Delete…' }).click()
  await expect(dialog).toContainText('cannot be undone')
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(added).toHaveCount(0)
})

test('an account, a category and a budget can be added, and used at once', async ({ page }) => {
  await open(page, 'Categories')
  await page.getByRole('button', { name: 'Add category' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(/^Item/).fill('Kites')
  await dialog.getByLabel(/^Category it/).fill('Hobbies')
  await expect(dialog.getByLabel('Code')).toHaveValue('Outflow:Kites')
  await expectGoodLayout(page)
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(row(page, 'Outflow:Kites')).toBeVisible()

  await open(page, 'Budgets')
  await page.getByRole('button', { name: 'Add budget' }).click()
  await dialog.getByLabel('Category').selectOption('Kites')
  await dialog.getByLabel('Type').selectOption('Yearly')
  await dialog.getByLabel('CAD for a year').fill('1200')
  await expectGoodLayout(page)
  await screenshot(page, 'add-budget', { fullPage: false })
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toHaveCount(0)
  await (await searchField(page, 'Search items')).fill('kites')
  await expect(row(page, 'Kites')).toContainText('Yearly')
  await expect(row(page, 'Kites')).toContainText(/C\$1,200\.00/)
  await expect(row(page, 'Kites')).toContainText('0%')

  // A second one for the same is refused in words. The header has the field until the search ends.
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: 'Add budget' }).click()
  await dialog.getByLabel('Category').selectOption('Kites')
  await dialog.getByLabel('CAD for a month').fill('5')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  problems.length = 0 // The browser logs the refusal, a 409, by itself.
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  await (await searchField(page, 'Search items')).fill('kites')
  await rowAction(page, row(page, 'Kites'), /Edit budget/, 'Edit budget')
  await dialog.getByRole('button', { name: 'Delete…' }).click()
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByText('No budgets match.')).toBeVisible()

  await openAccounts(page)
  await page.getByRole('button', { name: 'Add account' }).click()
  await dialog.getByLabel('Name').fill('Kite fund')
  await dialog.getByLabel(/Balance before/).fill('-75.25')
  await dialog.getByRole('button', { name: 'Add account' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Accounts' })).toContainText(/-C\$75\.25/)
  await expectGoodLayout(page)
})

test('cash flow leaves out what is zero', async ({ page, isMobile }) => {
  await open(page, 'Cash Flow')
  // A phone has no arrows: the month is chosen in the title.
  if (isMobile) {
    await page.getByRole('button', { name: /^Month: / }).click()
    const dialog = page.getByRole('dialog')
    const months = dialog.locator('button[aria-pressed]')
    // The month before this one, which in January is in the year before.
    if ((await months.count()) > 1) await months.nth((await months.count()) - 2).click()
    else {
      await dialog.getByRole('button', { name: 'Previous year' }).click()
      await months.last().click()
    }
  } else await page.getByRole('button', { name: 'Previous month' }).click()
  await expect(page.locator('[aria-busy=true]')).toHaveCount(0)
  // There is a category Insurance, in which nothing ever happened.
  await (await searchField(page, 'Search items')).fill('in')
  await expect(row(page, 'Dining out').first()).toBeVisible()
  await expect(row(page, 'Insurance')).toHaveCount(0)
})

test('cash flow shows what came in and what was spent apart, also under one category name', async ({ page, isMobile }) => {
  const dialog = page.getByRole('dialog')
  for (const [item, type, amount] of [
    ['Stall rent', 'Spending', '70'],
    ['Stall sales', 'Income', '120'],
  ] as const) {
    await open(page, 'Categories')
    await page.getByRole('button', { name: 'Add category' }).click()
    await dialog.getByLabel(/^Item/).fill(item)
    await dialog.getByLabel(/^Category it/).fill('Market')
    await dialog.getByLabel('Type').selectOption(type)
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toHaveCount(0)
    await open(page, 'Transactions')
    await page.getByRole('button', { name: 'Add transaction' }).click()
    await dialog.getByLabel('What for').fill(item)
    await dialog.getByLabel('Account').selectOption({ label: 'Pocket Wallet (PHP)' })
    await dialog.getByLabel('Category').selectOption(item)
    await dialog.getByLabel('Amount in PHP').fill(amount)
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toHaveCount(0)
  }

  await open(page, 'Cash Flow')
  await (await searchField(page, 'Search items')).fill('stall')
  const firstCells = () =>
    page
      .locator('[data-index]')
      .evaluateAll((rows) =>
        rows.map((element) => element.querySelector('[role=cell]')!.textContent.replaceAll('\u00a0', ' ')),
      )
  // A phone has the spending by category first; a table has the income first.
  await expect.poll(firstCells).toEqual(
    isMobile
      ? ['Spending-₱70.00', 'Market-₱70.00', 'Stall rent', 'Income₱120.00', 'Stall sales']
      : ['Income · Market+₱120.00', 'Stall sales', 'Spending · Market-₱70.00', 'Stall rent'],
  )

  // As favourites they share a heading, which still has a sum for each.
  await rowAction(page, row(page, 'Stall sales'), 'Favourite: Stall sales (PHP)', 'Add to favourites')
  await expect.poll(async () => (await firstCells())[0]).toContain('Favourites')
  await rowAction(page, row(page, 'Stall rent'), 'Favourite: Stall rent (PHP)', 'Add to favourites')
  await expect.poll(firstCells).toEqual([
    'FavouritesIncome +₱120.00Spending -₱70.00Reorder',
    'Stall sales',
    'Stall rent',
  ])
  await expectGoodLayout(page)
  await page.getByLabel('Search items').fill('')
  await expect(row(page, 'Salary').first()).toBeVisible()
  await expectGoodLayout(page)
  await screenshot(page, 'cash-flow-both-kinds', { fullPage: false })
})

test('cash flow has one figure with three graphs, and leads from a row to its transactions', async ({ page, isMobile }) => {
  await open(page, 'Cash Flow')
  const hero = page.locator('[data-hero]')
  await expect(hero).toContainText(/kept|more out than in/)
  await screenshot(page, 'cash-flow-in-and-out', { fullPage: false })
  // A tap on the green area goes to the other graph.
  await hero.click({ position: { x: 200, y: 30 } })
  await expect(hero.getByRole('button', { name: 'Monthly' })).toBeVisible()
  await expect(hero.getByRole('img', { name: /^Kept in each month of / })).toBeVisible()
  await expectGoodLayout(page)
  await screenshot(page, 'cash-flow-month-by-month', { fullPage: false })
  // A tap on the name goes on, to the waffle.
  await hero.getByRole('button', { name: 'Monthly' }).click()
  await expect(hero.getByRole('img', { name: 'Spending by category' })).toBeVisible()
  await expectGoodLayout(page)
  await screenshot(page, 'cash-flow-breakdown', { fullPage: false })

  await page.getByRole('button', { name: /^Month: / }).click()
  await expectGoodLayout(page)
  await screenshot(page, 'cash-flow-months', { fullPage: false })
  await page.keyboard.press('Escape')

  if (!isMobile) return
  // Whole rows on the first screen, headings not counted. The proposal's goal is eight, without
  // favourites; here two of them have a heading of their own, which leaves room for seven.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'Breakdown' }).click()
  const barTop = (await page.getByRole('navigation', { name: 'Main' }).boundingBox())!.y
  await expect
    .poll(async () => {
      const boxes = await page
        .locator('[data-index]:has(button)')
        // The heading of the favourites has a button too.
        .filter({ hasNotText: 'Favourites' })
        .evaluateAll((rows) => rows.map((element) => element.getBoundingClientRect().bottom))
      return boxes.filter((bottom) => bottom <= barTop).length
    })
    .toBeGreaterThanOrEqual(7)
  await screenshot(page, 'cash-flow-phone', { fullPage: false })

  const category = page.locator('[data-index] button[aria-expanded]').filter({ hasText: 'Food' })
  await category.click()
  await expect(category).toHaveAttribute('aria-expanded', 'true')
  const item = row(page, 'Dining out').first()
  await item.click()
  await expect(item).toContainText('Share of spending')
  // The rows below make room for what has opened.
  await expect
    .poll(() =>
      page.locator('[data-index]').evaluateAll((rows) => {
        const boxes = rows.map((element) => element.getBoundingClientRect())
        return boxes.filter((box, i) => i > 0 && box.top < boxes[i - 1]!.bottom - 1).length
      }),
    )
    .toBe(0)
  await screenshot(page, 'cash-flow-open', { fullPage: false })
  const count = Number((await item.locator('dd').last().innerText()).trim())
  await hold(item)
  await page.getByRole('dialog').getByRole('button', { name: 'See transactions' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Transactions' })).toBeVisible()
  await expect(page.getByText(/^Showing: .*Dining out, [A-Z]{3}, /)).toBeVisible()
  await expect(page.locator('main')).toContainText(`${count} transaction`)
  await expectGoodLayout(page)
})

test('favourites come first and can be put in order', async ({ page, isMobile }) => {
  await open(page, 'Budgets')
  const names = () =>
    page.locator('[data-index]').evaluateAll((rows) =>
      rows.slice(0, 5).map((element) => element.querySelector('[role=cell]')!.textContent),
    )
  await expect.poll(async () => (await names()).slice(1, 4)).toEqual([
    expect.stringContaining('Groceries'),
    expect.stringContaining('Dining out'),
    expect.stringContaining('Salary'),
  ])
  // A table has a mode to reorder in; a stacked row has the moves in its menu.
  if (!isMobile) await page.getByRole('button', { name: 'Reorder' }).click()
  await rowAction(page, row(page, 'Salary'), 'Move Salary (CAD) up', 'Move up')
  await expect.poll(async () => (await names())[2]).toContain('Salary')
  await screenshot(page, 'reorder', { fullPage: false })
  if (!isMobile) await page.getByRole('button', { name: 'Done' }).click()
  await rowAction(page, row(page, 'Dining out'), 'Favourite: Dining out (CAD)', 'Remove from favourites')
  // Not a favourite any more: after the two that are left comes the first category.
  await expect.poll(async () => (await names())[3]).not.toContain('Dining out')
  if (!isMobile) {
    const star = page.getByRole('button', { name: 'Favourite: Dining out (CAD)' })
    await expect(star).toHaveAttribute('aria-pressed', 'false')
  }

  // Kept on the server, so also after a reload.
  await page.reload()
  await expect.poll(async () => (await names()).slice(1, 3)).toEqual([
    expect.stringContaining('Groceries'),
    expect.stringContaining('Salary'),
  ])
  expect((await names())[3]).not.toContain('Dining out')
})

/** Shows one account on Transactions, or what is in none. */
async function chooseAccount(page: Page, name: RegExp) {
  await page.getByRole('button', { name: /^Account: .* Change$/ }).click()
  await page.getByRole('dialog').getByRole('button', { name }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

test('Transactions has what Ledgers had: one account, with its balance after each line', async ({ page }) => {
  await open(page, 'Transactions')
  await chooseAccount(page, /^Peso Savings/)
  const table = page.getByRole('table', { name: 'Transactions' })
  await expect(table).not.toContainText('CAD')
  // The balance of the account is that of its newest transaction.
  const balance = /(-?₱[\d,.]+)/.exec(await page.locator('main dl').innerText())![1]
  await expect(table.locator('[data-index="1"]')).toContainText(`Balance ${balance}`)
})

test('an entry in no account is added, changed, given an account and deleted', async ({ page }) => {
  await open(page, 'Transactions')
  await chooseAccount(page, /^Not in an account/)
  await expect(page.getByText('Lent, owed or paid ahead. In no balance.')).toBeVisible()
  await expectGoodLayout(page)
  await screenshot(page, 'not-in-an-account', { fullPage: false })

  const dialog = page.getByRole('dialog')
  const add = async (name: string) => {
    await page.getByRole('button', { name: 'Add transaction' }).click()
    await expect(dialog.getByLabel('Account')).toHaveValue('none:CAD')
    await dialog.getByLabel('Amount in CAD').fill('31.25')
    await dialog.getByLabel('What for').fill(name)
    await expectGoodLayout(page)
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toHaveCount(0)
  }
  await add('Umbrella for a friend')
  await add('Tickets paid ahead')
  const umbrella = row(page, 'Umbrella for a friend')
  await expect(umbrella).toContainText(/-C\$31\.25/)

  await rowAction(page, umbrella, /^Edit/, 'Edit')
  await dialog.getByLabel('Note').fill('Back in June')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(umbrella).toContainText('with a note')

  // The money is there: it becomes a payment, with its note.
  await rowAction(page, umbrella, /^Edit/, 'Edit')
  await dialog.getByLabel('Account').selectOption({ label: 'Rainy Day Savings (CAD)' })
  await expect(dialog.getByText(/this becomes a payment/)).toBeVisible()
  await expectGoodLayout(page)
  await screenshot(page, 'entry-gets-an-account', { fullPage: false })
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(umbrella).toHaveCount(0)

  await rowAction(page, row(page, 'Tickets paid ahead'), /^Edit/, 'Edit')
  await dialog.getByRole('button', { name: 'Delete…' }).click()
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(row(page, 'Tickets paid ahead')).toHaveCount(0)

  await chooseAccount(page, /^Rainy Day Savings/)
  await expect(umbrella).toContainText('with a note')
  // Away again, for the tests that follow.
  await rowAction(page, umbrella, /^Edit/, 'Edit')
  await dialog.getByRole('button', { name: 'Delete…' }).click()
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(umbrella).toHaveCount(0)
})

test('a project converts what is paid in the other currency', async ({ page, isMobile }) => {
  await open(page, 'Projects')
  await page.getByRole('button', { name: 'Add project' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill('Kite workshop')
  await dialog.getByLabel(/^Budget/).fill('100')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('link', { name: 'Kite workshop' }).click()
  await expect(page.getByText('No entries yet.')).toBeVisible()

  await page.getByRole('button', { name: 'Add entry' }).click()
  await dialog.getByLabel('Description').fill('Bamboo')
  await dialog.getByLabel('Amount').fill('1000')
  await dialog.getByLabel('C$1 in ₱').fill('40')
  await expectGoodLayout(page)
  await screenshot(page, 'add-entry', { fullPage: false })
  await dialog.getByRole('button', { name: 'Save' }).click()
  // A stacked row has the code before the mark, as the mobile design has it.
  await expect(row(page, 'Bamboo')).toContainText(isMobile ? /≈ -C\$25\.00/ : /≈ -C\$25\.00/)
  // A phone says the cost and what is used of the budget in one line; a wide screen keeps both figures.
  if (isMobile) {
    await expect(page.getByText(/^-C\$25\.00 of C\$100\.00 used$/)).toBeVisible()
  } else {
    await expect(figureLine(page, 'Cost in CAD')).toHaveText(/-C\$25\.00$/)
    await expect(figureLine(page, 'Used')).toHaveText('Used25.0%')
  }

  await page.getByRole('button', { name: 'Edit project' }).click()
  await dialog.getByRole('button', { name: 'Delete…' }).click()
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Kite workshop' })).toHaveCount(0)

  await page.getByRole('link', { name: 'Family house repair' }).click()
  await expect(page.getByRole('table', { name: 'Entries' }).getByRole('cell').first()).toBeVisible()
  await expectGoodLayout(page)
  await screenshot(page, 'project', { fullPage: false })
})

/** One of the figures that a wide screen lists under the large one. */
const figureLine = (page: Page, label: string) =>
  page.locator('[data-hero] dl > div').filter({ has: page.locator('dt').getByText(label, { exact: true }), visible: true })

test('a project and its entries are followed in both currencies, changed and deleted', async ({ page, isMobile }) => {
  const { project, retry } = test.info()
  const name = `Canoe shed ${project.name} ${retry}`
  await open(page, 'Projects')
  await page.getByRole('button', { name: 'Add project' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill(name)
  await dialog.getByLabel(/^Budget/).fill('100')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await page.getByRole('link', { name }).click()

  const large = page.locator('[data-hero] dl').first()
  /** What is spent of the budget, and everything in the other currency. */
  async function expectFigures(figure: RegExp, spent: string, percent: string, all: string) {
    await expect(large).toHaveText(figure)
    // Nothing spent has no sign.
    const minus = spent === '0\\.00' ? '' : '-'
    if (isMobile) {
      await expect(page.getByText(new RegExp(`^${minus}C\\$${spent} of C\\$100\\.00 used$`))).toBeVisible()
      await expect(page.locator('[data-hero] p').filter({ hasText: 'All of it in' })).toHaveText(new RegExp(`${minus}₱${all}$`))
      await expect(figureLine(page, 'Used')).toHaveCount(0)
    } else {
      await expect(figureLine(page, 'Cost in CAD')).toHaveText(new RegExp(`${minus}C\\$${spent}$`))
      await expect(figureLine(page, 'Used')).toHaveText(`Used${percent}`)
      await expect(figureLine(page, 'Cost in PHP')).toHaveText(new RegExp(`${minus}₱${all}$`))
    }
  }

  await page.getByRole('button', { name: 'Add entry' }).click()
  await dialog.getByLabel('Description').fill('Cedar planks')
  await dialog.getByLabel('Amount').fill('3200')
  await dialog.getByLabel('C$1 in ₱').fill('40')
  await dialog.getByRole('button', { name: 'Save' }).click()
  const entry = row(page, 'Cedar planks')
  await expect(entry).toContainText(isMobile ? /≈ -C\$80\.00-₱3,200\.00/ : /≈ -C\$80\.00/)
  await expectFigures(/^leftC\$20\.00$/, '80\\.00', '80.0%', '3,200\\.00')
  if (!isMobile) {
    await expect(figureLine(page, 'Paid in CAD')).toHaveText(/C\$0\.00$/)
    await expect(figureLine(page, 'Paid in PHP')).toHaveText(/-₱3,200\.00$/)
  }
  await expectGoodLayout(page)
  await screenshot(page, 'project-with-entry', { fullPage: false })
  if (isMobile) {
    await entry.click()
    await expect(entry).toContainText('Rate that dayC$1 = ₱40')
    await hold(entry)
    await expect(dialog).toContainText(/≈ -C\$80\.00/)
    await screenshot(page, 'project-entry-menu', { fullPage: false })
    await dialog.press('Escape')
  }

  await rowAction(page, entry, /^Edit Cedar planks/, 'Edit entry')
  await dialog.getByLabel('Amount').fill('4800')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expectFigures(/^overC\$20\.00$/, '120\\.00', '120.0%', '4,800\\.00')

  if (isMobile) await rowAction(page, entry, /^Edit/, 'Delete entry…')
  else {
    await entry.getByRole('button', { name: /^Edit Cedar planks/ }).click()
    await dialog.getByRole('button', { name: 'Delete…' }).click()
  }
  // It asks first, and nothing is gone until then.
  await expect(dialog).toContainText('This cannot be undone.')
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByText('No entries yet.')).toBeVisible()
  await expectFigures(/^leftC\$100\.00$/, '0\\.00', '0.0%', '0\\.00')

  await page.getByRole('button', { name: 'Edit project' }).click()
  await dialog.getByLabel(/^Budget/).fill('250')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(large).toHaveText(/^leftC\$250\.00$/)
  await expectGoodLayout(page)
  await page.getByRole('button', { name: 'Edit project' }).click()
  await dialog.getByRole('button', { name: 'Delete…' }).click()
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible()
  await expect(page.getByRole('link', { name })).toHaveCount(0)
})

test('the list of projects shows what is left or was spent, and a tap on a row opens the project', async ({ page, isMobile }) => {
  await open(page, 'Projects')
  const table = page.getByRole('table', { name: 'Projects' })
  // Only the cells that are shown on this screen have a role.
  const cells = (name: string) => row(page, name).getByRole('cell')
  await expect(cells('Garden shed')).toHaveText(
    isMobile
      ? ['Garden shed', 'no budget', /^C\$0\.00 spent$/]
      : ['Garden shed', '0', 'No budget', /^C\$0\.00or \$0\.00$/],
  )

  // A name of several lines, of this device and try only, as others may use the same books. It does not
  // start like the project of another test, which looks its link up by a part of the name.
  const { project, retry } = test.info()
  const name = `Lantern evening ${project.name} ${retry}, a name that takes several lines on a phone`
  await page.getByRole('button', { name: 'Add project' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill(name)
  await dialog.getByLabel(/^Budget/).fill('100')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(cells(name)).toHaveText(
    isMobile
      ? [name, /^of C\$100\.00$/, /^C\$100\.00 left$/]
      : [name, '0', /^Budget C\$100\.00$/, /^C\$0\.00or ₱0\.00$/],
  )

  await page.getByRole('link', { name }).click()
  await page.getByRole('button', { name: 'Add entry' }).click()
  await dialog.getByLabel('Description').fill('Bamboo')
  await dialog.getByLabel('Amount').fill('3200')
  await dialog.getByLabel('C$1 in ₱').fill('40')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(row(page, 'Bamboo')).toContainText(isMobile ? /≈ -C\$80\.00/ : /≈ -C\$80\.00/)
  const address = page.url()
  await open(page, 'Projects')
  await expect(cells(name)).toHaveText(
    isMobile
      ? [name, /^of C\$100\.00, running low$/, /^C\$20\.00 left$/]
      : [name, '1', /^Budget C\$100\.00$/, /^-C\$80\.00or -₱3,200\.00$/],
  )
  // The arrow of a row that opens another page stands with the name. A table has none.
  await expect(cells(name).first().locator('svg')).toBeVisible({ visible: isMobile })
  await expect(table).toContainText('Family house repair')
  // The words of a long name end above the line under it.
  if (isMobile) {
    const bottom = await page.getByRole('link', { name }).evaluate((link) => {
      const range = document.createRange()
      range.selectNodeContents(link)
      return range.getBoundingClientRect().bottom
    })
    expect(bottom).toBeLessThanOrEqual((await cells(name).nth(1).boundingBox())!.y + 1)
  }
  await expectGoodLayout(page)
  await screenshot(page, 'projects-list', { fullPage: false })

  if (isMobile) {
    expect((await page.getByRole('link', { name }).boundingBox())!.height).toBeGreaterThan(44)
    // Not on the name: the whole row is the target, the amount too.
    const amount = (await cells(name).nth(2).boundingBox())!
    await page.mouse.click(amount.x + amount.width / 2, amount.y + amount.height / 2)
  } else {
    await page.getByRole('link', { name }).click()
  }
  await expect(page).toHaveURL(address)
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()

  // Taken away again, as the other tests use the same books.
  await page.getByRole('button', { name: 'Edit project' }).click()
  await dialog.getByRole('button', { name: 'Delete…' }).click()
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('link', { name })).toHaveCount(0)
})

test('a medium-wide window adds the entries to a project row, and on a phone no empty cell stays', async ({ page }) => {
  await open(page, 'Projects')
  const cells = row(page, 'Garden shed').getByRole('cell')
  await page.setViewportSize({ width: 769, height: 1000 })
  await expect(cells).toHaveText(['Garden shed', 'no budget', /^0 entries · cost \$0\.00$/, /^C\$0\.00 spent$/])
  await page.setViewportSize({ width: 768, height: 1000 })
  await expect(cells).toHaveText(['Garden shed', 'no budget', /^C\$0\.00 spent$/])
})

test('a member sees the shared account only, and may set a category and add a note', async ({ page }) => {
  // A server of its own: with these requests too, the other tests can ask the shared one more often in a minute
  // than it allows one address.
  const own = await startApp((owner) => addMadeUpBooks(owner, { today: today() }))
  try {
    // Away from Home first: what it is still asking for would be refused without the cookie.
    await page.goto('about:blank')
    // Not by signing out, which would end the session that the other tests use.
    await page.context().clearCookies()
    await signIn(page, own.origin, MEMBER)
    await open(page, 'Budgets')
    await expect(page.getByText('No budgets yet.')).toBeVisible()
    await open(page, 'Transactions')
    const table = page.getByRole('table', { name: 'Transactions' })
    await expect(table).toContainText('Pocket Wallet')
    await expect(table).not.toContainText('CAD')
    const first = table.getByRole('row').filter({ has: page.getByRole('button') }).first()
    await rowAction(page, first, /Set category of/, 'Category and note')
    const dialog = page.getByRole('dialog', { name: 'Category and note' })
    // Nothing but the note can be typed.
    await expect(dialog.getByRole('textbox')).toHaveCount(1)
    await dialog.getByLabel('Category').selectOption('Gifts')
    await dialog.getByLabel('Note').fill('Was this a gift?')
    await expectGoodLayout(page)
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(first).toContainText('Gifts')

    // The note that they wrote on the account before notes were on payments.
    const old = row(page, 'Was this for the whole family?')
    await expect(old).toContainText('note only')
    await old.scrollIntoViewIfNeeded()
    await screenshot(page, 'old-note', { fullPage: false })
    await rowAction(page, old, /^Delete note/, 'Delete note…')
    const question = page.getByRole('dialog', { name: 'Delete note?' })
    await expect(question).toContainText(/-₱450\.00/)
    await question.getByRole('button', { name: 'Cancel' }).click()
    await expect(old).toBeVisible()
  } finally {
    await own.stop()
  }
})

/** How many days have a transaction or an old note, asked page by page, and how many such notes there are. */
async function daysOnServer(page: Page, origin: string) {
  const days = new Set<string>()
  let notes = 0
  let cursor: string | null = null
  do {
    const answer = await page.request.get(`${origin}/api/transactions${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`)
    const found = (await answer.json()) as { days: { date: string }[]; notes: { date: string }[]; nextCursor: string | null }
    for (const { date } of [...found.days, ...found.notes]) days.add(date)
    notes += found.notes.length
    cursor = found.nextCursor
  } while (cursor)
  return { days: days.size, notes }
}

test('five years of transactions scroll to the end, and stay quick to scroll and type in', async ({ page }) => {
  // It asks for every page twice. With the requests of the other tests in the same minute, that can be more
  // than the server allows one address, so it has a server of its own.
  const own = await startApp((owner) => addMadeUpBooks(owner, { today: today() }))
  try {
    await signIn(page, own.origin, OWNER)
    await open(page, 'Transactions')
    const total = Number((await page.getByText(/^[\d,]+ transactions$/).innerText()).replace(/\D/g, ''))
    expect(total).toBeGreaterThan(5000)
    const { days, notes } = await daysOnServer(page, own.origin)
    expect(notes).toBe(1)

    // The time between two frames while the page moves on by most of a screen again and again.
    const frames = await page.evaluate(async () => {
      const times: number[] = []
      let last = performance.now()
      for (let i = 0; i < 240; i++) {
        window.scrollBy(0, 400)
        await new Promise(requestAnimationFrame)
        const now = performance.now()
        times.push(now - last)
        last = now
      }
      return times.sort((a, b) => a - b)
    })
    const field = await searchField(page, 'Search descriptions')
    const keys: number[] = []
    for (const letter of 'groceries') {
      const start = Date.now()
      await field.press(letter)
      await page.evaluate(() => new Promise(requestAnimationFrame))
      keys.push(Date.now() - start)
    }
    const measured = `half of the frames under ${frames[120]!.toFixed(0)} ms, 95% under ${frames[228]!.toFixed(0)} ms; slowest key ${Math.max(...keys)} ms`
    test.info().annotations.push({ type: 'speed', description: measured })
    console.log(`${test.info().project.name}: ${measured}`)
    // Far from smooth, so that a busy computer does not fail this but a list that is not virtualized does.
    expect(frames[120]).toBeLessThan(50)
    expect(Math.max(...keys)).toBeLessThan(500)

    await field.fill('')
    await expect(page.getByText(`${total.toLocaleString('en-CA')} transactions`)).toBeVisible()
    const last = page.locator('[data-index]').last()
    await expect
      .poll(
        async () => {
          await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
          return Number(await last.getAttribute('data-index'))
        },
        { timeout: 60_000, intervals: [50] },
      )
      // All of them, the old note, and a heading for each day that has one, counted from 0.
      .toBe(total + notes + days - 1)
    expect(await page.getByRole('row').count()).toBeLessThan(60)
  } finally {
    await own.stop()
  }
})
