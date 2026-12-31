import { expect, test, type Page } from '@playwright/test'
import { today } from '../../app/data/dates.ts'
import { addMadeUpBooks, OWNER } from '../../scripts/made-up-books.ts'
import { expectGoodLayout, hold, screenshot, searchField, signIn, startApp, type RunningApp } from './running-app.ts'
import { chooseCategory } from './choose-category.ts'

// A note placeholder from the payment drawer to the import that replaces it: entered with an amount and
// two parts, matched by a row of the bank, and merged or, if the person says so, left beside a new
// transaction. Once in the built app with a real database, once in the build with sample data.

const PLACEHOLDER = "Placeholder until the bank's record arrives"
const ACCOUNT = 'Everyday Chequing'

/** What the person remembers, and what the bank then calls it. No word and no amount is in the made-up books. */
const MERGED = { words: 'Pottery class and presents', amount: '487.31', first: '300.00', bank: 'KILN STUDIO 204' }
const SEPARATE = { words: 'Toy fair and seedlings', amount: '391.07', first: '250.00', bank: 'FAIRGROUND HALL 77' }
type Case = typeof MERGED

const row = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text })
const flagged = (page: Page) => page.getByRole('table', { name: 'Flagged rows' })
const decision = (page: Page, description: string) =>
  flagged(page).getByRole('radiogroup', { name: new RegExp(`^Decision for ${description},`) })
const summary = (page: Page, name: string) =>
  page.getByRole('term').filter({ hasText: name }).locator('xpath=following-sibling::dd')

/**
 * By the links of the app and never by its address: the sample data is held in the page and is as it
 * was after a reload.
 */
async function go(page: Page, name: 'Transactions' | 'Import') {
  if (name === 'Import') {
    // From the plus of Transactions: its small button on a wide screen, holding it on a phone.
    await go(page, 'Transactions')
    // While something is searched for, the header has only the search field.
    const search = page.getByRole('searchbox', { name: 'Search descriptions' })
    if (await search.isVisible()) {
      await search.fill('')
      await search.press('Escape')
    }
    const plus = page.getByRole('button', { name: 'Add transaction', exact: true })
    await expect(plus).toBeVisible()
    const menu = page.getByRole('button', { name: 'More ways to add' })
    if (await menu.isVisible()) await menu.click()
    else await hold(plus)
    await page.getByRole('dialog', { name: 'More ways to add' }).getByRole('button', { name: 'Import transactions' }).click()
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
    return
  }
  const link = page.getByRole('link', { name, exact: true }).filter({ visible: true }).first()
  const more = page.getByRole('link', { name: 'More', exact: true })
  await expect(link.or(more).first()).toBeVisible()
  if (!(await link.isVisible())) await more.click()
  await link.click()
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
}

/** The rows of Transactions that have these words. */
async function find(page: Page, words: string) {
  await go(page, 'Transactions')
  await (await searchField(page, 'Search descriptions')).fill(words)
}

/** In the payment drawer, like any payment: an amount, two parts with their categories, and the tick. */
async function enterNote(page: Page, { words, amount, first }: Case) {
  const dialog = page.getByRole('dialog')
  const part = (n: number) => dialog.getByRole('group', { name: `Part ${n}` })
  await go(page, 'Transactions')
  await page.getByRole('button', { name: 'Add transaction' }).click()
  await dialog.getByLabel('Account').selectOption({ label: `${ACCOUNT} (CAD)` })
  await dialog.getByLabel('Amount in CAD').fill(amount)
  await dialog.getByLabel('What for').fill(words)
  await dialog.getByRole('button', { name: 'Split into parts' }).click()
  await part(1).getByLabel(/^Amount of/).fill(first)
  await chooseCategory(part(1).getByLabel(/^Category of/), 'Hobbies')
  await chooseCategory(part(2).getByLabel(/^Category of/), 'Gifts')
  await dialog.getByRole('button', { name: 'Put it in part 2' }).click()
  await expect(dialog.getByRole('status')).toHaveText(/adds up/)
  await dialog.getByLabel(PLACEHOLDER).check()
  await expectGoodLayout(page)
  await screenshot(page, 'note-entered', { fullPage: false })
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toHaveCount(0)

  await find(page, words)
  await expect(page.getByText('1 transaction', { exact: true })).toBeVisible()
  await expect(row(page, words).first()).toContainText('Split in 2: Hobbies, Gifts, note')
  await expect(row(page, words).first()).toContainText(`-C$${amount}`)
}

/** The bank's row for it, up to step 2 of the import, where it is flagged with the merge recommended. */
async function stageBankRow(page: Page, { words, amount, bank }: Case) {
  await go(page, 'Import')
  await page.getByLabel('Into account').selectOption({ label: `${ACCOUNT} (CAD)` })
  await page.getByLabel('CSV file from your bank').setInputFiles({
    name: 'card.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`Date,Description,Amount\n${today()},${bank},-${amount}\n`),
  })
  await page.getByRole('button', { name: 'Detect duplicates' }).click()
  await expect(page.getByText(/^1 of 1 staged row is flagged/)).toBeVisible()
  const flag = flagged(page).getByRole('row').filter({ hasText: bank })
  await expect(flag).toContainText('Matches your note')
  await expect(flag).toContainText(`“${words}”`)
  await expect(flag).toContainText('Recommended: merge into the note')
  await expect(decision(page, bank).getByRole('radio', { name: 'Merge' })).toBeChecked()
}

