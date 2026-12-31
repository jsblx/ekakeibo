import { expect, test, type Locator, type Page } from '@playwright/test'
import { createSampleSource } from '../../app/data/sample/source.ts'
import { searchField } from './running-app.ts'

test.beforeEach(({ page }) =>
  page.route('**/api/health', (route) => route.fulfill({ json: { server: 'ok', database: 'ok' } })),
)

const rows = (page: Page) => page.getByRole('row')

/**
 * How many lines the list of all sample transactions has: a heading for each day that has something,
 * and under it each payment, where a split one (the note placeholders) is a line for the bank and one
 * for each part. It depends on today, as in the app.
 */
async function linesOfAll() {
  const data = createSampleSource()
  const days = new Set<string>()
  const splits = new Set<string>()
  let rows = 0
  let cursor: string | undefined
  do {
    const page = await data.listTransactions({ cursor })
    for (const { date, splitId } of page.items) {
      days.add(date)
      if (splitId) splits.add(splitId)
      rows++
    }
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  return days.size + rows + splits.size
}

async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBeLessThanOrEqual(0)
}

/** Everything that can be tapped or typed into. */
async function expectTouchTargets(page: Page) {
  const small = await page
    .locator('main')
    // A box is ticked by its whole label.
    .locator('button, input:not([type=checkbox]), label:has(input[type=checkbox]), select, a')
    // What is not shown on this screen, such as the month arrows on a phone, cannot be tapped.
    .filter({ visible: true })
    .evaluateAll((elements) =>
      elements
        .filter((element) => element.getBoundingClientRect().height < 44)
        .map((element) => element.outerHTML.slice(0, 120)),
    )
  expect(small).toEqual([])
}

async function screenshot(page: Page, name: string) {
  const info = test.info()
  const path = info.outputPath(`${info.project.name}-${name}.png`)
  await page.screenshot({ path })
  await info.attach(`${info.project.name} ${name}`, { path, contentType: 'image/png' })
}

for (const [name, url, table] of [
  ['budgets', '/budgets', 'Budgets'],
  ['cash-flow', '/cash-flow', 'Cash flow'],
  ['transactions', '/transactions', 'Transactions'],
] as const) {
  test(`${name} shows sample data as a table on desktop and as stacked rows on a phone`, async ({ page, isMobile }) => {
    const problems: string[] = []
    page.on('console', (message) => ['error', 'warning'].includes(message.type()) && problems.push(message.text()))
    page.on('pageerror', (error) => problems.push(error.message))

    await page.goto(url)
    const list = page.getByRole('table', { name: table })
    await expect(list.getByRole('cell').first()).toBeVisible()
    // Nothing is said about sample data, nor about the server, which the sample data does not need.
    await expect(page.getByText('Made-up sample data.')).toHaveCount(0)
    await expect(page.getByRole('status')).toHaveCount(0)
    await expect(page.locator('main')).toContainText(/C\$[\d,]+\.\d\d/)
    // Symbols, not codes.
    await expect(page.locator('main')).not.toContainText('CAD')

    // The column names are on the screen on desktop only, but are there for screen readers on both.
    await expect(list.getByRole('columnheader').first()).toBeAttached()
    const width = (await list.getByRole('rowgroup').first().boundingBox())!.width
    if (isMobile) expect(width).toBeLessThanOrEqual(1)
    else expect(width).toBeGreaterThan(600)

    // No row may lie on the next one.
    const boxes = await list
      .locator('[data-index]')
      .evaluateAll((elements) => elements.map((element) => element.getBoundingClientRect().toJSON() as DOMRect))
    for (let i = 1; i < boxes.length; i++) expect(boxes[i]!.top).toBeGreaterThanOrEqual(boxes[i - 1]!.bottom - 1)

    await expectNoSidewaysScroll(page)
    await expectTouchTargets(page)
    await screenshot(page, name)
    expect(problems).toEqual([])
  })
}

