import path from 'node:path'
import { devices, expect, test, type BrowserContext, type Page } from '@playwright/test'
import { today } from '../../app/data/dates.ts'
import { addMadeUpBooks, MEMBER, OWNER } from '../../scripts/made-up-books.ts'
import {
  expectGoodLayout,
  hold,
  screenshot,
  searchField,
  signIn,
  startApp,
  type RunningApp,
} from './running-app.ts'

// Importing bank files in the built app. All files are made up.

let app: RunningApp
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
  } else await page.context().addCookies(session)
})
test.afterEach(() => expect(problems).toEqual([]))

/**
 * A new width reaches the page a moment later, and it then draws rows and its header anew. Until it is
 * done, an element can be gone again between being found and being measured, and counts as 0 high.
 */
const settled = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        let quiet = 0
        const observer = new MutationObserver(() => (quiet = 0))
        observer.observe(document.body, { subtree: true, childList: true, attributes: true })
        const frame = () => {
          if (++quiet < 10) return void requestAnimationFrame(frame)
          observer.disconnect()
          done()
        }
        requestAnimationFrame(frame)
      }),
  )

const SAMPLE = path.resolve(import.meta.dirname, '../samples/made-up-one-amount.csv')
const row = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text })

async function openImport(page: Page, account?: string) {
  await page.goto(`${app.origin}/import`)
  await expect(page.getByRole('heading', { level: 1, name: 'Import' })).toBeVisible()
  if (account) await page.getByLabel('Into account').selectOption({ label: account })
}
const choose = (page: Page, file: string | { name: string; text: string }) =>
  page
    .getByLabel('CSV file from your bank')
    .setInputFiles(
      typeof file === 'string' ? file : { name: file.name, mimeType: 'text/csv', buffer: Buffer.from(file.text) },
    )

