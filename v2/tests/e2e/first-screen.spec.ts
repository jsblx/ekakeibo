import { expect, test, type Page } from '@playwright/test'
import { addMadeUpBooks, OWNER } from '../../scripts/made-up-books.ts'
import { signIn, startApp, type RunningApp } from './running-app.ts'

// How many rows are on the first screen of a phone, against the goals of
// docs/design/mobile-redesign.html. The design measured without the notices of sample data and of a
// lost connection, so neither is there here. Headings and the line about transfers are not rows.
//
// Measured twice: with sample data, and in the signed-in app, which has more on the screen: buttons
// that add, favourites on top and the line about transfers. The second needs PostgreSQL.

test.use({ viewport: { width: 390, height: 844 } })
test.skip(({ isMobile }) => !isMobile, 'The goals are for a phone.')

// The data is made from today. On one fixed day, the count is the same on every run.
const TODAY = '2026-12-28'

/**
 * `ready` is what arrives after the first rows, or may, and takes room above them: counting before
 * it is there could find rows that it then pushes off the screen. `signedIn` is what only the
 * signed-in app adds.
 */
const PAGES = [
  {
    url: '/budgets',
    table: 'Budgets',
    goal: 6,
    ready: (page: Page) => page.getByRole('slider', { name: /^Spent against budget/ }),
    signedIn: (page: Page) => page.getByText('Favourites', { exact: true }),
  },
  {
    url: '/cash-flow',
    table: 'Cash flow',
    goal: 8,
    ready: (page: Page) => page.getByRole('group', { name: 'Graph' }),
    signedIn: (page: Page) => page.getByText('Favourites', { exact: true }),
  },
  {
    url: '/transactions',
    table: 'Transactions',
    goal: 6,
    ready: (page: Page) => page.getByText('Without transfers'),
    signedIn: (page: Page) => page.getByRole('link', { name: /transfers?$/ }),
  },
]

/** How many rows are whole on the screen, between its top and the bar at the bottom. */
async function rowsOnFirstScreen(page: Page, table: string) {
  const bar = (await page.getByRole('navigation').boundingBox())!.y
  // A row is what can be tapped: a line, or a category that opens. A heading has no button.
  return page
    .getByRole('table', { name: table })
    .locator('[data-index]:has(button[data-row-button], button[aria-expanded])')
    .evaluateAll(
      (rows, bottom) =>
        rows.filter((row) => {
          const box = row.getBoundingClientRect()
          return box.top >= 0 && box.bottom <= bottom
        }).length,
      bar,
    )
}

async function expectRows(page: Page, { url, table, goal }: (typeof PAGES)[number], name: string) {
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: test.info().outputPath(`${name}${url.replace('/', '-')}.png`) })
  await expect.poll(() => rowsOnFirstScreen(page, table)).toBeGreaterThanOrEqual(goal)
}

for (const one of PAGES) {
  test(`${one.table}: at least ${one.goal} rows on the first screen of a phone`, async ({ page }) => {
    await page.route('**/api/health', (route) => route.fulfill({ json: { server: 'ok', database: 'ok' } }))
    await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00`))

    await page.goto(one.url)
    await expect(page.getByRole('table', { name: one.table }).locator('[data-row-button]').first()).toBeVisible()
    await expect(one.ready(page)).toBeVisible()
    await page.getByText('Made-up sample data.').evaluate((notice) => notice.remove())

    await expectRows(page, one, 'first-screen')
  })
}

test.describe('in the signed-in app', () => {
  let app: RunningApp

  test.beforeAll(async () => {
    app = await startApp(async (owner) => {
      await addMadeUpBooks(owner, { today: TODAY })
      // Money moved between two accounts and not yet paired, so that the line about transfers is
      // there. It is long ago, so that it is not among the rows that are counted.
      await owner.query(
        `insert into ekakeibo.transactions (owner_id, account_id, date, description, amount)
         select owner_id, id, $1::date, 'Set aside',
           case name when 'Everyday Chequing' then -4321.09 else 4321.09 end
         from ekakeibo.accounts where name in ('Everyday Chequing', 'Rainy Day Savings')`,
        ['2026-10-01'],
      )
    })
  })
  test.afterAll(() => app?.stop())

  for (const one of PAGES) {
    test(`${one.table}: at least ${one.goal} rows on the first screen of the signed-in app`, async ({ page }) => {
      await page.clock.setFixedTime(new Date(`${TODAY}T12:00:00`))
      await signIn(page, app.origin, OWNER)

      await page.goto(`${app.origin}${one.url}`)
      await expect(page.getByRole('table', { name: one.table }).locator('[data-row-button]').first()).toBeVisible()
      await expect(one.ready(page)).toBeVisible()
      await expect(one.signedIn(page)).toBeVisible()

      await expectRows(page, one, 'signed-in-first-screen')
    })
  }
})
