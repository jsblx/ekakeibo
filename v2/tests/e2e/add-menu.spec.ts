import { expect, test, type Page } from '@playwright/test'
import { today } from '../../app/data/dates.ts'
import { hold, signIn, startApp, type RunningApp } from './running-app.ts'

// The plus on Transactions: a tap adds one, holding it offers the import. Built app, real database.

const PERSON = 'alex@example.com'
let app: RunningApp

test.beforeEach(async ({ page }) => {
  app = await startApp((owner) =>
    // Made-up books: one account with one payment.
    owner.query(
      `with me as (
         insert into ekakeibo.people (email, display_name) values ($1, 'alex') returning id
       ), account as (
         insert into ekakeibo.accounts (owner_id, name, currency, opening_balance)
         select me.id, 'Daily', 'CAD', 1000 from me returning id, owner_id
       )
       insert into ekakeibo.transactions (owner_id, account_id, date, description, amount)
       select account.owner_id, account.id, $2::date, 'Corner shop', -12.50 from account`,
      [PERSON, today()],
    ),
  )
  await signIn(page, app.origin, PERSON)
  await page.goto(`${app.origin}/transactions`)
  await expect(page.getByRole('row').filter({ hasText: 'Corner shop' })).toBeVisible()
})
test.afterEach(() => app?.stop())

const plus = (page: Page) => page.getByRole('button', { name: 'Add transaction', exact: true })
const menu = (page: Page) => page.getByRole('dialog', { name: 'More ways to add' })

test('on a phone, a tap on the plus adds one transaction and opens no menu', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'The phone layout.')
  await expect(page.getByText('Hold + to import a file')).toBeVisible()
  await expect(page.getByRole('button', { name: 'More ways to add' })).toHaveCount(0)
  await plus(page).tap()
  await expect(page.getByRole('dialog', { name: 'Add transaction' })).toBeVisible()
  await expect(menu(page)).toHaveCount(0)
})

test('on a phone, holding the plus offers the import, which leads back to Transactions', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'The phone layout.')
  await hold(plus(page))
  await expect(menu(page)).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Add transaction' })).toHaveCount(0)
  await menu(page).getByRole('button', { name: 'Import transactions' }).click()
  await expect(page).toHaveURL(/\/import$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Import' })).toBeVisible()
  await expect(page.getByLabel('CSV file from your bank')).toBeVisible()
  await page.getByRole('link', { name: 'Back to Transactions' }).click()
  await expect(page).toHaveURL(/\/transactions$/)
  // Opened once: the hint does not come again.
  await expect(page.getByRole('row').filter({ hasText: 'Corner shop' })).toBeVisible()
  await expect(page.getByText('Hold + to import a file')).toHaveCount(0)
})

test('on a phone, holding a row still opens its actions', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'The phone layout.')
  await hold(page.getByRole('row').filter({ hasText: 'Corner shop' }))
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Edit', exact: true })).toBeVisible()
  await expect(menu(page)).toHaveCount(0)
})

test('on a wide screen, the small button beside the plus opens the menu, and so does a right click', async ({ page, isMobile }) => {
  test.skip(Boolean(isMobile), 'The wide layout.')
  await expect(page.getByText('Hold + to import a file')).toHaveCount(0)
  await plus(page).click({ button: 'right' })
  await expect(menu(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu(page)).toHaveCount(0)
  await plus(page).click()
  await expect(page.getByRole('dialog', { name: 'Add transaction' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'More ways to add' }).click()
  await menu(page).getByRole('button', { name: 'Import transactions' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Import' })).toBeVisible()
})
