import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { today } from '../../app/data/dates.ts'
import {
  expectGoodLayout,
  rowAction,
  screenshot,
  signIn,
  startApp,
  type RunningApp,
} from './running-app.ts'

// Transfers, splits and suggested rules on the built app. The tests of a project share one database
// and build on each other.

const PERSON = 'alex@example.com'
let app: RunningApp
let session: Awaited<ReturnType<BrowserContext['cookies']>> = []
const problems: string[] = []

test.describe.configure({ mode: 'serial' })

test.beforeAll(async () => {
  session = []
  app = await startApp(async (owner) => {
    // Made-up books of one person: three accounts in two currencies and a few transactions of today.
    await owner.query(
      `with me as (
         insert into ekakeibo.people (email, display_name) values ($1, 'alex') returning id
       ), account as (
         insert into ekakeibo.accounts (owner_id, name, currency, opening_balance)
         select me.id, n.name, n.currency, 1000 from me,
           (values ('Daily', 'CAD'), ('Rainy day', 'CAD'), ('Island', 'PHP')) as n (name, currency)
         returning id, owner_id, name
       ), category as (
         insert into ekakeibo.categories (owner_id, code, item, category, kind)
         select me.id, 'Outflow:' || n.item, n.item, 'Living', 'spending' from me, (values ('Food'), ('Home')) as n (item)
       )
       insert into ekakeibo.transactions (owner_id, account_id, date, description, amount)
       select account.owner_id, account.id, $2::date, t.description, t.amount
       from (values
         ('Daily', 'To the jar', -250.00), ('Rainy day', 'From daily', 250.00),
         ('Daily', 'Money sent abroad', -100.00), ('Island', 'Money received', 4100.00),
         ('Daily', 'Big market run', -90.00),
         ('Daily', 'Harbour Books 11', -12.00), ('Daily', 'Harbour Books 12', -8.00)
       ) as t (name, description, amount)
       join account on account.name = t.name`,
      [PERSON, today()],
    )
  })
})
test.afterAll(() => app?.stop())

test.beforeEach(async ({ page }) => {
  problems.length = 0
  page.on('console', (message) => ['error', 'warning'].includes(message.type()) && problems.push(message.text()))
  page.on('pageerror', (error) => problems.push(error.message))
  if (session.length === 0) {
    await signIn(page, app.origin, PERSON)
    session = await page.context().cookies()
  } else await page.context().addCookies(session)
  await page.goto(`${app.origin}/transactions`)
  await expect(page.getByRole('heading', { level: 1, name: 'Transactions' })).toBeVisible()
})
test.afterEach(() => expect(problems).toEqual([]))

const row = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text })
const edit = (page: Page, description: string) =>
  rowAction(page, row(page, description).first(), new RegExp(`^Edit ${description},`), 'Edit')