// Beside the side navigation, a table needs more room than a tablet in portrait has.
for (const [name, url, table, title] of [
  ['budgets', '/budgets', 'Budgets', 'Item'],
  ['cash-flow', '/cash-flow', 'Cash flow', 'Item'],
  ['transactions', '/transactions', 'Transactions', 'Description'],
] as const) {
  test(`${name} stays readable between phone and desktop widths`, async ({ page }) => {
    await page.goto(url)
    const list = page.getByRole('table', { name: table })
    await expect(list.getByRole('cell').first()).toBeVisible()
    const titleIndex = (await list.getByRole('columnheader').allInnerTexts()).findIndex((text) => text.trim() === title)
    expect(titleIndex).toBeGreaterThanOrEqual(0)

    for (const width of [768, 769, 820, 900, 1000, 1005, 1006, 1024, 1080, 1093, 1094, 1095, 1096, 1100, 1160]) {
      await page.setViewportSize({ width, height: 1180 })
      // Polled, because the rows are placed again a moment after the width changes.
      await expect
        .poll(
          () =>
            list.locator('[data-index]').evaluateAll((elements, index) => {
              const problems: string[] = []
              let bottom = -Infinity
              for (const row of elements) {
                const box = row.getBoundingClientRect()
                const name = row.textContent
                if (box.top < bottom - 1) problems.push(`lies on the row above: ${name}`)
                bottom = box.bottom
                if (box.height > 130) problems.push(`${Math.round(box.height)}px high: ${name}`)
                const cells = [...row.querySelectorAll('[role=cell]')]
                for (const cell of cells) {
                  if (cell.scrollWidth > cell.clientWidth + 1) problems.push(`cut or sticking out: ${cell.textContent}`)
                  if (cell.getBoundingClientRect().right > box.right + 1) problems.push(`outside the row: ${name}`)
                }
                const room = cells.length > 1 ? cells[index]!.getBoundingClientRect().width : Infinity
                if (room < 130) problems.push(`${Math.round(room)}px for the title: ${name}`)
              }
              return elements.length ? problems.slice(0, 3) : ['no rows']
            }, titleIndex),
          { message: `${name} at ${width}px` },
        )
        .toEqual([])
      await expectNoSidewaysScroll(page)
      if (width === 820) await screenshot(page, `${name}-820`)
    }
  })
}

test('with sample data, Home has the four lines about the year and what to look at, and each opens its page', async ({
  page,
}) => {
  const asked: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (pathname.startsWith('/api/') && pathname !== '/api/health') asked.push(pathname)
  })
  const main = page.getByRole('main')
  const year = new Date().getFullYear()
  const lines = [
    {
      group: 'Where this is going',
      line: new RegExp(`^CAD at the end of ${year}.*C\\$[\\d,]+\\.\\d\\d$`),
      address: '/reports/forecast?currency=CAD',
      heading: 'Reports',
      content: `at the end of ${year}`,
    },
    {
      group: 'To look at',
      line: '2 transactions without a category',
      address: '/transactions?category=none',
      heading: 'Transactions',
      content: 'Card payment taken back',
    },
    {
      group: 'To look at',
      line: '1 pair that looks like a transfer',
      address: '/transfers',
      heading: 'Transfers',
      content: 'Rainy Day Savings',
    },
    {
      group: 'To look at',
      line: '1 category rule suggested',
      address: '/category-rules',
      heading: 'Category rules',
      content: 'pizza night',
    },
  ]

  await page.goto('/')
  for (const { group, line } of lines) {
    await expect(page.getByRole('region', { name: group }).getByRole('link', { name: line })).toBeVisible()
  }
  await expectNoSidewaysScroll(page)
  await page.getByRole('region', { name: 'To look at' }).scrollIntoViewIfNeeded()
  await screenshot(page, 'home-sample-lines')

  for (const { group, line, address, heading, content } of lines) {
    await page.goto('/')
    await page.getByRole('region', { name: group }).getByRole('link', { name: line }).click()
    await expect(page).toHaveURL(new RegExp(`${address.replace(/[?.]/g, '\\$&')}$`))
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
    // Some of it is there twice, for a table and for stacked rows, and one of the two is hidden.
    await expect(main).toContainText(content)
    await expect(page.getByRole('alert')).toHaveCount(0)
  }
  expect(asked).toEqual([])
})