test.describe('in a wide window', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('a file is looked through, saved, recognised the second time, and undone', async ({ page }) => {
    // The way to it, first.
    await page.goto(app.origin)
    const link = page.getByRole('link', { name: 'Import', exact: true })
    const more = page.getByRole('link', { name: 'More', exact: true })
    await expect(link.or(more).filter({ visible: true }).first()).toBeVisible()
    if (await more.isVisible()) await more.click()
    await link.filter({ visible: true }).click()
    await expect(page.getByText('Nothing imported yet.')).toBeVisible()
    await expectGoodLayout(page)
    await screenshot(page, 'import-start', { fullPage: false })

    // A rule for one of the merchants.
    await page.getByRole('link', { name: 'Category rules' }).click()
    await expect(page.getByText('No rules yet.')).toBeVisible()
    await page.getByRole('button', { name: 'Add rule' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(/^Contains these words/).fill('grocer made up')
    await dialog.getByLabel('Category').selectOption('Groceries')
    await expectGoodLayout(page)
    await screenshot(page, 'add-rule', { fullPage: false })
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(row(page, 'grocer made up')).toContainText('Groceries')
    await expectGoodLayout(page)
    await screenshot(page, 'category-rules', { fullPage: false })
    await page.getByRole('link', { name: 'Back to Import' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Import' })).toBeVisible()

    await choose(page, SAMPLE)
    await expect(page.getByText('1 line is left out:')).toBeVisible()
    await expect(row(page, 'MADE-UP GROCER')).toContainText('From a rule')
    await expect(row(page, 'KITE CAFE 77')).toHaveCount(2)
    // One category for both rows of a merchant.
    await row(page, 'KITE CAFE 77').first().getByRole('button', { name: /Category of/ }).click()
    await dialog.getByLabel('Category').selectOption('Dining out')
    await expect(dialog.getByRole('checkbox', { name: 'Also for the other row of this merchant' })).toBeChecked()
    await expectGoodLayout(page)
    await screenshot(page, 'import-category', { fullPage: false })
    await dialog.getByRole('button', { name: 'Set category' }).click()
    await expect(row(page, 'KITE CAFE 77').filter({ hasText: 'Dining out' })).toHaveCount(2)
    await page.getByRole('checkbox', { name: /Save BICYCLE REPAIR/ }).uncheck()
    await expectGoodLayout(page)
    await screenshot(page, 'import-review', { fullPage: false })
    await page.getByRole('button', { name: 'Save 5 transactions' }).click()
    await expect(page.getByText(/^5 transactions saved to/)).toBeVisible()
    await expect(row(page, 'made-up-one-amount.csv')).toContainText('5')
    await expectGoodLayout(page)
    await screenshot(page, 'import-saved', { fullPage: false })

    // The same file again: only what was left out is new, and the merchant is remembered.
    await choose(page, SAMPLE)
    await expect(page.getByRole('button', { name: 'Save 1 transaction' })).toBeVisible()
    await expect(row(page, 'KITE CAFE 77').first()).toContainText('Already on this account')
    await expect(row(page, 'KITE CAFE 77').first()).toContainText('As last time')
    await page.getByRole('combobox', { name: 'Show' }).selectOption('Possible duplicates')
    await expect(row(page, 'BICYCLE REPAIR')).toHaveCount(0)
    await screenshot(page, 'import-duplicates')
    await page.getByRole('button', { name: 'Close without saving' }).click()

    await page.goto(`${app.origin}/transactions`)
    await (await searchField(page, 'Search descriptions')).fill('kite cafe 77')
    await expect(page.getByText('2 transactions', { exact: true })).toBeVisible()
    await expect(row(page, 'KITE CAFE 77').first()).toContainText('Dining out')

    await openImport(page)
    await page.getByRole('button', { name: 'Undo import of made-up-one-amount.csv' }).click()
    await expect(dialog).toContainText('5 transactions are deleted')
    await screenshot(page, 'import-undo', { fullPage: false })
    await dialog.getByRole('button', { name: 'Undo import' }).click()
    await expect(page.getByText('Nothing imported yet.')).toBeVisible()
    await page.goto(`${app.origin}/transactions`)
    await (await searchField(page, 'Search descriptions')).fill('kite cafe 77')
    await expect(page.getByText('No transactions match.')).toBeVisible()
  })

  test('asks how to read dates, can swap in and out, and says why a file cannot be used', async ({ page }) => {
    await openImport(page, 'Pocket Wallet (PHP)')
    await choose(page, { name: 'photo.csv', text: 'nothing of use' })
    await expect(page.getByRole('alert')).toContainText('photo.csv: This file is of no known format.')
    await expectGoodLayout(page)
    await page.getByRole('button', { name: 'Choose another file' }).click()

    const text = 'Date,Merchant,Amount\n03/04/2031,Paper Lantern,"1,250.50"\n04/04/2031,Refund,-20\n'
    await choose(page, { name: 'card.csv', text })
    await page.getByLabel('Which day is 03/04/2031 in this file?').selectOption({ index: 2 })
    await expect(row(page, 'Paper Lantern')).toContainText(/\+PHP\s1,250\.50/)
    await expect(row(page, 'Paper Lantern')).toContainText(/Apr\.? 3, 2031/)
    await page.getByRole('checkbox', { name: /^Swap in and out/ }).check()
    await expect(row(page, 'Paper Lantern')).toContainText(/-PHP\s1,250\.50/)
    await expect(row(page, 'Refund')).toContainText(/\+PHP\s20\.00/)

    // An answer that never arrives: the rows stay, and trying again says that they are saved.
    await page.route('**/api/imports', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      await route.fetch()
      await route.abort()
    })
    await page.getByRole('button', { name: 'Save 2 transactions' }).click()
    await expect(page.getByRole('alert')).toContainText('did not work')
    await page.unroute('**/api/imports')
    await page.getByRole('button', { name: 'Save 2 transactions' }).click()
    await expect(page.getByRole('alert')).toContainText('saved already')
    problems.length = 0 // The browser logs both failures by itself.
    await page.getByRole('button', { name: 'Close without saving' }).click()
    await expect(row(page, 'card.csv')).toContainText('2')
  })

  test('thousands of rows stay quick to scroll, tick and filter, at every width', async ({ page }) => {
    const lines = Array.from(
      { length: 6000 },
      (_, i) => `2031-${String(12 - Math.floor(i / 500)).padStart(2, '0')}-10,Imaginary shop ${i % 50} with a rather long name in the town,-${i}.25`,
    )
    await openImport(page)
    await choose(page, { name: 'long.csv', text: `Date,Description,Amount\n${lines.join('\n')}\n` })
    await expect(page.getByRole('button', { name: 'Save 6,000 transactions' })).toBeVisible()
    expect(await page.getByRole('row').count()).toBeLessThan(60)

    const tick = page.getByRole('table').getByRole('checkbox').first()
    const start = Date.now()
    await tick.click()
    await expect(page.getByRole('button', { name: 'Save 5,999 transactions' })).toBeVisible()
    const ticking = Date.now() - start
    const frames = await page.evaluate(async () => {
      const times: number[] = []
      let last = performance.now()
      for (let i = 0; i < 120; i++) {
        window.scrollBy(0, 400)
        await new Promise(requestAnimationFrame)
        const now = performance.now()
        times.push(now - last)
        last = now
      }
      return times.sort((a, b) => a - b)
    })
    console.log(`${test.info().project.name}: half of the frames under ${frames[60]!.toFixed(0)} ms, a tick ${ticking} ms`)
    expect(frames[60]).toBeLessThan(50)
    expect(ticking).toBeLessThan(1000)
    expect(await page.getByRole('row').count()).toBeLessThan(60)

    await page.evaluate(() => window.scrollTo(0, 0))
    const before = page.viewportSize()!
    for (const width of [360, 768, 769, 1005, 1094, 1160]) {
      await page.setViewportSize({ width, height: 900 })
      // Up to 768 px wide it is a phone's page, which leads back to "More".
      await expect(page.getByRole('link', { name: 'Back to More' })).toHaveCount(width <= 768 ? 1 : 0)
      await expect
        .poll(() =>
          page.locator('[data-index]').evaluateAll((rows) => {
            const found: string[] = []
            let bottom = -Infinity
            for (const element of rows) {
              const box = element.getBoundingClientRect()
              if (box.top < bottom - 1) found.push(`lies on the row above: ${element.textContent}`)
              bottom = box.bottom
              for (const cell of element.querySelectorAll('[role=cell]')) {
                if (cell.scrollWidth > cell.clientWidth + 1) found.push(`cut: ${cell.textContent}`)
              }
            }
            return rows.length ? found.slice(0, 3) : ['no rows']
          }),
        )
        .toEqual([])
      await settled(page)
      await expectGoodLayout(page)
    }
    await page.setViewportSize(before)

    await page.getByRole('button', { name: 'Save 5,999 transactions' }).click()
    await expect(page.getByText(/^5,999 transactions saved to/)).toBeVisible({ timeout: 20_000 })

    // Nothing of it stays on the device.
    const stored = await page.evaluate(async () => ({
      local: localStorage.length,
      databases: (await indexedDB.databases()).length,
    }))
    expect(stored).toEqual({ local: 0, databases: 0 })
  })
})

test.describe('at the size of a phone', () => {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7']
  test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch })
  const WIDE = { width: 1280, height: 800 }

  test('Import says where to do it and lists the earlier imports', async ({ page }) => {
    // Something to list, saved where that is done.
    await page.setViewportSize(WIDE)
    await openImport(page)
    await choose(page, { name: 'phone.csv', text: 'Date,Description,Amount\n2031-05-05,Paper Boat,-12\n' })
    await page.getByRole('button', { name: 'Save 1 transaction' }).click()
    await expect(page.getByText(/^1 transaction saved to/)).toBeVisible()
    await page.setViewportSize(viewport)

    // The way to it: "More", where the category rules are too.
    await page.goto(`${app.origin}/category-rules`)
    await expect(page.getByRole('heading', { level: 1, name: 'Category rules' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Add rule' })).toHaveCount(0)
    await page.getByRole('link', { name: 'Back to More' }).click()
    await page.getByRole('main').getByRole('link', { name: 'Import', exact: true }).click()
    await expect(page.getByText('Open eKakeibo on a computer to import a bank file.')).toBeVisible()
    await expect(page.getByLabel('CSV file from your bank')).toHaveCount(0)
    await expect(row(page, 'phone.csv')).toContainText('1 line')
    await expect(page.getByRole('button', { name: /Undo/ })).toHaveCount(0)
    await expectGoodLayout(page)
    await screenshot(page, 'import-phone', { fullPage: false })

    await page.getByRole('button', { name: 'phone.csv', exact: true }).click()
    await expect(row(page, 'phone.csv')).toContainText('on a bigger screen')
    await hold(row(page, 'phone.csv'))
    const menu = page.getByRole('dialog')
    await expect(menu.getByRole('button', { name: /Undo/ })).toHaveCount(0)
    await menu.getByRole('button', { name: 'See transactions' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Transactions' })).toBeVisible()
  })

  test('Category rules are for reading, and a suggested one can be added', async ({ page }) => {
    // Two rows of one merchant given a category by hand make a suggestion.
    await page.setViewportSize(WIDE)
    await openImport(page)
    await choose(page, {
      name: 'bakery.csv',
      text: 'Date,Description,Amount\n2031-06-05,Lantern Bakery,-7\n2031-06-06,Lantern Bakery,-8\n',
    })
    await row(page, 'Lantern Bakery').first().getByRole('button', { name: /Category of/ }).click()
    await page.getByRole('dialog').getByLabel('Category').selectOption('Dining out')
    await page.getByRole('dialog').getByRole('button', { name: 'Set category' }).click()
    await page.getByRole('button', { name: 'Save 2 transactions' }).click()
    await expect(page.getByText(/^2 transactions saved to/)).toBeVisible()
    await page.setViewportSize(viewport)

    await page.goto(`${app.origin}/category-rules`)
    const suggested = page.getByRole('table', { name: 'Suggested rules' }).getByRole('row').filter({ hasText: /lantern/i })
    await expect(suggested).toContainText('Becomes Dining out')
    await expect(page.getByRole('button', { name: 'Add rule' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: /^(Edit|Delete) rule/ })).toHaveCount(0)
    await expectGoodLayout(page)
    await screenshot(page, 'category-rules-phone', { fullPage: false })

    // Open from the start.
    await expect(suggested).toContainText('Comes from')
    await hold(suggested)
    await page.getByRole('dialog').getByRole('button', { name: 'Add rule' }).click()
    const rules = page.getByRole('table', { name: 'Category rules' })
    await expect(rules.getByRole('row').filter({ hasText: /lantern/i })).toContainText('Becomes Dining out')
    await expect(rules.getByRole('button')).toHaveCount(0)
    await expectGoodLayout(page)
  })

  test('an open file and the question about undoing keep their choices on the narrower screen', async ({ page }) => {
    await page.setViewportSize(WIDE)
    await openImport(page)
    await choose(page, {
      name: 'narrowed.csv',
      text: 'Date,Description,Amount\n2031-07-01,Quill Depot,-11\n2031-07-02,Marble Baths,-13\n2031-07-03,Tin Whistle,-17\n',
    })
    await page.getByRole('checkbox', { name: /Save Marble Baths/ }).uncheck()
    const category = page.getByRole('button', { name: /^Category of Quill Depot/ })
    await category.click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Category').selectOption('Dining out')
    await dialog.getByRole('button', { name: 'Set category' }).click()

    await page.setViewportSize(viewport)
    await expect(page.getByRole('link', { name: 'Back to More' })).toBeVisible()
    await expect(page.getByRole('checkbox', { name: /Save Marble Baths/ })).not.toBeChecked()
    await expect(page.getByRole('checkbox', { name: /Save Quill Depot/ })).toBeChecked()
    await expect(page.getByRole('checkbox', { name: /Save Tin Whistle/ })).toBeChecked()
    await expect(category).toHaveAccessibleName(/Dining out$/)
    await settled(page)
    await expectGoodLayout(page)
    await screenshot(page, 'import-review-phone', { fullPage: false })
    await category.click()
    await expect(dialog.getByLabel('Category').locator('option:checked')).toHaveText('Dining out')
    await expectGoodLayout(page)
    await screenshot(page, 'import-category-phone', { fullPage: false })
    await dialog.getByRole('button', { name: 'Cancel' }).click()

    const sent = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/api/imports'))
    await page.getByRole('button', { name: 'Save 2 transactions' }).click()
    const { rows } = (await sent).postDataJSON() as { rows: { description: string }[] }
    expect(rows.map((one) => one.description)).toEqual(['Quill Depot', 'Tin Whistle'])
    await expect(page.getByText(/^2 transactions saved to/)).toBeVisible()
    await expect(row(page, 'narrowed.csv')).toContainText('2 lines')
    for (const [merchant, count] of [
      ['Quill Depot', 1],
      ['Marble Baths', 0],
      ['Tin Whistle', 1],
    ] as const) {
      await page.goto(`${app.origin}/transactions`)
      await (await searchField(page, 'Search descriptions')).fill(merchant)
      await expect(page.getByText(count ? '1 transaction' : 'No transactions match.', { exact: true })).toBeVisible()
    }

    await page.setViewportSize(WIDE)
    await openImport(page)
    await page.getByRole('button', { name: 'Undo import of narrowed.csv' }).click()
    await page.setViewportSize(viewport)
    await expect(page.getByRole('link', { name: 'Back to More' })).toBeVisible()
    await expect(dialog).toContainText('2 transactions are deleted')
    await settled(page)
    await expectGoodLayout(page)
    await screenshot(page, 'import-undo-phone', { fullPage: false })
    await dialog.getByRole('button', { name: 'Undo import' }).click()
    await expect(dialog).toHaveCount(0)
    await expect(row(page, 'narrowed.csv')).toHaveCount(0)
  })

  test('the rarer states of Import are laid out well too', async ({ page }) => {
    const narrowed = async (name: string) => {
      await page.setViewportSize(viewport)
      await expect(page.getByRole('link', { name: 'Back to More' })).toBeVisible()
      await settled(page)
      await expectGoodLayout(page)
      await screenshot(page, name, { fullPage: false })
      await page.setViewportSize(WIDE)
    }

    // Nothing imported: the other person has not imported anything.
    await page.context().clearCookies()
    await signIn(page, app.origin, MEMBER)
    await openImport(page)
    await expect(page.getByText('Nothing imported yet.')).toBeVisible()
    await expectGoodLayout(page)
    await screenshot(page, 'import-empty-phone', { fullPage: false })
    await page.context().clearCookies()
    await page.context().addCookies(session)

    await page.setViewportSize(WIDE)
    await openImport(page)
    await choose(page, { name: 'unusable.csv', text: 'nothing of use' })
    await expect(page.getByRole('alert')).toContainText('unusable.csv: This file is of no known format.')
    await narrowed('import-unusable-phone')
    await page.getByRole('button', { name: 'Choose another file' }).click()

    await choose(page, { name: 'dates.csv', text: 'Date,Description,Amount\n03/04/2031,Copper Kettle,-9\n' })
    const question = page.getByLabel('Which day is 03/04/2031 in this file?')
    await expect(question).toBeVisible()
    await narrowed('import-date-order-phone')
    await question.selectOption({ index: 1 })
    await page.getByRole('button', { name: 'Save 1 transaction' }).click()
    await expect(page.getByText(/^1 transaction saved to/)).toBeVisible()
    await narrowed('import-saved-phone')

    // The same file again: its row is on the account now.
    await choose(page, { name: 'dates.csv', text: 'Date,Description,Amount\n03/04/2031,Copper Kettle,-9\n' })
    await question.selectOption({ index: 1 })
    await page.getByRole('combobox', { name: 'Show' }).selectOption('Possible duplicates')
    await expect(row(page, 'Copper Kettle')).toContainText('Already on this account')
    await narrowed('import-duplicates-phone')
  })
})
