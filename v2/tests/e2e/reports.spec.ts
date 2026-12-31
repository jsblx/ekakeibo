import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { addMonths, today } from '../../app/data/dates.ts'
import { addMadeUpBooks, OWNER } from '../../scripts/made-up-books.ts'
import { expectGoodLayout, screenshot, signIn, startApp, type RunningApp } from './running-app.ts'

// The frame of the five reports, at the size of a phone and of a desktop, with amounts that are long.
// Needs PostgreSQL.

const LONG_CATEGORY = 'Household and everything that belongs around the house'
const LONG_ITEMS = [
  'Everything for the long list of things in the house and the garden shed',
  'Supercalifragilisticexpialidocioushouseholdsupplies',
]

let app: RunningApp
let session: Awaited<ReturnType<BrowserContext['cookies']>> = []

test.beforeAll(async () => {
  session = []
  const year = Number(today().slice(0, 4))
  app = await startApp(async (owner) => {
    await addMadeUpBooks(owner, { today: today() })
    // Money in and out in this year and the one before, far more of it than anything else.
    await owner.query(
      `insert into ekakeibo.transactions (owner_id, account_id, category_id, date, description, amount)
       select a.owner_id, a.id, c.id, d.date, 'Long amount', d.sign * d.amount
       from ekakeibo.accounts a
       cross join (values
         ('Salary', $1::date, 1, 87654321.09), ('Rent', $1::date, -1, 98765432.10),
         ('Salary', $2::date, 1, 76543210.98), ('Rent', $2::date, -1, 12345678.90)
       ) as d (item, date, sign, amount)
       join ekakeibo.categories c on c.owner_id = a.owner_id and c.item = d.item
       where a.name = 'Everyday Chequing'`,
      [`${year}-01-01`, `${year - 1}-01-01`],
    )
    // Names that are long, one of them without a place to break, with large amounts in every report.
    await owner.query(
      `with account as (select id, owner_id from ekakeibo.accounts where name = 'Everyday Chequing'),
       added as (
         insert into ekakeibo.categories (owner_id, code, item, category, kind)
         select owner_id, 'Outflow:' || item, item, $1, 'spending'
         from account, unnest($2::text[]) as item
         returning id, owner_id
       ),
       budgeted as (
         insert into ekakeibo.budgets (owner_id, category_id, currency, amount, period)
         select owner_id, id, 'CAD', 1234.56, 'yearly' from added
       )
       insert into ekakeibo.transactions (owner_id, account_id, category_id, date, description, amount)
       select account.owner_id, account.id, added.id, day::date, 'Long name', -7654321.09
       from account, added, unnest($3::date[]) as day`,
      [
        LONG_CATEGORY,
        LONG_ITEMS,
        [`${year}-01-01`, `${year - 1}-01-01`, `${addMonths(today().slice(0, 7), -1)}-01`],
      ],
    )
  })
})
test.afterAll(() => app?.stop())

test.beforeEach(async ({ page }) => {
  if (session.length === 0) {
    await signIn(page, app.origin, OWNER)
    session = await page.context().cookies()
  } else {
    await page.context().addCookies(session)
  }
})

/** Amounts that do not fit on one line, and cells that hold more than they show. */
const cutOrWrapped = (page: Page) =>
  page.locator('main').evaluate((main) => {
    const problems = [...main.querySelectorAll('[role=cell], dd')]
      .filter((cell) => cell.clientWidth > 0 && cell.scrollWidth > cell.clientWidth + 1)
      .map((cell) => `cut: ${cell.textContent}`)
    const texts = document.createTreeWalker(main, NodeFilter.SHOW_TEXT)
    for (let node = texts.nextNode(); node; node = texts.nextNode()) {
      if (!/\d\.\d\d/.test(node.textContent!)) continue
      const range = document.createRange()
      range.selectNodeContents(node)
      if (new Set([...range.getClientRects()].map((box) => Math.round(box.top))).size > 1) {
        problems.push(`wrapped: ${node.textContent}`)
      }
      // The sign stands on the line of its number.
      const sign = node.parentElement!.firstChild!
      if (sign !== node && /^[+-]$/.test(sign.textContent!)) {
        const before = document.createRange()
        before.selectNodeContents(sign)
        const [a, b] = [before.getBoundingClientRect(), range.getBoundingClientRect()]
        if (Math.abs(a.top - b.top) > 2) problems.push(`sign on another line: ${node.textContent}`)
      }
    }
    return problems
  })