test('home leads with what there is in the accounts, on a phone and on a desktop', async ({ page, isMobile }) => {
  const problems: string[] = []
  page.on('console', (message) => ['error', 'warning'].includes(message.type()) && problems.push(message.text()))
  page.on('pageerror', (error) => problems.push(error.message))

  await page.goto('/')
  const hero = page.locator('[data-hero]')
  const figure = hero.locator('dd')
  await expect(figure).toContainText(/C\$[\d,]+\.\d\d/)
  // Two of the sample person's own, and the joint one that is shared with them.
  await expect(hero).toContainText('in 3 accounts')
  await expect(hero.getByRole('list', { name: 'In other currencies' }).getByRole('listitem')).toHaveCount(2)
  await expect(hero).toContainText(/this month/)
  // The line of what was in the accounts, named in words.
  await expect(hero.getByRole('img', { name: /^Money in CAD accounts at the end of each month of \d{4}/ })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2 })).toHaveText([
    / so far$/,
    'Budgets low or over',
    'Where this is going',
    'To look at',
  ])
  await expect(page.locator('main')).not.toContainText('CA$')
  // Which budgets these are depends on the day. Where there are some, a tap or buttons show more.
  const budgets = page.getByRole('region', { name: 'Budgets low or over' })
  const table = budgets.getByRole('table')
  await expect(table.or(budgets.getByText('None in CAD'))).toBeVisible()
  if (await table.count()) {
    // The first row is that of the column names.
    const row = table.getByRole('row').nth(1)
    if (isMobile) {
      await row.locator('[data-row-button]').click()
      await expect(row).toContainText('Counts for')
      // At its top: the details lie over the rest of an open row.
      await row.locator('[data-row-button]').click({ position: { x: 20, y: 10 } })
      await expect(row).not.toContainText('Counts for')
    } else {
      await expect(row.getByRole('button', { name: /^Favourite: / })).toBeVisible()
      await expect(row.getByRole('button', { name: /^See transactions: / })).toBeVisible()
    }
  }
  // Sample data saves no books, so there is nothing to add, edit or delete, but a payment.
  await expect(
    page.getByRole('main').getByRole('button', { name: /^(add(?! transaction)|edit|delete) /i }),
  ).toHaveCount(0)
  await expectNoSidewaysScroll(page)
  await expectTouchTargets(page)
  await screenshot(page, 'home')

  // A slide across the line reads a month, by the mouse as by a finger.
  // Not the copy of the graph before, which fades away over the new one after a tap.
  const reading = hero.locator(':scope > :not([aria-hidden]) [data-reads]')
  const box = (await reading.boundingBox())!
  await page.mouse.move(box.x + 2, box.y + 30)
  await expect(hero).toContainText(/at the end of Jan|when the year began/)
  // Switching moves nothing under the green area.
  const rows = page.getByRole('heading', { level: 2 }).first()
  const top = (await rows.boundingBox())!.y
  // A tap on the graph switches to the other one, a name below it back.
  await reading.click()
  await expect(hero.getByRole('img', { name: /^Kept in each month of \d{4}, in CAD/ })).toBeVisible()
  expect((await rows.boundingBox())!.y).toBe(top)
  await screenshot(page, 'home-month-by-month')
  await hero.getByRole('button', { name: 'Monthly' }).click()
  await expect(reading).toBeVisible()
  expect((await rows.boundingBox())!.y).toBe(top)
  // The currency and the name of the graph, and on a phone the handle that opens the full page.
  await expect(hero.getByRole('button')).toHaveCount(isMobile ? 3 : 2)

  await hero.getByRole('button', { name: 'Currency: CAD. Change' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'USD' }).click()
  await expect(figure).toContainText(/\$[\d,]+\.\d\d/)
  await expect(hero).toContainText('in 1 account')
  // A payment can be added in the sample books, and is kept until the page is read again.
  await expect(page.getByRole('button', { name: /add transaction/i }).first()).toBeVisible()

  // Scrolled, the header names the figure, where the page is high enough to get that far.
  await page.setViewportSize({ width: page.viewportSize()!.width, height: 300 })
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
  const short = page.getByRole('button', { name: /What we have\s*\$/ })
  await expect(short).toBeVisible()
  // The same amount as the figure.
  const shown = /[\d,]+\.\d\d/.exec(await figure.innerText())![0]
  await expect(short).toContainText(shown)
  await screenshot(page, 'home-scrolled')

  await page.getByRole('link', { name: /Kept/ }).click()
  await expect(page).toHaveURL('/cash-flow?currency=USD')
  await expect(page.getByRole('heading', { level: 1, name: 'Cash Flow' })).toBeVisible()
  await expect(page.locator('[data-hero] dd').first()).toContainText('$')
  expect(problems).toEqual([])
})