/** The recommendation is left as it is: one transaction, the bank's, with the parts of the note. */
async function mergeIt(page: Page) {
  const { words, amount, first, bank } = MERGED
  await enterNote(page, MERGED)
  await stageBankRow(page, MERGED)
  await expectGoodLayout(page)
  await screenshot(page, 'note-match')
  await page.getByRole('button', { name: 'Go on to confirm' }).click()
  await expect(summary(page, 'To add')).toHaveText('0')
  await expect(summary(page, 'Merged into your notes')).toHaveText('1')
  await page.getByRole('button', { name: /^Save .+ and merge 1$/ }).click()
  await expect(page.getByText(/saved to Everyday Chequing\. 1 merged into your note\./)).toBeVisible()

  // The note's own words are gone with the note.
  await find(page, words)
  await expect(page.getByText('No transactions match.')).toBeVisible()
  await find(page, bank)
  await expect(page.getByText('1 transaction', { exact: true })).toBeVisible()
  const merged = row(page, bank).first()
  await expect(merged).toContainText('Split in 2: Hobbies, Gifts')
  await expect(merged).toContainText(`-C$${amount}`)
  await expect(page.getByRole('table')).toContainText(`-C$${first}`)
  await expect(page.getByRole('table')).not.toContainText(/, note|adjust split/)
  await expectGoodLayout(page)
  await screenshot(page, 'note-merged')
}

/** The person knows better: the row becomes a transaction of its own, and the note stays open. */
async function importSeparately(page: Page) {
  const { words, amount, bank } = SEPARATE
  await enterNote(page, SEPARATE)
  await stageBankRow(page, SEPARATE)
  await decision(page, bank).getByRole('radio', { name: 'Import' }).check()
  await expect(flagged(page).getByRole('row').filter({ hasText: bank })).toContainText('Overridden')
  await page.getByRole('button', { name: 'Go on to confirm' }).click()
  await expect(summary(page, 'To add')).toHaveText('1')
  await expect(summary(page, 'Recommendations overridden')).toHaveText('1')
  await expect(summary(page, 'Merged into your notes')).toHaveCount(0)
  await page.getByRole('button', { name: 'Save 1 transaction', exact: true }).click()
  await expect(page.getByText(/^1 transaction saved to Everyday Chequing\.$/)).toBeVisible()

  await find(page, bank)
  await expect(page.getByText('1 transaction', { exact: true })).toBeVisible()
  await expect(row(page, bank)).toHaveCount(1)
  await expect(row(page, bank)).toContainText(`-C$${amount}`)
  await expect(row(page, bank)).not.toContainText(/Split in|, note/)
  await find(page, words)
  await expect(page.getByText('1 transaction', { exact: true })).toBeVisible()
  await expect(row(page, words).first()).toContainText('Split in 2: Hobbies, Gifts, note')
}

test.describe('in the app with a database', () => {
  let app: RunningApp
  const problems: string[] = []

  test.beforeAll(async () => {
    app = await startApp((owner) => addMadeUpBooks(owner, { today: today() }))
  })
  test.afterAll(() => app?.stop())
  test.beforeEach(async ({ page }) => {
    problems.length = 0
    page.on('console', (message) => ['error', 'warning'].includes(message.type()) && problems.push(message.text()))
    page.on('pageerror', (error) => problems.push(error.message))
    await signIn(page, app.origin, OWNER)
  })
  test.afterEach(() => expect(problems).toEqual([]))

  test('the made-up books have open note placeholders with their parts', async ({ page }) => {
    // The old address of Notes.
    await page.goto(`${app.origin}/notes`)
    await expect(page.getByRole('heading', { level: 1, name: 'Transactions' })).toBeVisible()
    await expect(page.getByText(/^Showing: .*Open notes/)).toBeVisible()
    await expect(page.getByText('3 transactions', { exact: true })).toBeVisible()
    await expect(row(page, 'Hardware and garden haul').first()).toContainText('Split in 2: Hobbies, Gifts, note')
    await expect(row(page, 'Warehouse club trip').first()).toContainText(/Split in 3: .+, note/)
    await expect(row(page, 'Warehouse club trip').first()).toContainText('-C$143.27')
    await expect(row(page, 'Fiesta supplies')).toContainText('Groceries, note')
  })

  test('a note with two parts takes the row of the bank and keeps its parts', async ({ page }) => {
    await mergeIt(page)
  })

  test('the merge is overridden, and the row of the bank is a transaction beside the note', async ({ page }) => {
    await importSeparately(page)
  })
})

// The build with sample data, which the configuration serves: nothing here asks the server.
test.describe('with the sample data', () => {
  const asked: string[] = []

  test.beforeEach(async ({ page, baseURL }) => {
    asked.length = 0
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/api/')) asked.push(request.url())
    })
    await page.goto(`${baseURL}/transactions`)
    await expect(page.getByRole('heading', { level: 1, name: 'Transactions' })).toBeVisible()
  })
  test.afterEach(() => expect(asked).toEqual([]))

  test('a note with two parts takes the row of the bank and keeps its parts', async ({ page }) => {
    await mergeIt(page)
  })

  test('the merge is overridden, and the row of the bank is a transaction beside the note', async ({ page }) => {
    await importSeparately(page)
  })
})
