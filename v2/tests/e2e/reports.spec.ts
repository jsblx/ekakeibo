import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { today } from '../../app/data/dates.ts'
import { addMadeUpBooks, OWNER } from '../../scripts/made-up-books.ts'
import { expectGoodLayout, screenshot, signIn, startApp, type RunningApp } from './running-app.ts'

// The frame of the five reports, at the size of a phone and of a desktop, with amounts that are long.
// Needs PostgreSQL.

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
    await expect(small.locator('b')).toContainText(/CAD/)
    await expect(small.locator('b')).toContainText(words)
    await expectGoodLayout(page)
    await screenshot(page, `frame-${report}-scrolled`, { fullPage: false })
  })
}