test('a long list keeps only the rows near the screen and loads further pages', async ({ page }) => {
  // Errors such as a ResizeObserver loop reach the window only, not the console.
  await page.addInitScript(() => {
    const errors: string[] = []
    Object.assign(window, { errors })
    window.addEventListener('error', (event) => errors.push(event.message))
  })
  await page.goto('/transactions')
  const total = Number((await page.getByText(/[\d,]+ transactions/).innerText()).replace(/\D/g, ''))
  expect(total).toBeGreaterThan(1000)
  await expect(rows(page).nth(1)).toBeVisible()
  expect(await rows(page).count()).toBeLessThan(60)

  // Down to the end, page by page, until the oldest month is there.
  const oldest = page.locator('[data-index]').last()
  await expect
    .poll(
      async () => {
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
        return Number(await oldest.getAttribute('data-index'))
      },
      { timeout: 30_000, intervals: [100] },
    )
    // Every line, counted from 0.
    .toBe((await linesOfAll()) - 1)
  expect(await rows(page).count()).toBeLessThan(60)
  await expectNoSidewaysScroll(page)
  expect(await page.evaluate(() => (window as unknown as { errors: string[] }).errors)).toEqual([])
  await screenshot(page, 'transactions-end')
})

test('a finger held on a transaction opens its actions, and one that moves sideways changes the tab', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'Only on a phone, with a touch screen.')
  await page.goto('/transactions')
  const rows = page.getByRole('main').getByRole('row').filter({ has: page.locator('[data-row-button]') })
  await expect(rows.first()).toBeVisible()
  const touch = await page.context().newCDPSession(page)
  /** A real finger: down on the row, there for `ms` while it moves by `dx`, then up. */
  const press = async (index: number, ms: number, dx = 0) => {
    const box = (await rows.nth(index).boundingBox())!
    const y = box.y + box.height / 2
    const at = (x: number) => [{ x: Math.round(box.x + box.width * 0.6 + x), y: Math.round(y), id: 1 }]
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) })
    for (let step = 1; step <= ms / 50; step++) {
      await page.waitForTimeout(50)
      if (dx) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at((dx * step * 50) / ms) })
    }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }
  const menu = page.getByRole('dialog', { name: /^Actions for / })

  // Also a row low on the screen, where the menu rises under the finger: lifting it chooses nothing.
  const boxes = await rows.evaluateAll((all) => all.map((row) => row.getBoundingClientRect().bottom))
  const low = boxes.findLastIndex((bottom) => bottom < page.viewportSize()!.height * 0.8)
  expect(low).toBeGreaterThan(0)
  for (const index of [0, low]) {
    await press(index, 900)
    await expect(menu).toBeVisible()
    await expect(menu.getByRole('button').first()).toBeVisible()
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
  }

  // Slowly to the left from a row: the next tab, and no menu.
  await press(0, 1500, -300)
  await expect(page.getByRole('heading', { level: 1, name: 'More' })).toBeVisible()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('transactions can be searched and filtered', async ({ page }) => {
  await page.goto('/transactions')
  await page.getByRole('button', { name: 'Account: All accounts. Change' }).click()
  await screenshot(page, 'account-choice')
  // With the balance of each.
  await page.getByRole('dialog').getByRole('button', { name: /^Pocket Wallet ₱[\d,]+\.\d\d$/ }).click()
  await expect(page.getByRole('button', { name: 'Account: Pocket Wallet. Change' })).toBeVisible()
  const summary = page.locator('dl')
  await expect(summary).toHaveCount(1)
  await expect(summary).toContainText('₱')

  const field = await searchField(page, 'Search descriptions')
  await field.fill('jeepney')
  const cells = page.getByRole('table').getByRole('cell')
  await expect(cells.filter({ hasText: 'Wet market' })).toHaveCount(0)
  await expect(cells.filter({ hasText: 'Jeepney fare' }).first()).toBeVisible()

  await field.fill('nothing like this')
  await expect(page.getByText('No transactions match.')).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()

  // One button for both: the filter stands beside the search field.
  await page.getByRole('button', { name: 'Search and filter' }).click()
  await page.getByRole('button', { name: 'Filter', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Transit' }).click()
  await screenshot(page, 'filter')
  await page.getByRole('button', { name: 'Done' }).click()
  await expect(page.getByText(/^Showing: .*Transit/)).toBeVisible()
  await expect(cells.filter({ hasText: 'Wet market' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Clear' }).click()
  await expect(page.getByText(/^Showing:/)).toHaveCount(0)
})

test('cash flow moves between months, not past this one', async ({ page, isMobile }) => {
  await page.goto('/cash-flow')
  const next = page.getByRole('button', { name: 'Next month' })
  const month = page.locator('main [aria-live]')
  await expect(page.getByRole('row').nth(1)).toBeVisible()
  const current = await month.innerText()
  if (isMobile) {
    // No arrows: the month is in the title, and in its list this one is marked.
    await expect(next).toBeHidden()
    const choice = page.getByRole('button', { name: /^Month: / })
    const dialog = page.getByRole('dialog')
    const months = dialog.locator('button[aria-pressed]')
    await choice.click()
    await expect(months.last()).toHaveAttribute('aria-pressed', 'true')
    await expect(months.last()).toContainText(current.slice(0, 3))
    // The month before this one, which in January is in the year before.
    if ((await months.count()) > 1) await months.nth((await months.count()) - 2).click()
    else {
      await dialog.getByRole('button', { name: 'Previous year' }).click()
      await months.last().click()
    }
    await expect(month).not.toHaveText(current)
    await choice.click()
    const nextYear = dialog.getByRole('button', { name: 'Next year' })
    if (await nextYear.isEnabled()) await nextYear.click()
    await months.last().click()
  } else {
    await expect(next).toBeDisabled()
    await page.getByRole('button', { name: 'Previous month' }).click()
    await expect(month).not.toHaveText(current)
    await next.click()
  }
  await expect(month).toHaveText(current)
})

test('what is in no account is in Transactions', async ({ page }) => {
  await page.goto('/transactions')
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.getByRole('button', { name: 'Account: All accounts. Change' }).click()
  await screenshot(page, 'account-choice-with-none')
  await page.getByRole('dialog').getByRole('button', { name: /^Not in an account .* entries$/ }).click()
  await expect(page.getByRole('table', { name: 'Not in an account' }).getByRole('cell').first()).toBeVisible()
  await expect(page.getByText('Lent, owed or paid ahead. In no balance.')).toBeVisible()
  await expectNoSidewaysScroll(page)
  await expectTouchTargets(page)
  await screenshot(page, 'not-in-an-account')

  // On every width between a phone and a desktop, no row is cut.
  for (const width of [768, 769, 900, 1005, 1094, 1160]) {
    await page.setViewportSize({ width, height: 1000 })
    await expectNoSidewaysScroll(page)
    await expect
      .poll(() => page.getByRole('cell').evaluateAll((cells) => cells.filter((cell) => cell.scrollWidth > cell.clientWidth + 1).length))
      .toBe(0)
  }
})

/** A finger resting on something, as a touch screen reports it. */
async function touchAndHold(page: Page, target: Locator) {
  const box = (await target.boundingBox())!
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const touch = await page.context().newCDPSession(page)
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
  await page.waitForTimeout(700)
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await touch.detach()
}

test('a stacked row opens its details on a tap and its actions on a hold or by keyboard', async ({
  page,
  isMobile,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/budgets')
  const row = page.getByRole('row').filter({ hasText: 'Coffee' }).first()
  const tap = row.getByRole('button', { name: 'Coffee', exact: true })
  const menu = page.getByRole('dialog', { name: 'Actions for Coffee' })

  // Edge to edge.
  await expect(tap).toBeVisible()
  const box = (await row.boundingBox())!
  expect([Math.round(box.x), Math.round(box.width)]).toEqual([0, 390])

  // What the table has as buttons in the row is in the menu here.
  await expect(row.getByRole('button', { name: /^Favourite: / })).toHaveCount(0)

  await expect(tap).toHaveAttribute('aria-expanded', 'false')
  if (isMobile) await tap.tap()
  else await tap.click()
  await expect(tap).toHaveAttribute('aria-expanded', 'true')
  await expect(row).toContainText('Counts for')
  await expect(page.getByRole('status')).toHaveText('Hold a row for its actions')
  await screenshot(page, 'row-details')
  // The row's own line closes it again; the details under it are for reading.
  const line = { position: { x: 60, y: 20 } }
  if (isMobile) await tap.tap(line)
  else await tap.click(line)
  await expect(tap).toHaveAttribute('aria-expanded', 'false')

  if (isMobile) await touchAndHold(page, tap)
  else await row.click({ delay: 600 })
  await expect(menu).toBeVisible()
  await screenshot(page, 'row-actions')
  // Lifting the finger is not a tap as well.
  await expect(tap).toHaveAttribute('aria-expanded', 'false')
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(tap).toBeFocused()

  await page.keyboard.press('Shift+Enter')
  // The sample budgets cannot be edited; marking a favourite is what each of them offers.
  await expect(menu.getByRole('button', { name: /(Add to|Remove from) favourites/ })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(tap).toBeFocused()

  // Not seen, and not in the way of the tab key, but there for a screen reader.
  await row.getByRole('button', { name: 'Actions for Coffee' }).dispatchEvent('click')
  await expect(menu).toBeVisible()
})

test('budgets on a phone open with the graph of the months and six rows under it', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/budgets')
  const slider = page.getByRole('slider', { name: /^Spent against budget/ })
  await expect(slider).toBeAttached()
  await expect(page.locator('[data-month]')).toHaveCount(12)
  await screenshot(page, 'budgets-graph')
  await expectTouchTargets(page)
  await expectNoSidewaysScroll(page)

  // The goal of the design.
  const tabs = (await page.getByRole('navigation').boundingBox())!
  const rows = page.getByRole('table', { name: 'Budgets' }).locator('[data-row-button]')
  const seen = await rows.evaluateAll(
    (buttons, bottom) => buttons.filter((button) => button.getBoundingClientRect().bottom <= bottom).length,
    tabs.y,
  )
  expect(seen).toBeGreaterThanOrEqual(6)

  // A slide across the graph reads a month, by the mouse as by a finger.
  const graph = page.locator('[data-reads]')
  const box = (await graph.boundingBox())!
  await page.mouse.move(box.x + 2, box.y + 30)
  await expect(slider).toHaveValue('0')
  // A keyboard moves month by month, and can see where it is.
  await slider.focus()
  await page.keyboard.press('ArrowRight')
  await expect(slider).toHaveValue('1')
  await screenshot(page, 'budgets-graph-month')

  await page.getByRole('heading', { level: 1, name: 'Budgets' }).scrollIntoViewIfNeeded()
  await page.locator('[data-hero] dt').first().click()
  await expect(page.getByRole('button', { name: 'Used so far' })).toBeVisible()
  await screenshot(page, 'budgets-used')
})

test('the graph of budgets moves nothing under it: not from month to month, nor when it is switched', async ({
  page,
}) => {
  // Narrow enough that the line under some months takes two lines and under others one.
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/budgets')
    const slider = page.getByRole('slider', { name: /^Spent against budget/ })
    await expect(slider).toBeAttached()
    await page.evaluate(() => document.fonts.ready)
    const list = page.getByRole('table', { name: 'Budgets' })
    const top = async () => Math.round((await list.boundingBox())!.y * 10) / 10
    const start = await top()
    await slider.focus()
    for (let month = 10; month >= 0; month--) {
      await page.keyboard.press('ArrowLeft')
      await expect(slider).toHaveValue(String(month))
      expect(await top(), `month ${month} at ${width}px`).toBe(start)
    }
    await page.getByRole('button', { name: 'Monthly' }).click()
    // Not in the copy of the graph before, which fades away over the new one.
    await expect(
      page.locator('[data-hero] > :not([aria-hidden])').getByText('Yearly budgets count from January.'),
    ).toBeVisible()
    await expect(slider).toHaveCount(0)
    expect(await top(), `used so far at ${width}px`).toBe(start)
  }
})

test('budgets on a phone line up: the list starts under the green area, and amounts end where it does', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/budgets')
  const list = page.getByRole('table', { name: 'Budgets' })
  await expect(list.locator('[data-tone]').first()).toBeVisible()
  const hero = (await page.locator('[data-hero]').boundingBox())!
  expect(Math.abs((await list.boundingBox())!.y - (hero.y + hero.height))).toBeLessThan(1)
  const amount = (await list.locator('[data-tone]').first().boundingBox())!
  expect(Math.round(amount.x + amount.width)).toBe(390 - 16)
})

test('the focus stays on the button after a currency is chosen at the figure', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/budgets')
  await page.getByRole('button', { name: 'Currency: CAD. Change' }).focus()
  await page.keyboard.press('Enter')
  await page.getByRole('dialog', { name: 'Currency' }).getByRole('button', { name: 'PHP' }).press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Currency: PHP. Change' })).toBeFocused()
})

test('holding a budget leads to the transactions of its category', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/budgets')
  await page.getByRole('row').getByRole('button', { name: 'Coffee', exact: true }).press('Shift+Enter')
  await page.getByRole('dialog', { name: 'Actions for Coffee' }).getByRole('button', { name: 'See transactions' }).click()
  await expect(page).toHaveURL(/\/transactions\?category=Coffee&currency=CAD$/)
  await expect(page.getByText('Showing: Food: Coffee, CAD')).toBeVisible()
  await expect(page.getByRole('table', { name: 'Transactions' }).getByRole('cell').first()).toBeVisible()
  await page.getByRole('button', { name: 'Clear' }).click()
  await expect(page.getByText('Showing: Food: Coffee, CAD')).toHaveCount(0)
})

for (const [width, colorScheme] of [
  [320, 'light'],
  [390, 'dark'],
] as const) {
  test(`the graph of budgets fits at ${width}px in the ${colorScheme} version`, async ({ page }) => {
    await page.emulateMedia({ colorScheme })
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/budgets')
    await expect(page.locator('[data-month]')).toHaveCount(12)
    await expectNoSidewaysScroll(page)
    await expectTouchTargets(page)
    await screenshot(page, `budgets-graph-${width}-${colorScheme}`)
  })
}

test('a list is a table or stacked rows at every width, and never goes back and forth', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Sizes the window of a computer.')
  await page.goto('/budgets')
  const list = page.getByRole('table', { name: 'Budgets' })
  await expect(list.getByRole('row').nth(1)).toBeVisible()
  const listWidth = () => list.evaluate((element) => element.getBoundingClientRect().width)
  // Narrow enough that the page fills the window: what the list does not get stays the same then.
  await page.setViewportSize({ width: 1000, height: 800 })
  const around = 1000 - (await listWidth())
  const seen: [number, boolean, boolean, number][] = []
  for (const width of [828, 829, 830, 831, 832, 833]) {
    await page.setViewportSize({ width: width + around, height: 800 })
    await expect.poll(listWidth).toBe(width)
    // What the script and the style sheet each made of it, and how often that changed in half a second.
    seen.push(
      await list.evaluate(async (element) => {
        await new Promise((resolve) => setTimeout(resolve, 200))
        let changes = 0
        const observer = new MutationObserver((records) => (changes += records.length))
        observer.observe(element, { attributes: true, attributeFilter: ['class'] })
        await new Promise((resolve) => setTimeout(resolve, 500))
        observer.disconnect()
        const hasRowButtons = element.querySelector('[data-row-button]') !== null
        const hasColumns = getComputedStyle(element.querySelector('[role=rowgroup]')!).position === 'static'
        return [element.getBoundingClientRect().width, !hasRowButtons, hasColumns, changes]
      }),
    )
  }
  expect(seen).toEqual([828, 829, 830, 831, 832, 833].map((width) => [width, width >= 830, width >= 830, 0]))
})

test('a search says its currency also once it is scrolled, and can change it', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/budgets')
  await (await searchField(page, 'Search items')).fill('e')
  const currency = page.getByRole('button', { name: 'Currency: CAD. Change' })
  await expect(currency).toBeVisible()
  await expect(page.getByText(/^\d+ budgets? in CAD · \d+ in PHP/)).toBeVisible()
  await screenshot(page, 'search')
  await page.evaluate(() => window.scrollTo(0, 300))
  await expect(currency).toBeInViewport()
  await expectTouchTargets(page)
  await expectNoSidewaysScroll(page)
  await currency.click()
  await page.getByRole('dialog', { name: 'Currency' }).getByRole('button', { name: 'PHP' }).click()
  await expect(page.getByRole('button', { name: 'Currency: PHP. Change' })).toBeVisible()
  await expect(page.getByRole('searchbox')).toHaveValue('e')
})

