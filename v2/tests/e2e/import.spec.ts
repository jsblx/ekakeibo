import path from 'node:path'
import { devices, expect, test, type BrowserContext, type Page } from '@playwright/test'
import type { Pool } from 'pg'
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
import { chooseCategory } from './choose-category.ts'

// Importing bank files in the built app. All files are made up.

let app: RunningApp
let database: Pool
let session: Awaited<ReturnType<BrowserContext['cookies']>> = []
const problems: string[] = []

test.beforeAll(async () => {
  session = []
  app = await startApp((owner) => {
    database = owner
    return addMadeUpBooks(owner, { today: today() })
  })
})
test.afterAll(() => app?.stop())

test.beforeEach(async ({ page }) => {
  problems.length = 0
  // The server allows one address 600 requests a minute, and every test here comes from the same one.
  // A page loaded on a phone asks some 30 times, so four tests in a row would be refused as one person.
  await database.query(`delete from ekakeibo.rate_limits where key like 'api %'`)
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
const row = (page: Page, text: string | RegExp) => page.getByRole('row').filter({ hasText: text })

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

const step = (page: Page) => page.getByRole('list', { name: 'Steps of an import' }).locator('[aria-current=step]')
/** From step 1, where the file is staged, to step 2, where its rows are compared with the account. */
async function detect(page: Page) {
  await expect(step(page)).toHaveText('1Import')
  await page.getByRole('button', { name: 'Detect duplicates' }).click()
  await expect(step(page)).toHaveText('2Detect and flag')
  await expect(page.getByRole('button', { name: 'Go on to confirm' })).toBeVisible()
}
/** From step 2 through step 3 to the saved rows. */
async function confirmAndSave(page: Page, count: number) {
  await page.getByRole('button', { name: 'Go on to confirm' }).click()
  await expect(step(page)).toHaveText('3Confirm')
  await page.getByRole('button', { name: `Save ${count} ${count === 1 ? 'transaction' : 'transactions'}` }).click()
  await expect(page.getByText(new RegExp(`^${count} transactions? saved to`))).toBeVisible()
}
const flagged = (page: Page) => page.getByRole('table', { name: 'Flagged rows' })
const flaggedRow = (page: Page, text: string) => flagged(page).getByRole('row').filter({ hasText: text })
const decision = (page: Page, description: string) =>
  flagged(page).getByRole('radiogroup', { name: new RegExp(`^Decision for ${description},`) })
const decide = (page: Page, description: string, choice: 'Skip' | 'Import') =>
  decision(page, description).getByRole('radio', { name: choice }).check()
/** The lines under the sum of step 3. */
const expectSummary = async (page: Page, lines: Record<string, number>) => {
  for (const [name, count] of Object.entries(lines)) {
    await expect(page.getByRole('term').filter({ hasText: name }).locator('xpath=following-sibling::dd')).toHaveText(String(count))
  }
}

test.describe('in a wide window', () => {
  test.use({ viewport: { width: 1280, height: 800 } })

  test('a file is looked through, saved, recognised the second time, and undone', async ({ page }) => {
    // The way to it, from the plus of Transactions, is in add-menu.spec.ts. More has no entry for it.
    await page.goto(`${app.origin}/import`)
    await expect(page.getByText('Nothing imported yet.')).toBeVisible()
    await expectGoodLayout(page)
    await screenshot(page, 'import-start', { fullPage: false })

    // A rule for one of the merchants.
    await page.getByRole('link', { name: 'Category rules' }).click()
    await expect(page.getByText('No rules yet.')).toBeVisible()
    await page.getByRole('button', { name: 'Add rule' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(/^Contains these words/).fill('grocer made up')
    await chooseCategory(dialog.getByLabel('Category'), 'Groceries')
    await expectGoodLayout(page)
    await screenshot(page, 'add-rule', { fullPage: false })
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(row(page, 'grocer made up')).toContainText('Groceries')
    await expectGoodLayout(page)
    await screenshot(page, 'category-rules', { fullPage: false })
    await page.getByRole('link', { name: 'Back to Import' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Import' })).toBeVisible()

    // Step 1: the file is staged in the browser, and the server hears nothing of it.
    const posted: string[] = []
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().includes('/api/imports')) posted.push(new URL(request.url()).pathname)
    })
    await choose(page, SAMPLE)
    await expect(page.getByText('1 line is left out:')).toBeVisible()
    await expect(page.getByText(/made-up-one-amount\.csv: 6 rows staged, read as: .+ Nothing is saved yet\./)).toBeVisible()
    await expectGoodLayout(page)
    await screenshot(page, 'import-staged', { fullPage: false })
    expect(posted).toEqual([])

    // Step 2: the second of two equal rows of the file is flagged, with the first as what it resembles.
    await detect(page)
    expect(posted).toEqual(['/api/imports/review'])
    await expect(page.getByText(/^1 of 6 staged rows is flagged/)).toBeVisible()
    await expect(flagged(page).getByRole('row')).toHaveCount(2)
    await expect(flaggedRow(page, 'KITE CAFE 77')).toContainText('Duplicate. Matched: date, amount, description')
    await expect(flaggedRow(page, 'KITE CAFE 77')).toContainText('another row of this file')
    await expect(flaggedRow(page, 'KITE CAFE 77')).toContainText('Recommended: Skip')
    await expect(decision(page, 'KITE CAFE 77').getByRole('radio', { name: 'Skip' })).toBeChecked()
    await expect(row(page, 'MADE-UP GROCER')).toContainText('From a rule')
    await expect(row(page, 'KITE CAFE 77')).toHaveCount(2)
    // One category for both rows of a merchant.
    await row(page, 'KITE CAFE 77').first().getByRole('button', { name: /Category of/ }).click()
    await chooseCategory(dialog.getByLabel('Category'), 'Dining out')
    await expect(dialog.getByRole('checkbox', { name: 'Also for the other row of this merchant' })).toBeChecked()
    await expectGoodLayout(page)
    await screenshot(page, 'import-category', { fullPage: false })
    await dialog.getByRole('button', { name: 'Set category' }).click()
    await expect(row(page, 'KITE CAFE 77').filter({ hasText: 'Dining out' })).toHaveCount(2)
    await page.getByRole('checkbox', { name: /Save BICYCLE REPAIR/ }).uncheck()
    // There were two coffees that day: the recommended skip is overridden.
    await decide(page, 'KITE CAFE 77', 'Import')
    await expect(flaggedRow(page, 'KITE CAFE 77')).toContainText('Overridden')
    await expectGoodLayout(page)
    await screenshot(page, 'import-review', { fullPage: false })

    // Step 3: what will be saved, and back to step 2 with everything as it was.
    await page.getByRole('button', { name: 'Go on to confirm' }).click()
    await expectSummary(page, { 'Rows staged': 6, 'To add': 5, 'Skipped as duplicates': 0, 'Recommendations overridden': 1 })
    await expectGoodLayout(page)
    await screenshot(page, 'import-confirm', { fullPage: false })
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(decision(page, 'KITE CAFE 77').getByRole('radio', { name: 'Import' })).toBeChecked()
    await expect(page.getByRole('checkbox', { name: /Save BICYCLE REPAIR/ })).not.toBeChecked()
    expect(posted).toEqual(['/api/imports/review'])
    await confirmAndSave(page, 5)
    expect(posted).toEqual(['/api/imports/review', '/api/imports'])
    await expect(row(page, 'made-up-one-amount.csv')).toContainText('5')
    await expectGoodLayout(page)
    await screenshot(page, 'import-saved', { fullPage: false })

    // The same file again: only what was left out is new, and the merchant is remembered.
    await choose(page, SAMPLE)
    await detect(page)
    await expect(page.getByText(/^5 of 6 staged rows are flagged/)).toBeVisible()
    await expect(flaggedRow(page, 'KITE CAFE 77')).toHaveCount(2)
    await expect(flaggedRow(page, 'KITE CAFE 77').first()).toContainText('Duplicate. Matched: date, amount, description')
    await expect(flaggedRow(page, 'KITE CAFE 77').first()).toContainText('on this account')
    await expect(flaggedRow(page, 'KITE CAFE 77').first()).toContainText('Recommended: Skip')
    await expect(flaggedRow(page, 'KITE CAFE 77').first()).toContainText('As last time')
    await expect(flaggedRow(page, 'BICYCLE REPAIR')).toHaveCount(0)
    await expect(page.getByRole('checkbox', { name: /Save BICYCLE REPAIR/ })).toBeChecked()
    await screenshot(page, 'import-duplicates')
    await page.getByRole('button', { name: 'Go on to confirm' }).click()
    await expectSummary(page, { 'To add': 1, 'Skipped as duplicates': 5, 'Recommendations overridden': 0 })
    await expect(page.getByRole('button', { name: 'Save 1 transaction' })).toBeVisible()
    await page.getByRole('button', { name: 'Back', exact: true }).click()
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

  test('a near match is flagged as possible, and both recommendations can be overridden', async ({ page }) => {
    await openImport(page)
    await choose(page, {
      name: 'august.csv',
      text: 'Date,Description,Amount\n2031-08-01,Quartz Lamp Store,-40\n2031-08-02,Violet Ink Supply,-9\n',
    })
    await detect(page)
    await expect(page.getByText(/^No rows are flagged/)).toBeVisible()
    await expect(flagged(page)).toHaveCount(0)
    await confirmAndSave(page, 2)

    // Exported again a few days later: one row as it was, one a day off with another word, one new.
    await choose(page, {
      name: 'august-again.csv',
      text: 'Date,Description,Amount\n2031-08-01,Quartz Lamp Store,-40.00\n2031-08-03,Violet Ink Supply Online,-9\n2031-08-04,Amber Kiosk,-5\n',
    })
    await detect(page)
    await expect(page.getByText(/^2 of 3 staged rows are flagged/)).toBeVisible()
    await expect(flaggedRow(page, 'Quartz Lamp Store')).toContainText('Duplicate. Matched: date, amount, description')
    await expect(flaggedRow(page, 'Quartz Lamp Store')).toContainText(/“Quartz Lamp Store”.*Aug\.? 1, 2031.*40\.00, on this account/)
    await expect(decision(page, 'Quartz Lamp Store').getByRole('radio', { name: 'Skip' })).toBeChecked()
    const near = flaggedRow(page, 'Violet Ink Supply Online')
    await expect(near).toContainText('Possible duplicate. Matched: date (closely), amount, description (closely)')
    await expect(near).toContainText(/“Violet Ink Supply”.*Aug\.? 2, 2031.*9\.00, on this account/)
    await expect(near).toContainText('Recommended: Import')
    await expect(decision(page, 'Violet Ink Supply Online').getByRole('radio', { name: 'Import' })).toBeChecked()
    await expect(flaggedRow(page, 'Amber Kiosk')).toHaveCount(0)

    // Both ways: the recommended import is skipped, the recommended skip is imported.
    await decide(page, 'Violet Ink Supply Online', 'Skip')
    await decide(page, 'Quartz Lamp Store', 'Import')
    await expect(flagged(page).getByText('Overridden')).toHaveCount(2)
    await expectGoodLayout(page)
    await screenshot(page, 'import-overridden', { fullPage: false })
    await page.getByRole('button', { name: 'Go on to confirm' }).click()
    await expectSummary(page, { 'Rows staged': 3, 'To add': 2, 'Skipped as duplicates': 1, 'Recommendations overridden': 2 })
    const sent = page.waitForRequest((request) => request.method() === 'POST' && request.url().endsWith('/api/imports'))
    await page.getByRole('button', { name: 'Save 2 transactions' }).click()
    const { rows } = (await sent).postDataJSON() as { rows: { description: string }[] }
    expect(rows.map((one) => one.description)).toEqual(['Quartz Lamp Store', 'Amber Kiosk'])
    await expect(page.getByText(/^2 transactions saved to/)).toBeVisible()

    for (const name of ['august-again.csv', 'august.csv']) {
      await page.getByRole('button', { name: `Undo import of ${name}` }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Undo import' }).click()
      await expect(row(page, name)).toHaveCount(0)
    }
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
    await detect(page)
    await expect(row(page, 'Paper Lantern')).toContainText(/\+₱1,250\.50/)
    await expect(row(page, 'Paper Lantern')).toContainText(/Apr\.? 3, 2031/)
    // How the file is read is chosen in step 1, which the steps lead back to.
    await page.getByRole('button', { name: 'Back to step 1: Import' }).click()
    await page.getByRole('checkbox', { name: /^Swap in and out/ }).check()
    await detect(page)
    await expect(row(page, 'Paper Lantern')).toContainText(/-₱1,250\.50/)
    await expect(row(page, 'Refund')).toContainText(/\+₱20\.00/)

    // An answer that never arrives: the rows stay, and trying again says that they are saved.
    await page.route('**/api/imports', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      await route.fetch()
      await route.abort()
    })
    await page.getByRole('button', { name: 'Go on to confirm' }).click()
    await page.getByRole('button', { name: 'Save 2 transactions' }).click()
    await expect(page.getByRole('alert')).toContainText('did not work')
    await page.unroute('**/api/imports')
    await page.getByRole('button', { name: 'Save 2 transactions' }).click()
    await expect(page.getByRole('alert')).toContainText('saved already')
    problems.length = 0 // The browser logs both failures by itself.
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await page.getByRole('button', { name: 'Close without saving' }).click()
    await expect(row(page, 'card.csv')).toContainText('2')
  })

  test('thousands of rows stay quick to scroll, tick and filter, at every width', async ({ page }) => {
    const lines = Array.from(
      { length: 6000 },
      // Every word and amount only once: rows of one day with the same words would be flagged as possible duplicates.
      (_, i) => `2031-${String(12 - Math.floor(i / 500)).padStart(2, '0')}-10,Imaginary${i} shop${i} with${i} rather${i} long${i} name${i} town${i},-${i}.25`,
    )
    await openImport(page)
    await choose(page, { name: 'long.csv', text: `Date,Description,Amount\n${lines.join('\n')}\n` })
    await expect(page.getByText(/6,000 rows staged/)).toBeVisible()
    await detect(page)
    await expect(page.getByText(/^No rows are flagged/)).toBeVisible()
    expect(await page.getByRole('row').count()).toBeLessThan(60)

    const tick = page.getByRole('table').getByRole('checkbox').first()
    const start = Date.now()
    await tick.click()
    await expect(tick).not.toBeChecked()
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
      // Up to 768 px wide it is a phone's page, which leads back to Transactions.
      await expect(page.getByRole('link', { name: 'Back to Transactions' })).toHaveCount(width <= 768 ? 1 : 0)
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

    await page.getByRole('button', { name: 'Go on to confirm' }).click()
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

  test('a file is chosen on the phone and goes through the three steps to confirm', async ({ page }) => {
    // The way to it: "More", where the category rules are too.
    await page.goto(`${app.origin}/category-rules`)
    await expect(page.getByRole('heading', { level: 1, name: 'Category rules' })).toBeVisible()
    await page.getByRole('link', { name: 'Back to More' }).click()
    await expect(page.getByRole('main').getByRole('link', { name: 'Import', exact: true })).toHaveCount(0)
    await page.goto(`${app.origin}/import`)
    await expect(page.getByRole('main')).not.toContainText(/computer|bigger screen/i)
    await expect(page.getByLabel('Into account')).toBeVisible()
    await expect(page.getByLabel('CSV file from your bank')).toBeVisible()
    // The made-up file is only offered with the sample data.
    await expect(page.getByRole('button', { name: 'Try a made-up file' })).toHaveCount(0)
    await expectGoodLayout(page)
    await screenshot(page, 'import-phone', { fullPage: false })

    // Saved once, so that the second time its row is flagged.
    const file = { name: 'phone.csv', text: 'Date,Description,Amount\n2031-05-05,Paper Boat,-12\n2031-05-06,Reed Flute,-8\n' }
    await choose(page, file)
    await detect(page)
    await confirmAndSave(page, 2)
    await expect(row(page, 'phone.csv')).toContainText('2 lines')

    await choose(page, { ...file, text: `${file.text}2031-05-07,Glass Pier,-5\n` })
    await expectGoodLayout(page)
    await detect(page)
    await expect(page.getByText(/^2 of 3 staged rows are flagged/)).toBeVisible()
    await expect(flaggedRow(page, 'Paper Boat')).toContainText('Recommended: Skip')
    await expect(flaggedRow(page, 'Paper Boat')).toContainText('-C$12.00')
    await decide(page, 'Paper Boat', 'Import')
    await expect(flaggedRow(page, 'Paper Boat')).toContainText('Overridden')
    await page.getByRole('button', { name: /^Category of Glass Pier/ }).click()
    await chooseCategory(page.getByRole('dialog').getByLabel('Category'), 'Dining out')
    await page.getByRole('dialog').getByRole('button', { name: 'Set category' }).click()
    await settled(page)
    await expectGoodLayout(page)
    await screenshot(page, 'import-flagged-phone')
    await page.getByRole('button', { name: 'Go on to confirm' }).click()
    await expectSummary(page, { 'Rows staged': 3, 'To add': 2, 'Skipped as duplicates': 1, 'Recommendations overridden': 1 })
    await expectGoodLayout(page)
    await page.getByRole('button', { name: 'Save 2 transactions' }).click()
    await expect(page.getByText(/^2 transactions saved to/)).toBeVisible()

    // The menu of an earlier import leads to its transactions; it does not offer to undo it.
    await hold(row(page, 'phone.csv').first())
    const menu = page.getByRole('dialog')
    await expect(menu.getByRole('button', { name: /undo/i })).toHaveCount(0)
    await expect(menu).not.toContainText(/computer|bigger screen/i)
    await menu.getByRole('button', { name: 'See transactions' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Transactions' })).toBeVisible()
  })

  test('a suggested category rule is added, and a rule is added, changed and deleted', async ({ page }) => {
    // Two rows of one merchant given a category by hand make a suggestion.
    await page.setViewportSize(WIDE)
    await openImport(page)
    await choose(page, {
      name: 'bakery.csv',
      text: 'Date,Description,Amount\n2031-06-05,Lantern Bakery,-7\n2031-06-06,Lantern Bakery,-8\n',
    })
    await detect(page)
    await row(page, 'Lantern Bakery').first().getByRole('button', { name: /Category of/ }).click()
    await chooseCategory(page.getByRole('dialog').getByLabel('Category'), 'Dining out')
    await page.getByRole('dialog').getByRole('button', { name: 'Set category' }).click()
    await confirmAndSave(page, 2)
    await page.setViewportSize(viewport)

    await page.goto(`${app.origin}/category-rules`)
    const suggested = page.getByRole('table', { name: 'Suggested rules' }).getByRole('row').filter({ hasText: /lantern/i })
    await expect(suggested).toContainText('Becomes Dining out')
    await expectGoodLayout(page)
    await screenshot(page, 'category-rules-phone', { fullPage: false })

    // Open from the start.
    await expect(suggested).toContainText('Comes from')
    await hold(suggested)
    await page.getByRole('dialog').getByRole('button', { name: 'Add rule' }).click()
    const rules = page.getByRole('table', { name: 'Category rules' })
    await expect(rules.getByRole('row').filter({ hasText: /lantern/i })).toContainText('Becomes Dining out')
    await expectGoodLayout(page)

    // A rule of one's own: written, changed and deleted on the phone.
    const dialog = page.getByRole('dialog')
    await page.getByRole('button', { name: 'Add rule', exact: true }).click()
    await dialog.getByLabel(/Contains these words/).fill('kite stall')
    await chooseCategory(dialog.getByLabel('Category'), 'Dining out')
    await dialog.getByRole('button', { name: 'Save' }).click()
    const own = rules.getByRole('row').filter({ hasText: /kite/i })
    await expect(own).toContainText('Becomes Dining out')
    await hold(own)
    await dialog.getByRole('button', { name: 'Edit rule' }).click()
    await dialog.getByLabel(/Contains these words/).fill('kite market')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(own).toContainText('kite market')
    await hold(own)
    await dialog.getByRole('button', { name: 'Delete rule…' }).click()
    await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(own).toHaveCount(0)
  })

  test('an open file and the question about undoing keep their choices on the narrower screen', async ({ page }) => {
    await page.setViewportSize(WIDE)
    await openImport(page)
    await choose(page, {
      name: 'narrowed.csv',
      text: 'Date,Description,Amount\n2031-07-01,Quill Depot,-11\n2031-07-02,Marble Baths,-13\n2031-07-03,Tin Whistle,-17\n',
    })
    await detect(page)
    await page.getByRole('checkbox', { name: /Save Marble Baths/ }).uncheck()
    const category = page.getByRole('button', { name: /^Category of Quill Depot/ })
    await category.click()
    const dialog = page.getByRole('dialog')
    await chooseCategory(dialog.getByLabel('Category'), 'Dining out')
    await dialog.getByRole('button', { name: 'Set category' }).click()

    await page.setViewportSize(viewport)
    await expect(page.getByRole('link', { name: 'Back to Transactions' })).toBeVisible()
    await expect(page.getByRole('checkbox', { name: /Save Marble Baths/ })).not.toBeChecked()
    await expect(page.getByRole('checkbox', { name: /Save Quill Depot/ })).toBeChecked()
    await expect(page.getByRole('checkbox', { name: /Save Tin Whistle/ })).toBeChecked()
    await expect(category).toHaveAccessibleName(/Dining out$/)
    await settled(page)
    await expectGoodLayout(page)
    await screenshot(page, 'import-review-phone', { fullPage: false })
    await category.click()
    await expect(dialog.getByLabel('Category')).toHaveText('Dining out')
    await expectGoodLayout(page)
    await screenshot(page, 'import-category-phone', { fullPage: false })
    await dialog.getByRole('button', { name: 'Cancel' }).click()

    // Step 3 at the width of a phone.
    await page.getByRole('button', { name: 'Go on to confirm' }).click()
    await expectSummary(page, { 'Rows staged': 3, 'To add': 2, 'Skipped as duplicates': 0, 'Left out by you': 1 })
    await settled(page)
    await expectGoodLayout(page)
    await screenshot(page, 'import-confirm-phone', { fullPage: false })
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
    await expect(page.getByRole('link', { name: 'Back to Transactions' })).toBeVisible()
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
      await expect(page.getByRole('link', { name: 'Back to Transactions' })).toBeVisible()
      await settled(page)
      await expectGoodLayout(page)
      await screenshot(page, name, { fullPage: false })
      await page.setViewportSize(WIDE)
    }

    // No account of one's own: the other person only has a shared one, and a bank file needs an account.
    await page.context().clearCookies()
    await signIn(page, app.origin, MEMBER)
    await openImport(page)
    await expect(page.getByText('A bank file belongs to an account, and you have none yet.')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Go to accounts' })).toBeVisible()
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
    await narrowed('import-staged-phone')
    await detect(page)
    await confirmAndSave(page, 1)
    await narrowed('import-saved-phone')

    // The same file again: its row is on the account now.
    await choose(page, { name: 'dates.csv', text: 'Date,Description,Amount\n03/04/2031,Copper Kettle,-9\n' })
    await question.selectOption({ index: 1 })
    await detect(page)
    await expect(flaggedRow(page, 'Copper Kettle')).toContainText('Duplicate. Matched: date, amount, description')
    await expect(flaggedRow(page, 'Copper Kettle')).toContainText('on this account')
    await expect(flaggedRow(page, 'Copper Kettle')).toContainText('Recommended: Skip')
    await narrowed('import-duplicates-phone')
    // On the phone's width, the skip is overridden and the row is among those to save.
    await page.setViewportSize(viewport)
    await decide(page, 'Copper Kettle', 'Import')
    await expect(flaggedRow(page, 'Copper Kettle')).toContainText('Overridden')
    await page.getByRole('button', { name: 'Go on to confirm' }).click()
    await expectSummary(page, { 'To add': 1, 'Skipped as duplicates': 0, 'Recommendations overridden': 1 })
    await expect(page.getByRole('button', { name: 'Save 1 transaction' })).toBeVisible()
  })
})

// The build with sample data, which the configuration serves: nothing here asks the server.
for (const [name, size] of [
  ['a phone', devices['Pixel 7'].viewport],
  ['a wide window', { width: 1280, height: 800 }],
] as const) {
  test(`with the sample data on ${name}, the made-up file imported twice has its rows flagged the second time`, async ({
    page,
    baseURL,
  }) => {
    const asked: string[] = []
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/api/')) asked.push(request.url())
    })
    await page.setViewportSize(size)
    await page.goto(`${baseURL}/import`)
    await expect(page.getByRole('heading', { level: 1, name: 'Import' })).toBeVisible()
    await expect(step(page)).toHaveText('1Import')

    await page.getByRole('button', { name: 'Try a made-up file' }).click()
    await expect(page.getByText(/everyday-chequing-.+\.csv: 17 rows staged/)).toBeVisible()
    await detect(page)
    // Six sample transactions as they are, three a day off with a word more, one new row twice, and
    // two rows that note placeholders wait for.
    await expect(page.getByText(/^12 of 17 staged rows are flagged/)).toBeVisible()
    await expect(flagged(page).getByText('Recommended: Skip')).toHaveCount(7)
    await expect(flagged(page).getByText('Recommended: Import')).toHaveCount(3)
    await expect(flagged(page).getByText('Recommended: merge into the note')).toHaveCount(2)
    await expect(flaggedRow(page, 'Parking meter')).toContainText('another row of this file')
    await settled(page)
    await expectGoodLayout(page)
    await screenshot(page, `import-sample-flagged-${size.width}`)
    // One of each is overridden.
    await flagged(page).getByRole('radiogroup').filter({ has: page.getByRole('radio', { name: 'Import', checked: true }) }).first().getByRole('radio', { name: 'Skip' }).check()
    await decide(page, 'Parking meter', 'Import')
    await expect(flagged(page).getByText('Overridden')).toHaveCount(2)
    await page.getByRole('button', { name: 'Go on to confirm' }).click()
    await expectSummary(page, {
      'Rows staged': 17,
      'To add': 8,
      'Merged into your notes': 2,
      'Skipped as duplicates': 7,
      'Recommendations overridden': 2,
    })
    await settled(page)
    await expectGoodLayout(page)
    await screenshot(page, `import-sample-confirm-${size.width}`, { fullPage: false })
    await page.getByRole('button', { name: 'Save 8 transactions and merge 2' }).click()
    await expect(page.getByText(/^8 transactions saved to Everyday Chequing\. 2 merged into your notes\./)).toBeVisible()
    await expect(row(page, /everyday-chequing-/)).toContainText('8')

    // The same file again: what was added or merged is on the account now. The near match that was
    // skipped is still only near, and importing it is recommended again.
    await page.getByRole('button', { name: 'Try a made-up file' }).click()
    await detect(page)
    await expect(page.getByText(/^17 of 17 staged rows are flagged/)).toBeVisible()
    // The one row to import is far down the list of a phone, which only draws the rows near the screen:
    // the sum of step 3 counts it.
    await page.getByRole('button', { name: 'Go on to confirm' }).click()
    await expectSummary(page, { 'To add': 1, 'Skipped as duplicates': 16, 'Recommendations overridden': 0 })
    expect(asked).toEqual([])
  })
}
