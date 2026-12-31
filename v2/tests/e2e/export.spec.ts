import { readFile } from 'node:fs/promises'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { today } from '../../app/data/dates.ts'
import { addMadeUpBooks, OWNER } from '../../scripts/made-up-books.ts'
import { readWorkbook } from '../read-xlsx.ts'
import { expectGoodLayout, screenshot, signIn, startApp, type RunningApp } from './running-app.ts'

// Downloading the books from the built app.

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

async function downloadFrom(page: Page, button: string) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()])
  return { name: download.suggestedFilename(), book: readWorkbook(await readFile(await download.path())) }
}

test('the books of one currency are downloaded as a spreadsheet file', async ({ page }) => {
  // The way to it, first.
  await page.goto(app.origin)
  // The start page has to be there, or the next click could be lost while it arrives.
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible()
  const link = page.getByRole('link', { name: 'Import and export', exact: true })
  const more = page.getByRole('link', { name: 'More', exact: true })
  await expect(link.or(more).filter({ visible: true }).first()).toBeVisible()
  if (await more.isVisible()) await more.click()
  await link.filter({ visible: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Import and export' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Download CAD file' })).toBeVisible()
  await expectGoodLayout(page)
  await screenshot(page, 'import-export')

  const cad = await downloadFrom(page, 'Download CAD file')
  expect(cad.name).toBe(`ekakeibo-CAD-${today()}.xlsx`)
  expect(Object.keys(cad.book)).toEqual(['BudgetItemized', 'Itemization', 'Categories', 'Notes'])
  for (const rows of Object.values(cad.book)) expect(rows.length).toBeGreaterThan(1)

  await page.getByRole('group', { name: 'Currency' }).getByRole('button', { name: 'PHP' }).click()
  const php = await downloadFrom(page, 'Download PHP file')
  expect(php.name).toBe(`ekakeibo-PHP-${today()}.xlsx`)
  expect(php.book.Itemization!.length).toBeGreaterThan(1)
  expect(php.book.Itemization).not.toEqual(cad.book.Itemization)
  expect(problems).toEqual([])
})

test('all books are downloaded as one file, which these books, not being blank, refuse to import', async ({ page }) => {
  await page.goto(`${app.origin}/import-export`)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download everything' }).click(),
  ])
  expect(download.suggestedFilename()).toBe(`ekakeibo-books-${today()}.json`)
  await expect(page.getByRole('status')).toHaveText('Your books were downloaded as one file.')
  const text = await readFile(await download.path(), 'utf8')
  const file = JSON.parse(text) as { format: string; version: number; exportedBy: { email: string }; counts: Record<string, number> }
  expect(file).toMatchObject({ format: 'ekakeibo-books', version: 1, exportedBy: { email: OWNER } })
  expect(file.counts.accounts).toBeGreaterThan(0)
  expect(file.counts.transactions).toBeGreaterThan(0)

  // What it holds is shown, read by the server; nothing is offered to confirm.
  const input = page.getByLabel('File with all books')
  await input.setInputFiles({ name: 'books.json', mimeType: 'application/json', buffer: Buffer.from(text) })
  const found = page.getByRole('region', { name: 'What the file holds' })
  await expect(found.getByRole('list', { name: 'Counts' })).toContainText(`${file.counts.accounts} account`)
  await expect(found.getByRole('list', { name: 'People named' })).toContainText(OWNER)
  await expect(found.getByRole('alert')).toHaveText('These books are not empty. Import everything works only on a blank system.')
  await expect(found.getByRole('button', { name: 'Confirm' })).toHaveCount(0)
  await expectGoodLayout(page)
  await screenshot(page, 'import-export-refused')

  // A damaged file and one of another version: the plain words of the server.
  await input.setInputFiles({ name: 'damaged.json', mimeType: 'application/json', buffer: Buffer.from(text.slice(0, 300)) })
  await expect(page.getByRole('main').getByRole('alert')).toHaveText('This file cannot be read. It is damaged or not an eKakeibo books file.')
  await expect(found).toHaveCount(0)
  const other = JSON.stringify({ ...(JSON.parse(text) as object), version: 2 })
  await input.setInputFiles({ name: 'newer.json', mimeType: 'application/json', buffer: Buffer.from(other) })
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'This file is from a newer version of the app. Update the app, then import it again.',
  )
  // The browser itself reports the two refused requests.
  expect(problems.filter((problem) => !problem.includes('400'))).toEqual([])
})

test('says why when the file cannot be made, and saves nothing', async ({ page }) => {
  // The old address still leads here.
  await page.goto(`${app.origin}/export`)
  await expect(page).toHaveURL(/\/import-export$/)
  await page.route('**/api/export?*', (route) => route.fulfill({ status: 429, json: { error: 'too_many_requests' } }))
  let downloads = 0
  page.on('download', () => downloads++)
  const button = page.getByRole('button', { name: 'Download CAD file' })
  // It is the third part of the page: in view first, so that the click moves nothing.
  await button.scrollIntoViewIfNeeded()
  const before = await button.boundingBox()
  await button.click()
  await expect(page.getByRole('alert')).toHaveText('Too many requests. Wait a minute and try again.')
  // A pop-up over the page: the button stays where it was.
  expect(await button.boundingBox()).toEqual(before)

  // A page that is not from our server, as hotel Wi-Fi answers, is not saved as a spreadsheet.
  await page.route('**/api/export?*', (route) => route.fulfill({ contentType: 'text/html', body: '<p>Log in</p>' }))
  await page.getByRole('button', { name: 'Download CAD file' }).click()
  await expect(page.getByRole('alert')).toHaveText('That did not work. Check your connection and try again.')
  expect(downloads).toBe(0)
  // The browser itself reports the refused request.
  expect(problems.filter((problem) => !problem.includes('429'))).toEqual([])
})

test('an ended session leads to signing in again, and saves nothing', async ({ page }) => {
  await page.goto(`${app.origin}/import-export`)
  await expect(page.getByRole('button', { name: 'Download CAD file' })).toBeVisible()
  await page.context().clearCookies()
  await page.getByRole('button', { name: 'Download CAD file' }).click()
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()
})