/** How well the frame around the focused control can be seen: on what it stands on, and on a second ground. */
function focusFrame(control: Locator, around: string) {
  return control.evaluate((element, around) => {
    const channels = (color: string) => (color.match(/[\d.]+/g) ?? []).map(Number)
    const luminance = (color: string) => {
      const [r, g, b] = channels(color).map((part) => {
        const s = part / 255
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    const contrast = (one: string, other: string) => {
      const [high, low] = [luminance(one), luminance(other)].sort((a, b) => b - a)
      return (high! + 0.05) / (low! + 0.05)
    }
    const { outlineStyle, outlineWidth, outlineColor, backgroundColor } = getComputedStyle(element)
    const ground = getComputedStyle(element.closest(around)!).backgroundColor
    const own = channels(backgroundColor)[3] === 0 ? ground : backgroundColor
    return {
      drawn: element.matches(':focus-visible') && outlineStyle !== 'none' && parseFloat(outlineWidth) >= 2,
      contrast: Math.min(contrast(outlineColor, ground), contrast(outlineColor, own)),
      color: outlineColor,
    }
  }, around)
}

for (const colorScheme of ['light', 'dark'] as const) {
  test(`the keyboard focus can be seen in the currency sheet and in the header, ${colorScheme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme })
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto('/budgets')
    const currency = page.getByRole('button', { name: 'Currency: CAD. Change' })
    const sheet = page.getByRole('dialog', { name: 'Currency' })
    const onField = colorScheme === 'light' ? 'rgb(246, 250, 236)' : 'rgb(237, 244, 224)'

    /** Opens the sheet with the keyboard, looks at each entry, and leaves without choosing. */
    async function checkSheet(ground: string) {
      await currency.focus()
      await page.keyboard.press('Enter')
      await expect(sheet).toBeVisible()
      const entries = sheet.getByRole('button')
      expect(await entries.count()).toBeGreaterThan(1)
      for (let i = 0; i < (await entries.count()); i++) {
        const entry = entries.nth(i)
        if (i) await page.keyboard.press('Tab')
        await expect(entry).toBeFocused()
        const frame = await focusFrame(entry, 'dialog')
        expect(frame.drawn).toBe(true)
        expect(frame.contrast).toBeGreaterThanOrEqual(3)
      }
      await page.keyboard.press('Escape')
      await expect(sheet).toHaveCount(0)
      await expect(currency).toBeFocused()
      // On the green ground the frame is the light one.
      expect(await focusFrame(currency, ground)).toMatchObject({ drawn: true, color: onField })
    }

    await checkSheet('[data-hero]')
    await page.getByRole('button', { name: 'Filter' }).focus()
    const filter = await focusFrame(page.getByRole('button', { name: 'Filter' }), 'div')
    expect(filter).toMatchObject({ drawn: true, color: onField })
    expect(filter.contrast).toBeGreaterThanOrEqual(3)

    await (await searchField(page, 'Search items')).fill('e')
    await expect(page.getByText(/^\d+ budgets? in CAD · \d+ in PHP/)).toBeVisible()
    await checkSheet('div')
  })
}

test('a search in one account names its currency also once it is scrolled', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/transactions')
  await page.getByRole('button', { name: /^Account: / }).click()
  await page.getByRole('dialog').getByRole('button').nth(1).click()
  await (await searchField(page, 'Search descriptions')).fill('e')
  const currency = page.locator('[data-currency]')
  // Its symbol, not its code.
  await expect(currency).toHaveText(/^(C\$|\$|₱)$/)
  await page.evaluate(() => window.scrollTo(0, 300))
  await expect(currency).toBeInViewport()
  await expectNoSidewaysScroll(page)
  await screenshot(page, 'search-account')
})

test('the header stays and shrinks to one line with the figure', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/budgets')
  await expect(page.getByRole('row').nth(1)).toBeVisible()
  const heading = page.getByRole('heading', { level: 1, name: 'Budgets' })
  const short = page.getByRole('button', { name: /^Budgets\s*C\$/ })
  await expect(short).toHaveCount(0)

  await page.evaluate(() => window.scrollTo(0, 700))
  await expect(short).toBeVisible()
  // The bar with the title and the buttons is all that is left, at the top.
  const bar = (await page.getByRole('button', { name: 'Search', exact: true }).locator('..').boundingBox())!
  expect([Math.round(bar.y), Math.round(bar.height)]).toEqual([0, 52])
  await expect(heading).toBeAttached()
  await expectNoSidewaysScroll(page)
  await screenshot(page, 'scrolled')

  await short.click()
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
  await expect(short).toHaveCount(0)
})

test('the screens work without a connection and keep no data on the device', async ({ page, context }) => {
  await page.goto('/budgets')
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  await context.setOffline(true)
  await page.goto('/transactions')
  await expect(page.getByRole('table', { name: 'Transactions' }).getByRole('cell').first()).toBeVisible()
  const stored = await page.evaluate(async () => ({
    local: localStorage.length,
    databases: (await indexedDB.databases()).length,
  }))
  expect(stored).toEqual({ local: 0, databases: 0 })
})
