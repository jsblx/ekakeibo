import { expect, test } from '@playwright/test'
import {
  anotherPage,
  expectGoodLayout,
  openAccounts,
  rowAction,
  screenshot,
  signIn,
  startApp,
  type RunningApp,
} from './running-app.ts'

let app: RunningApp | undefined
let origin: string

test.beforeEach(async () => {
  app = await startApp()
  origin = app.origin
})
test.afterEach(async () => {
  await app?.stop()
  app = undefined
})

test('the signed-in app has no Net worth: not in the navigation, not under More, not at its address', async ({ page }) => {
  await signIn(page, origin, 'alex@example.com')
  await page.goto(`${origin}/more`)
  await expect(page.getByRole('main').getByRole('link', { name: 'Categories', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Net worth' })).toHaveCount(0)
  await page.goto(`${origin}/net-worth`)
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
})

test('a new person signs in to an empty app, and out again', async ({ page }) => {
  const problems: string[] = []
  page.on('console', (message) => ['error', 'warning'].includes(message.type()) && problems.push(message.text()))
  page.on('pageerror', (error) => problems.push(error.message))

  await page.goto(`${origin}/transactions`)
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await expectGoodLayout(page)
  await screenshot(page, 'sign-in')

  await signIn(page, origin, 'alex@example.com')
  for (const [name, text] of [
    ['Home', 'No accounts yet.'],
    ['Budgets', 'No budgets yet.'],
    ['Cash Flow', 'Nothing this month.'],
    ['Transactions', 'No transactions yet.'],
  ] as const) {
    await page.getByRole('link', { name, exact: true }).click()
    await expect(page.getByText(text)).toBeVisible()
    await expectGoodLayout(page)
  }
  await expect(page.getByText('sample data')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Add transaction' })).toBeVisible()
  await screenshot(page, 'empty')

  // Neither the session nor anything else can be read by scripts or stays on the device.
  expect(
    await page.evaluate(async () => [document.cookie, localStorage.length, (await indexedDB.databases()).length]),
  ).toEqual(['', 0, 0])

  await openAccounts(page)
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()
  expect(problems).toEqual([])
})

test('two people form a group and share one of two accounts', async ({ page, browser }) => {
  await signIn(page, origin, 'alex@example.com')
  await openAccounts(page)
  await expect(page.getByText('No accounts yet.')).toBeVisible()

  for (const [name, currency] of [
    ['Everyday chequing', 'CAD'],
    ['Private savings', 'PHP'],
  ] as const) {
    await page.getByRole('button', { name: 'Add account' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name').fill(name)
    await dialog.getByLabel(/Currency/).selectOption(currency)
    await dialog.getByRole('button', { name: 'Add account' }).click()
    await expect(dialog).toHaveCount(0)
  }

  await page.getByRole('button', { name: 'Add group' }).click()
  await page.getByRole('dialog').getByLabel('Name').fill('Household')
  await page.getByRole('dialog').getByRole('button', { name: 'Add group' }).click()
  await page.getByRole('button', { name: 'Invite somebody to Household' }).click()
  await page.getByRole('dialog').getByLabel('Email address').fill('sam@example.com')
  await page.getByRole('dialog').getByRole('button', { name: 'Invite' }).click()
  await expect(page.getByText('Invited, not accepted yet')).toBeVisible()

  const other = await anotherPage(browser)
  await signIn(other, origin, 'sam@example.com')
  await openAccounts(other)
  await other.getByRole('button', { name: 'Accept Household' }).click()
  await expect(other.getByRole('group', { name: 'Household' })).toContainText('alex@example.com')
  // In the group, but nothing is shared yet.
  await expect(other.getByText('No accounts yet.')).toBeVisible()

  await page.reload()
  const chequing = page.getByRole('row').filter({ hasText: 'Everyday chequing' })
  await rowAction(page, chequing, 'Share Everyday chequing', 'Share')
  // Not check(): the box shows what the server has, so it changes a moment after the click.
  await page.getByRole('dialog').getByRole('checkbox', { name: /sam/ }).click()
  await expect(page.getByRole('dialog').getByRole('checkbox', { name: /sam/ })).toBeChecked()
  await expectGoodLayout(page)
  await screenshot(page, 'share')
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click()
  await expect(page.getByText('You and sam')).toBeVisible()
  await expectGoodLayout(page)
  await screenshot(page, 'sharing')

  await other.reload()
  const accounts = other.getByRole('region', { name: 'Accounts' })
  await expect(accounts).toContainText('Everyday chequing')
  await expect(accounts).toContainText('Belongs to alex')
  await expect(other.getByText('Private savings')).toHaveCount(0)
  // No buttons in a table, and no menu for a screen reader or behind holding a stacked row.
  await expect(accounts.getByRole('button', { name: /Delete|Edit|Share|Actions/ })).toHaveCount(0)
  await other.getByRole('link', { name: 'Transactions' }).click()
  await other.getByRole('button', { name: 'Account: All accounts. Change' }).click()
  // All of them together, the one that is shared, and what is in none, of which others see nothing.
  const choices = other.getByRole('dialog', { name: 'Which account?' }).getByRole('button')
  await expect(choices).toHaveText([
    'All accounts',
    /^Everyday chequing -?C\$[\d,]+\.\d\d$/,
    /^Not in an account Lent, owed or paid ahead 0 entries$/,
  ])
  await other.context().close()
})

test('a session that ended elsewhere sends the person to sign in', async ({ page, browser }) => {
  await signIn(page, origin, 'alex@example.com')
  await openAccounts(page)
  await expect(page.getByText('No accounts yet.')).toBeVisible()

  const other = await anotherPage(browser)
  await signIn(other, origin, 'alex@example.com')
  await openAccounts(other)
  await other.getByRole('button', { name: 'Sign out on all devices' }).click()
  await expect(other.getByRole('link', { name: 'Sign in' })).toBeVisible()
  await other.context().close()

  await page.getByRole('button', { name: 'Add account' }).click()
  await page.getByRole('dialog').getByLabel('Name').fill('Too late')
  await page.getByRole('dialog').getByRole('button', { name: 'Add account' }).click()
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()
})
