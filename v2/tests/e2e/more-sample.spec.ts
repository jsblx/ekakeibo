import { expect, test, type Page } from '@playwright/test'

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

  await openFromMore('Accounts and sharing')
  await expectPage('Accounts and sharing', 'Everyday Chequing')
  await expect(main).toContainText('Robin Sample')
  await main.getByRole('button', { name: 'Rename group Household' }).click()
  await page.getByRole('dialog').getByLabel('Name').fill('Home')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  // Nothing lasting: the group is called as before.
  await expectPage('Accounts and sharing', 'Household')

  await openFromMore('Import')
  await expectPage('Import', 'chequing-2026-11.csv')

  await openFromMore('Category rules')
  await expectPage('Category rules', 'pizza night')

  await openFromMore('Export')
  await expectPage('Export', /One spreadsheet with your CAD budgets/)
  const download = page.waitForEvent('download')
  await main.getByRole('button', { name: 'Download CAD file' }).click()
  expect((await download).suggestedFilename()).toMatch(/^ekakeibo-CAD-.*\.xlsx$/)
  await expectPage('Export', /One spreadsheet with your CAD budgets/)
})
