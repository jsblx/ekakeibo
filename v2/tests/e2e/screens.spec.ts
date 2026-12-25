import { expect, test, type Page } from '@playwright/test'

test.beforeEach(({ page }) =>
  page.route('**/api/health', (route) => route.fulfill({ json: { server: 'ok', database: 'ok' } })),
)

const rows = (page: Page) => page.getByRole('row')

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
  ['notes', '/notes', 'Notes'],
] as const) {
  test(`${name} shows sample data as a table on desktop and as stacked rows on a phone`, async ({ page, isMobile }) => {
    const problems: string[] = []
    page.on('console', (message) => ['error', 'warning'].includes(message.type()) && problems.push(message.text()))
    page.on('pageerror', (error) => problems.push(error.message))

    await page.goto(url)
    const list = page.getByRole('table', { name: table })
    await expect(list.getByRole('cell').first()).toBeVisible()
    await expect(page.getByText('Made-up sample data.')).toBeVisible()
    await expect(page.locator('main')).toContainText(/CAD\s[\d,]+\.\d\d/)
    await expect(page.locator('main')).not.toContainText('$')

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
  ['notes', '/notes', 'Notes', 'Description'],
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
    // All transactions and a heading for each of the 24 months, counted from 0.
    .toBe(total + 24 - 1)
  expect(await rows(page).count()).toBeLessThan(60)
  await expectNoSidewaysScroll(page)
  expect(await page.evaluate(() => (window as unknown as { errors: string[] }).errors)).toEqual([])
  await screenshot(page, 'transactions-end')
})

test('transactions can be searched and filtered', async ({ page }) => {
  await page.goto('/transactions')
  await page.getByRole('button', { name: 'Account: All accounts' }).click()
  await page.getByRole('checkbox', { name: 'Pocket Wallet (PHP)' }).check()
  await screenshot(page, 'account-filter')
  await page.getByRole('button', { name: 'Done' }).click()
  const summary = page.locator('dl')
  await expect(summary).toHaveCount(1)
  await expect(summary).toContainText('PHP')

  await page.getByLabel('Search descriptions').fill('jeepney')
  const cells = page.getByRole('table').getByRole('cell')
  await expect(cells.filter({ hasText: 'Wet market' })).toHaveCount(0)
  await expect(cells.filter({ hasText: 'Jeepney fare' }).first()).toBeVisible()

  await page.getByLabel('Search descriptions').fill('nothing like this')
  await expect(page.getByText('No transactions match.')).toBeVisible()
})

test('cash flow moves between months, not past this one', async ({ page }) => {
  await page.goto('/cash-flow')
  const next = page.getByRole('button', { name: 'Next month' })
  const month = page.locator('main [aria-live]')
  const current = await month.innerText()
  await expect(next).toBeDisabled()
  await page.getByRole('button', { name: 'Previous month' }).click()
  await expect(month).not.toHaveText(current)
  await next.click()
  await expect(month).toHaveText(current)
})

test('a note can be added and deleted', async ({ page }) => {
  await page.goto('/notes')
  const count = page.getByText(/[\d,]+ notes?$/)
  const before = await count.innerText()

  await page.getByRole('button', { name: 'Add note' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add note' })
  await dialog.getByLabel('Description').fill('Borrowed umbrella')
  await dialog.getByLabel('Amount').fill('lots')
  await dialog.getByLabel('Currency').selectOption('PHP')
  await dialog.getByLabel('Category').selectOption('Transit')
  await dialog.getByRole('button', { name: 'Save note' }).click()
  await expect(dialog.getByRole('alert')).toContainText('number')

  await dialog.getByLabel('Amount').fill('1234,5')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  const small = await dialog.locator('button, input, select').evaluateAll((elements) =>
    elements.filter((element) => element.getBoundingClientRect().height < 44).length,
  )
  expect(small).toBe(0)
  await screenshot(page, 'add-note')
  await dialog.getByRole('button', { name: 'Save note' }).click()
  await expect(dialog).toHaveCount(0)

  const row = page.getByRole('row').filter({ hasText: 'Borrowed umbrella' })
  await expect(row).toContainText(/-PHP\s1,234\.50/)
  await expect(count).not.toHaveText(before)

  // Kept while moving around the app: the pages share one data source.
  await page.getByRole('link', { name: 'Budgets' }).click()
  await page.getByRole('link', { name: 'Notes' }).click()
  await expect(row).toBeVisible()

  await row.getByRole('button', { name: /Delete note/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  await expect(row).toBeVisible()
  await row.getByRole('button', { name: /Delete note/ }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await row.getByRole('button', { name: /Delete note/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click()
  await expect(row).toHaveCount(0)
  await expect(count).toHaveText(before)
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