test('a suggested pair is confirmed, and then is no spending', async ({ page }) => {
  await expectGoodLayout(page)
  await page.getByRole('link', { name: '1 pair looks like a transfer' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Transfers' })).toBeVisible()
  await expect(row(page, 'From daily')).toContainText(/CAD\s250\.00/)
  // On a phone the pair is open, with what both payments say.
  if (test.info().project.use.isMobile) await expect(page.getByText('“From daily”')).toBeVisible()
  await expectGoodLayout(page)
  await screenshot(page, 'transfers')
  await rowAction(page, row(page, 'From daily'), /^Pair: /, 'Pair as transfer')
  await expect(page.getByText('Nothing to suggest.')).toBeVisible()

  await page.getByRole('link', { name: 'Transactions', exact: true }).filter({ visible: true }).first().click()
  await expect(row(page, 'To the jar')).toContainText('Transfer to Rainy day')
  await expect(row(page, 'From daily')).toContainText('Transfer from Daily')
})

test('a transfer between two currencies is paired by hand, and can be ended', async ({ page }) => {
  await edit(page, 'Money sent abroad')
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Pair as transfer…' }).click()
  await dialog.getByLabel('Other account').selectOption({ label: 'Island (PHP)' })
  const other = dialog.getByLabel('Other side')
  await other.selectOption(await other.locator('option', { hasText: 'Money received' }).getAttribute('value'))
  await expectGoodLayout(page)
  await screenshot(page, 'pair', { fullPage: false })
  await dialog.getByRole('button', { name: 'Pair', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(row(page, 'Money sent abroad')).toContainText('Transfer to Island')
  await expect(row(page, 'Money received')).toContainText('Transfer from Daily')
  // In all accounts, what only moved between them is in neither in nor out, in both currencies.
  const header = page.getByRole('table').filter({ hasText: 'Without transfers' })
  // Out of Daily: the market run and the two books. In the jar and on the island nothing that counts.
  await expect(header.getByRole('row', { name: /^CAD/ })).toContainText(/CAD\s0\.00.*CAD\s110\.00/)
  await expect(header.getByRole('row', { name: /^PHP/ })).toContainText(/PHP\s0\.00.*PHP\s0\.00/)

  await edit(page, 'Money received')
  await expect(dialog.getByLabel('Category')).toHaveCount(0)
  await expect(dialog).toContainText('A transfer with Daily')
  await expectGoodLayout(page)
  await screenshot(page, 'transfer-side', { fullPage: false })
  await dialog.getByRole('button', { name: 'End transfer' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(row(page, 'Money received')).toContainText('No category')
})

test('a transaction is split into parts, changed and joined again', async ({ page }) => {
  await edit(page, 'Big market run')
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('button', { name: 'Split into parts…' }).click()
  const part = (n: number) => dialog.getByRole('group', { name: `Part ${n}` })
  await part(1).getByLabel('Amount in CAD').fill('60')
  await part(1).getByLabel('Category').selectOption('Food')
  await part(2).getByLabel('Amount in CAD').fill('20')
  await part(2).getByLabel('Category').selectOption('Home')
  await expect(dialog.getByText(/Left to give out: CAD\s10\.00/)).toBeVisible()
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByRole('alert')).toContainText('must add up to')
  await dialog.getByRole('button', { name: 'Add part' }).click()
  await part(3).getByLabel('Amount in CAD').fill('10')
  await expectGoodLayout(page)
  await screenshot(page, 'split', { fullPage: false })
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toHaveCount(0)
  // One line of the bank statement, and its three parts under it.
  await expect(row(page, 'Big market run')).toHaveCount(4)
  await expect(row(page, 'Big market run').first()).toContainText('Split in 3: Food, Home, No category')
  await expect(row(page, 'Big market run').first()).toContainText(/-CAD\s90\.00/)
  await expectGoodLayout(page)
  await screenshot(page, 'split-in-list')

  // Opening any part shows all of them.
  await rowAction(page, row(page, 'Big market run').first(), /^Edit Big market run,/, 'Change the parts')
  await expect(dialog.getByRole('group')).toHaveCount(3)
  await dialog.getByRole('button', { name: 'Join into one…' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Join', exact: true }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(row(page, 'Big market run')).toHaveCount(1)
  await expect(row(page, 'Big market run')).toContainText(/CAD\s90\.00/)
})

test('two corrections of a merchant suggest a rule, which is added', async ({ page }) => {
  for (const description of ['Harbour Books 11', 'Harbour Books 12']) {
    await edit(page, description)
    await page.getByRole('dialog').getByLabel('Category').selectOption('Home')
    await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
  }
  await expect(page.getByText('1 category rule is suggested from your corrections.')).toBeVisible()
  await page.getByRole('link', { name: 'See the rule' }).click()
  await expect(page.getByRole('table', { name: 'Suggested rules' })).toContainText('2 corrections')
  await expectGoodLayout(page)
  await screenshot(page, 'suggested-rule')
  await rowAction(page, row(page, 'harbour books'), 'Add the suggested rule: harbour books', 'Add rule')
  await expect(page.getByRole('table', { name: 'Suggested rules' })).toHaveCount(0)
  await expect(page.getByRole('table', { name: 'Category rules' })).toContainText('harbour books')
})
