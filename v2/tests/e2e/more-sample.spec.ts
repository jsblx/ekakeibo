import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { expectGoodLayout, screenshot } from './running-app.ts'

/** Nothing failed to load, nothing failed to save, and the page is not the one for errors. */
async function expectNoError(page: Page) {
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0)
  await expect(page.getByText(/Something went wrong|Page not found|could not be loaded/)).toHaveCount(0)
}

test('on a phone, More and every page behind it open with sample data and without the server', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'The bar at the bottom is on a phone.')

  const asked: string[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/api/')) asked.push(request.url())
  })
  const main = page.getByRole('main')
  const heading = (name: string) => page.getByRole('heading', { level: 1, name })
  /** The page shows this, with no error, and the server was not asked. */
  const expectPage = async (title: string, content: string | RegExp) => {
    await expect(heading(title)).toBeVisible()
    await expect(main.getByText(content).first()).toBeVisible()
    await expectNoError(page)
    expect(asked).toEqual([])
  }
  /** Through the bar and the list of More, as on the phone. */
  const openFromMore = async (label: string) => {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'More' }).click()
    await expect(heading('More')).toBeVisible()
    await main.getByRole('link', { name: label, exact: true }).click()
  }

  await page.goto('/')
  await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'More' })).toBeVisible()

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'More' }).click()
  const you = page.getByRole('table', { name: 'You' })
  await expect(you).toContainText('Sample Person')
  await expect(you).toContainText('sample.person@example.com')
  await expectPage('More', '3 projects')

  await openFromMore('Reports')
  await expectPage('Reports', 'Kept each month')
  let shown = 'By month'
  for (const [report, content] of [
    ['Forecast', 'Against the year’s budget'],
    ['Year on year', 'Largest changes'],
    ['Cost ratios', 'Share of spending'],
    ['3-month trend', 'By item'],
    ['By month', 'Kept each month'],
  ] as const) {
    await main.getByRole('button', { name: shown }).first().click()
    await page.getByRole('navigation', { name: 'Reports' }).getByRole('link', { name: report, exact: true }).click()
    shown = report
    await expectPage('Reports', content)
    await expect(main).toContainText('C$')
  }

  await openFromMore('Projects')
  await expectPage('Projects', 'Family house upkeep')
  await main.getByRole('link', { name: 'Coast road trip' }).first().click()
  await expectPage('Coast road trip', 'Fuel stop')

  await openFromMore('Categories')
  await expectPage('Categories', 'Groceries')
  await main.getByRole('button', { name: 'Actions for Coffee' }).dispatchEvent('click')
  await page.getByRole('dialog').getByRole('button', { name: 'Edit category' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expectPage('Categories', 'Coffee')

  await openFromMore('Net worth')
  await expectPage('Net worth', 'Accounts with transactions are on')
  await expect(main.getByRole('region', { name: /^Net worth in / }).first()).toContainText('Owed')
  for (const group of ['Investments', 'Other assets', 'Loans', 'Other liabilities'])
    await expect(main.getByRole('heading', { level: 2, name: group, exact: true })).toBeVisible()
  await expect(main).toContainText('C$')
  // A holding is added: it stands in its group, and the sum of its currency grows by it.
  await main.getByRole('button', { name: 'Add holding' }).click()
  const holding = page.getByRole('dialog', { name: 'Add holding' })
  await holding.getByLabel('Kind').selectOption('asset')
  await holding.getByLabel('Name').fill('Sample canoe')
  await holding.getByLabel('Currency').selectOption('USD')
  await holding.getByLabel('Value').fill('7654321.09')
  await holding.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  const assets = main.getByRole('region', { name: 'Other assets' })
  await expect(assets.getByRole('button', { name: /Sample canoe/ })).toContainText('$7,654,321.09')
  await expect(main.getByRole('region', { name: 'Net worth in USD' })).toContainText('$7,654,321.09')
  await expectNoError(page)

  await openFromMore('Accounts and sharing')
  await expectPage('Accounts and sharing', 'Everyday Chequing')
  await expect(main).toContainText('Robin Sample')
  await main.getByRole('button', { name: 'Rename group Household' }).click()
  await page.getByRole('dialog').getByLabel('Name').fill('Home')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // Nothing lasting: the group is called as before.
  await expectPage('Accounts and sharing', 'Household')

  // The import of bank files is reached from the plus of Transactions, not from here.
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'More' }).click()
  await expect(heading('More')).toBeVisible()
  await expect(main.getByRole('link', { name: 'Import', exact: true })).toHaveCount(0)
  await expect(main.getByRole('link', { name: 'Export', exact: true })).toHaveCount(0)

  await openFromMore('Category rules')
  await expectPage('Category rules', 'pizza night')

  await openFromMore('Import and export')
  await expectPage('Import and export', /One spreadsheet with your CAD budgets/)
  const download = page.waitForEvent('download')
  await main.getByRole('button', { name: 'Download CAD file' }).click()
  expect((await download).suggestedFilename()).toMatch(/^ekakeibo-CAD-.*\.xlsx$/)
  await expectPage('Import and export', /One spreadsheet with your CAD budgets/)
})

