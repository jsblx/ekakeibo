import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { today } from '../../app/data/dates.ts'
import { addMadeUpBooks, MEMBER, OWNER } from '../../scripts/made-up-books.ts'
import { anotherPage, expectGoodLayout, openAccounts, screenshot, signIn, startApp, type RunningApp } from './running-app.ts'

// The owner's way from one system to another: all books out as one file here, and in again there.
// "There" is a second throwaway database with its own server: migrated, the two addresses allowed,
// nobody signed in yet and no books. The same flow with the sample books is in more-sample.spec.ts.

test.describe.configure({ mode: 'serial' })

let from: RunningApp
let to: RunningApp
/** The file as it was downloaded, for the second test. */
let text = ''

test.beforeAll(async () => {
  from = await startApp((owner) => addMadeUpBooks(owner, { today: today() }))
  to = await startApp()
})
test.afterAll(async () => {
  await from?.stop()
  await to?.stop()
})

async function openImportExport(page: Page) {
  const link = page.getByRole('link', { name: 'Import and export', exact: true })
  const more = page.getByRole('link', { name: 'More', exact: true })
  await expect(link.or(more).filter({ visible: true }).first()).toBeVisible()
  if (await more.isVisible()) await more.click()
  await link.filter({ visible: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Import and export' })).toBeVisible()
}

/** What Home says is in the accounts, in the currency it opens with. */
const homeFigure = (page: Page) => page.getByRole('main').locator('dl').first()

/** The accounts with their balances, as the list on Transactions offers them. */
async function accountChoices(page: Page) {
  await page.getByRole('link', { name: 'Transactions', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Transactions' })).toBeVisible()
  await page.getByRole('button', { name: 'Account: All accounts. Change' }).click()
  const choices = page.getByRole('dialog', { name: 'Which account?' }).getByRole('button')
  await expect(choices.first()).toHaveText('All accounts')
  // The balances come a moment after the names.
  await expect(choices.nth(1)).toHaveText(/\d\.\d\d$/)
  // The count of "Not in an account" is loaded on its own.
  await expect(choices.last()).toHaveText(/\d+ entr(y|ies)$/)
  const found = await choices.allTextContents()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  return found
}

/** The newest lines of all accounts together. */
async function newestRows(page: Page) {
  const table = page.getByRole('table', { name: 'Transactions' })
  await expect(table.locator('[data-index="1"]')).toBeVisible()
  return Promise.all([1, 2, 3].map((index) => table.locator(`[data-index="${index}"]`).innerText()))
}

test('all books go out of one system as a file and into a blank one, with the same accounts, balances and sharing', async ({
  page,
  browser,
}) => {
  const problems: string[] = []
  page.on('console', (message) => ['error', 'warning'].includes(message.type()) && problems.push(message.text()))
  page.on('pageerror', (error) => problems.push(error.message))

  // The system with books.
  await signIn(page, from.origin, OWNER)
  await expect(homeFigure(page)).toContainText(/\d\.\d\d/)
  const figure = await homeFigure(page).innerText()
  const accounts = await accountChoices(page)
  const rows = await newestRows(page)
  expect(accounts.length).toBeGreaterThan(3)

  await openImportExport(page)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download everything' }).click(),
  ])
  text = await readFile(await download.path(), 'utf8')
  const file = JSON.parse(text) as { counts: Record<string, number>; accounts: { name: string }[] }
  expect(file.counts.accounts).toBe(accounts.length - 2)
  expect(file.counts.transactions).toBeGreaterThan(0)
  await page.context().clearCookies()

  // The blank one: nothing on Home, and the file is taken.
  await signIn(page, to.origin, OWNER)
  await expect(page.getByText('No accounts yet.')).toBeVisible()
  await openImportExport(page)
  await page.getByLabel('File with all books').setInputFiles({ name: download.suggestedFilename(), mimeType: 'application/json', buffer: Buffer.from(text) })
  const found = page.getByRole('region', { name: 'What the file holds' })
  await expect(found.getByRole('list', { name: 'Counts' })).toContainText(`${file.counts.accounts} accounts`)
  await expect(found.getByRole('list', { name: 'Counts' })).toContainText(
    `${file.counts.transactions!.toLocaleString('en-CA')} transactions`,
  )
  const people = found.getByRole('list', { name: 'People named' }).getByRole('listitem')
  await expect(people.filter({ hasText: OWNER })).toContainText('becomes you')
  await expect(people.filter({ hasText: MEMBER })).toContainText('has not signed in here yet')
  await expect(found.getByRole('alert')).toHaveCount(0)
  await expectGoodLayout(page)
  await screenshot(page, 'round-trip-found')
  await found.getByRole('button', { name: 'Confirm' }).click()

  await expect(page.getByRole('status')).toHaveText('Everything was imported.')
  const after = page.getByRole('region', { name: 'After the import' })
  await expect(after.getByText('Imported. The books now hold what the file holds.')).toBeVisible()
  const lines = after.getByRole('row')
  await expect(lines.filter({ hasText: 'Matches' })).not.toHaveCount(0)
  await expect(lines.filter({ hasText: 'Differs' })).toHaveCount(0)
  for (const { name } of file.accounts) {
    await expect(lines.filter({ hasText: `Total of ${name}` })).toContainText('Matches')
  }
  await expectGoodLayout(page)
  await screenshot(page, 'round-trip-result')

  // The same books, without loading the app again.
  await page.getByRole('link', { name: 'Home', exact: true }).click()
  await expect(homeFigure(page)).toHaveText(figure, { useInnerText: true })
  expect(await accountChoices(page)).toEqual(accounts)
  expect(await newestRows(page)).toEqual(rows)

  // The second person signs in afterwards and finds what is shared with them.
  const other = await anotherPage(browser)
  await signIn(other, to.origin, MEMBER)
  await openAccounts(other)
  const shared = other.getByRole('region', { name: 'Accounts' })
  await expect(shared).toContainText('Pocket Wallet')
  await expect(shared).toContainText('Belongs to alex')
  await expect(shared).not.toContainText('Everyday Chequing')
  await other.context().close()
  expect(problems).toEqual([])
})

test('books that came from a file refuse a second one, in plain words', async ({ page }) => {
  await signIn(page, to.origin, OWNER)
  await openImportExport(page)
  await page.getByLabel('File with all books').setInputFiles({ name: 'books.json', mimeType: 'application/json', buffer: Buffer.from(text) })
  const found = page.getByRole('region', { name: 'What the file holds' })
  await expect(found.getByRole('alert')).toHaveText('These books are not empty. Import everything works only on a blank system.')
  await expect(found.getByRole('button', { name: 'Confirm' })).toHaveCount(0)
  // Also when the page is passed by.
  const answer = await page.request.post(`${to.origin}/api/whole-import`, {
    data: Buffer.from(text),
    headers: { 'Content-Type': 'application/json', Origin: to.origin },
  })
  expect(answer.status()).toBe(409)
  await page.goto(to.origin)
  await expect(homeFigure(page)).toContainText(/\d\.\d\d/)
})