for (const [report, table, words] of [
  ['monthly', 'Actual by month', /(kept|more out than in) this year/],
  ['forecast', 'Forecast', /at the end of \d{4}/],
  ['years', 'Year on year', /(more|less) spent than in \d{4}/],
  ['ratios', 'Cost ratios', /of income spent/],
  ['trend', 'Three-month trend', /spent a month/],
] as const) {
  test(`${report}: opens with its answer, and nothing is cut or wrapped`, async ({ page, isMobile }) => {
    // On a phone, the report by month lists its months instead of the table.
    const name = report === 'monthly' && isMobile ? 'Kept each month' : table
    await page.goto(`${app.origin}/reports/${report}`)
    await expect(page.getByRole('table', { name }).getByRole('cell').first()).toBeVisible()
    const figure = page.locator('[data-hero]')
    await expect(figure).toContainText(words)
    // The currency is named at the figure.
    await expect(figure.getByRole('button', { name: 'Currency: CAD. Change' })).toBeVisible()

    const totals = page.getByLabel('Totals')
    if (isMobile) {
      await expect(figure.locator('dl > div')).toHaveCount(1)
      await expect(totals.locator('dt').first()).toBeVisible()
      expect((await totals.boundingBox())!.y).toBeGreaterThan((await page.getByRole('table', { name }).boundingBox())!.y)
    } else {
      await expect(totals).toHaveCount(0)
      expect(await figure.locator('dl > div').count()).toBeGreaterThan(1)
    }
    await page.evaluate(() => document.fonts.ready)
    await expectGoodLayout(page)
    expect(await cutOrWrapped(page)).toEqual([])
    await screenshot(page, `frame-${report}`)

    // Low enough for the figure to scroll away also where the page is short.
    await page.setViewportSize({ width: page.viewportSize()!.width, height: 420 })
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    const small = page.getByRole('button', { name: /^Reports, / })
    // A share of income is not an amount, and has no currency.
    if (report !== 'ratios') await expect(small.locator('b')).toContainText(/C\$/)
    await expect(small.locator('b')).toContainText(words)
    await expectGoodLayout(page)
    await screenshot(page, `frame-${report}-scrolled`, { fullPage: false })
  })
}

/** What a phone lists in each report, the row that is opened in it, and what that shows. */
const LISTS = [
  {
    report: 'forecast',
    table: 'Forecast',
    row: LONG_ITEMS[0]!,
    terms: ['So far', 'Still expected', 'Budget', 'Category'],
    columns: ['Item', 'So far', 'Still expected', 'Whole year', 'Against the budget'],
  },
  {
    report: 'years',
    table: 'Year on year',
    row: LONG_ITEMS[1]!,
    terms: [/^\d{4} to the same day$/, /^All of \d{4}$/, 'Category'],
    columns: ['Item', /^All of \d{4}$/, /to the same day$/, /^\d{4}$/, 'Change'],
  },
  {
    report: 'ratios',
    table: 'Cost ratios',
    row: LONG_CATEGORY,
    // The cost, and then each item of the category.
    terms: [/^Cost this year$/, /./, /./],
    columns: ['Item', 'Of spending', 'Of income', 'Cost'],
  },
  {
    report: 'trend',
    table: 'Three-month trend',
    row: LONG_ITEMS[0]!,
    terms: [/ \d{4}$/, / \d{4}$/, / \d{4}$/, 'Category'],
    columns: ['Item', / \d{4}$/, / \d{4}$/, / \d{4}$/, 'Average and trend'],
  },
] as const

for (const { report, table, row, terms, columns } of LISTS) {
  test(`${report}: a list with details on a phone, the table on a wide screen`, async ({ page, isMobile }) => {
    await page.goto(`${app.origin}/reports/${report}`)
    const list = page.getByRole('table', { name: table })
    await expect(list.getByRole('cell').first()).toBeVisible()

    if (!isMobile) {
      const shown = list.getByRole('columnheader').filter({ visible: true })
      await expect(shown).toHaveText([...columns])
      await expect(list.getByRole('button')).toHaveCount(0)
      return
    }
    const button = list.getByRole('button', { name: row, exact: true })
    await button.click()
    await expect(button).toHaveAttribute('aria-expanded', 'true')
    const opened = list.getByRole('row').filter({ has: page.getByRole('button', { name: row, exact: true }) })
    await expect(opened.locator('dt')).toHaveText([...terms])
    // The answer stands on the right of the name.
    const [name, answer] = await Promise.all([
      opened.getByRole('cell').nth(0).boundingBox(),
      opened.getByRole('cell').nth(2).boundingBox(),
    ])
    expect(answer!.x).toBeGreaterThanOrEqual(name!.x + name!.width)
    await page.evaluate(() => document.fonts.ready)
    await expectGoodLayout(page)
    expect(await cutOrWrapped(page)).toEqual([])
    await screenshot(page, `list-${report}`)
    // At its top: the opened figures lie over the rest of the row.
    await button.click({ position: { x: 20, y: 10 } })
    await expect(opened.locator('dt')).toHaveCount(0)
  })
}