test('Import and export: the sample books go out as one file, and importing it is a rehearsal', async ({ page }) => {
  await page.goto('/import-export')
  const main = page.getByRole('main')
  await expect(page.getByRole('heading', { level: 1, name: 'Import and export' })).toBeVisible()
  await expect(main.getByText('Sample books: this is a rehearsal, nothing is kept')).toBeVisible()
  await expect(main.getByText(/Importing bank files is now on Transactions/)).toBeVisible()
  await screenshot(page, 'import-export-sample')

  const [download] = await Promise.all([
    page.waitForEvent('download'),
    main.getByRole('button', { name: 'Download everything' }).click(),
  ])
  expect(download.suggestedFilename()).toMatch(/^ekakeibo-books-\d{4}-\d\d-\d\d\.json$/)
  await expect(page.getByRole('status')).toHaveText('Your books were downloaded as one file.')
  const text = await readFile(await download.path(), 'utf8')
  const file = JSON.parse(text) as { accounts: unknown[]; transactions: unknown[]; contains: string }
  expect(file.accounts).toHaveLength(5)
  expect(file.contains).toContain('Not inside')

  // A damaged file first: said plainly, with nothing to confirm.
  const input = main.getByLabel('File with all books')
  await input.setInputFiles({ name: 'damaged.json', mimeType: 'application/json', buffer: Buffer.from(text.slice(0, 500)) })
  await expect(main.getByRole('alert')).toHaveText('This file cannot be read. It is damaged or not an eKakeibo books file.')
  await expect(main.getByRole('button', { name: 'Confirm' })).toHaveCount(0)

  await input.setInputFiles({ name: 'sample-books.json', mimeType: 'application/json', buffer: Buffer.from(text) })
  const found = main.getByRole('region', { name: 'What the file holds' })
  await expect(found.getByText('5 accounts')).toBeVisible()
  await expect(found.getByText(`${file.transactions.length.toLocaleString('en-CA')} transactions`)).toBeVisible()
  await expect(found.getByText(/Robin Sample, robin\.sample@example\.com/)).toBeVisible()
  await expectGoodLayout(page)
  await screenshot(page, 'import-export-sample-found')
  await found.getByRole('button', { name: 'Confirm' }).click()

  const after = main.getByRole('region', { name: 'After the import' })
  await expect(after.getByText('Rehearsed. The file would load as below; nothing was kept.')).toBeVisible()
  await expect(after.getByRole('row', { name: /^Total of Everyday Chequing/ })).toContainText('Matches')
  await expect(after.getByRole('row').filter({ hasText: 'Differs' })).toHaveCount(0)
  await expectGoodLayout(page)
  await screenshot(page, 'import-export-sample-result')
  await expectNoError(page)
})

test('Accounts and sharing and Export look as in the proposal: the name is on More on a phone', async ({
  page,
  isMobile,
}) => {
  await page.goto('/sharing')
  const main = page.getByRole('main')
  await expect(page.getByRole('heading', { level: 1, name: 'Accounts and sharing' })).toBeVisible()
  // Who sees an account stands under its name, the balance with its symbol beside it.
  const accounts = main.getByRole('region', { name: 'Accounts' })
  await expect(accounts).toContainText('You and Robin Sample')
  await expect(accounts).toContainText('C$')
  await expect(accounts).not.toContainText('CAD')
  // Under "You" a phone has only the ways to sign out; a wide screen keeps the name and its Rename.
  const you = main.getByRole('region', { name: 'You' })
  await expect(you.getByRole('button', { name: 'Sign out', exact: true })).toBeVisible()
  await expect(you.getByRole('button', { name: 'Sign out on all devices' })).toBeVisible()
  if (isMobile) {
    await expect(you.getByText('sample.person@example.com')).toBeHidden()
    // Share, edit and delete are behind holding: no buttons beside the accounts.
    await expect(accounts.getByRole('button', { name: /^Share / })).toBeHidden()
  } else {
    await expect(you.getByText('sample.person@example.com')).toBeVisible()
    await expect(you.getByRole('button', { name: 'Rename yourself' })).toBeVisible()
  }

  // The old address of Export leads to the page about the whole app.
  await page.goto('/export')
  await expect(page).toHaveURL(/\/import-export$/)
  await expect(main.getByRole('group', { name: 'Currency' }).getByRole('button')).toHaveText(['CAD', 'PHP', 'USD'])
  await expect(main.getByText(/One spreadsheet with your CAD budgets/)).toBeVisible()
  await expect(main.getByRole('button', { name: 'Download CAD file' })).toBeVisible()
  await expect(main.getByRole('button', { name: 'About the file' })).toBeVisible()
})
