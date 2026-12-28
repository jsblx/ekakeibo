import path from 'node:path'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { today } from '../../app/data/dates.ts'
import { addMadeUpBooks, OWNER } from '../../scripts/made-up-books.ts'
import {
  expectGoodLayout,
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

test('a file is looked through, saved, recognised the second time, and undone', async ({ page, isMobile }) => {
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
  // Rules are written on a bigger screen only.
  const size = page.viewportSize()!
  if (isMobile) {
    await expect(page.getByRole('button', { name: 'Add rule' })).toHaveCount(0)
    await page.setViewportSize({ width: 1024, height: 768 })
  }
  await page.getByRole('button', { name: 'Add rule' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel(/^Contains these words/).fill('grocer made up')
  await dialog.getByLabel('Category').selectOption('Groceries')
  await expectGoodLayout(page)
  await screenshot(page, 'add-rule', { fullPage: false })
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(row(page, 'grocer made up')).toContainText('Groceries')
  await page.setViewportSize(size)
  await expectGoodLayout(page)
  await screenshot(page, 'category-rules', { fullPage: false })
  // On a phone the way back leads to "More", where Import is too.
  if (isMobile) {
    await page.getByRole('link', { name: 'Back to More' }).click()
    await page.getByRole('main').getByRole('link', { name: 'Import', exact: true }).click()
  } else await page.getByRole('link', { name: 'Back to Import' }).click()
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
