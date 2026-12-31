import { expect, test, type Page } from '@playwright/test'
import { today } from '../../app/data/dates.ts'
import { expectGoodLayout, rowAction, screenshot, searchField, signIn, startApp, type RunningApp } from './running-app.ts'
import { chooseCategory } from './choose-category.ts'

// The one drawer for a payment, from adding it to deleting it, on the built app with a real database.

const PERSON = 'alex@example.com'
const TRANSFER_ENDS = 'A transfer ends when you save. Both sides count as spending or income again.'
let app: RunningApp

// A server and books for each test: a phone keeps every page of the bar up with each change, and four
// tests in one minute from one address would pass the server's limit of requests.
test.beforeEach(async () => {
  app = await startApp((owner) =>
    // Made-up books: two accounts, two categories, and one payment into the jar.
    owner.query(
      `with me as (
         insert into ekakeibo.people (email, display_name) values ($1, 'alex') returning id
       ), account as (
         insert into ekakeibo.accounts (owner_id, name, currency, opening_balance)
         select me.id, n.name, 'CAD', 1000 from me, (values ('Daily'), ('Rainy day')) as n (name)
         returning id, owner_id, name
       ), category as (
         insert into ekakeibo.categories (owner_id, code, item, category, kind)
         select me.id, 'Outflow:' || n.item, n.item, 'Living', 'spending' from me, (values ('Food'), ('Gifts')) as n (item)
       )
       insert into ekakeibo.transactions (owner_id, account_id, date, description, amount)
       select account.owner_id, account.id, $2::date, t.description, t.amount
       from (values ('Daily', 'To the jar', -250.00), ('Rainy day', 'From daily', 250.00)) as t (name, description, amount)
       join account on account.name = t.name`,
      [PERSON, today()],
    ),
  )
})

const problems: string[] = []
test.beforeEach(async ({ page }) => {
  problems.length = 0
  page.on('console', (message) => ['error', 'warning'].includes(message.type()) && problems.push(message.text()))
  page.on('pageerror', (error) => problems.push(error.message))
  await signIn(page, app.origin, PERSON)
  await page.goto(`${app.origin}/transactions`)
  await expect(page.getByRole('row').filter({ hasText: 'From daily' })).toBeVisible()
})
test.afterEach(() => expect(problems).toEqual([]))
test.afterEach(() => app?.stop())

const row = (page: Page, text: string) => page.getByRole('row').filter({ hasText: text })
const open = (page: Page, name: string, entry = 'Edit') =>
  rowAction(page, row(page, name).first(), new RegExp(`^Edit ${name},`), entry)

test('a payment is added, edited, split with notes, joined and deleted in one drawer', async ({ page }) => {
  const dialog = page.getByRole('dialog')
  const part = (n: number) => dialog.getByRole('group', { name: `Part ${n}` })
  const status = dialog.getByRole('status')
  const save = async () => {
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toHaveCount(0)
  }

  await page.getByRole('button', { name: 'Add transaction' }).click()
  await expect(dialog.getByLabel('Amount in CAD')).toBeFocused()
  await dialog.getByLabel('Amount in CAD').fill('96.40')
  await dialog.getByLabel('What for').fill('Market hall')
  await chooseCategory(dialog.getByLabel('Category'), 'Food')
  await dialog.getByLabel('Account').selectOption({ label: 'Daily (CAD)' })
  await dialog.getByLabel('Note', { exact: true }).fill('Saturday')
  await expectGoodLayout(page)
  await screenshot(page, 'add', { fullPage: false })
  await save()
  await expect(row(page, 'Market hall')).toContainText(/C\$96\.40/)

  // Edited, and split in the same drawer.
  await open(page, 'Market hall')
  await expect(dialog.getByLabel('Note', { exact: true })).toHaveValue('Saturday')
  await dialog.getByLabel('What for').fill('Market hall and toys')
  await dialog.getByRole('button', { name: 'Split into parts' }).click()
  await expect(part(1).getByLabel(/^Amount of/)).toBeFocused()
  await part(1).getByLabel(/^Amount of/).fill('61.90')
  await part(1).getByLabel(/^Note for/).fill('Fruit and bread')
  await chooseCategory(part(2).getByLabel(/^Category of/), 'Gifts')
  await expect(status).toHaveText(/C\$34\.50 still unassigned/)
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled()
  await expectGoodLayout(page)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await screenshot(page, `unassigned-${colorScheme}`, { fullPage: false })
  }
  await dialog.getByRole('button', { name: 'Put it in part 2' }).click()
  await expect(status).toHaveText(/C\$96\.40 adds up/)
  await save()
  await expect(row(page, 'Market hall and toys').first()).toContainText('Split in 2: Food, Gifts')

  await open(page, 'Market hall and toys', 'Change the parts')
  await expect(part(1).getByLabel(/^Note for/)).toHaveValue('Fruit and bread')
  await part(2).getByLabel(/^Note for/).fill('Kite')
  await save()
  await open(page, 'Market hall and toys', 'Change the parts')
  await dialog.getByRole('button', { name: 'Join into one' }).click()
  await expect(dialog.getByLabel('Note', { exact: true })).toHaveValue('Saturday; Fruit and bread; Kite')
  await save()
  await expect(row(page, 'Market hall and toys')).toHaveCount(1)

  await open(page, 'Market hall and toys')
  await expect(dialog.getByLabel('Note', { exact: true })).toHaveValue('Saturday; Fruit and bread; Kite')
  await dialog.getByRole('button', { name: 'Delete…' }).click()
  await expect(dialog).toContainText(/Market hall and toys, .*-C\$96\.40\. This cannot be undone\./)
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(row(page, 'Market hall and toys')).toHaveCount(0)
})

test('a part that is a side of a transfer: its end, an error and what is unassigned all show above Save', async ({ page }) => {
  const dialog = page.getByRole('dialog')
  const saveButton = dialog.getByRole('button', { name: 'Save' })
  const ends = dialog.getByText(TRANSFER_ENDS)
  await open(page, 'To the jar')
  await dialog.getByLabel('Amount in CAD').fill('251')
  await dialog.getByRole('button', { name: 'Split into parts' }).click()
  await dialog.getByLabel('Amount of part 1 in CAD').fill('250')
  await dialog.getByRole('button', { name: 'Put it in part 2' }).click()
  await dialog.getByLabel('Note for part 2').fill('Fee')
  await saveButton.click()
  await expect(dialog).toHaveCount(0)
  // Only one side of 250.00 on each account now, so the pair is suggested.
  await page.getByRole('link', { name: '1 pair looks like a transfer' }).click()
  await rowAction(page, row(page, 'From daily'), /^Pair: /, 'Pair as transfer')
  await expect(page.getByText('Nothing to suggest.')).toBeVisible()
  await page.goto(`${app.origin}/transactions`)

  await open(page, 'To the jar', 'Change the parts')
  await expect(dialog.getByText('A side of a transfer.')).toBeVisible()
  await expect(ends).toHaveCount(0)
  await dialog.getByLabel('Account').selectOption({ label: 'Rainy day (CAD)' })
  await expect(ends).toBeVisible()
  await dialog.getByLabel('Account').selectOption({ label: 'Daily (CAD)' })
  await expect(ends).toHaveCount(0)
  await dialog.getByLabel('Amount of part 1 in CAD').fill('249')
  await dialog.getByLabel('Amount of part 2 in CAD').fill('2')
  await expect(ends).toBeVisible()

  // Without a connection.
  await page.route('**/api/transactions/*', (route) => route.abort())
  await saveButton.click()
  await expect(dialog.getByRole('alert')).toContainText('Check your connection')
  await expect(saveButton).toBeFocused()
  await expect(ends).toBeVisible()
  await expect(dialog.getByRole('status')).toHaveText(/C\$251\.00 adds up/)
  await expect(dialog.getByLabel('Amount of part 1 in CAD')).toHaveValue('249')
  await expectGoodLayout(page)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await screenshot(page, `three-lines-${colorScheme}`, { fullPage: false })
  }
  expect(problems.splice(0)).toEqual([expect.stringContaining('net::ERR_FAILED')])
  await page.unroute('**/api/transactions/*')

  await dialog.getByLabel('Amount of part 2 in CAD').fill('1')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await expect(dialog.getByRole('status')).toHaveText(/C\$1\.00 still unassigned/)
  await dialog.getByRole('button', { name: 'Put it in part 2' }).click()
  await saveButton.click()
  await expect(dialog).toHaveCount(0)
  // Both count again: as spending, and as income without a category.
  await expect(row(page, 'From daily')).toContainText('No category')
})

test('a payment that was saved in another window is not written over: the newest version is opened', async ({ page }) => {
  const dialog = page.getByRole('dialog')
  const note = dialog.getByLabel('Note', { exact: true })
  const saveButton = dialog.getByRole('button', { name: 'Save' })
  await page.getByRole('button', { name: 'Add transaction' }).click()
  await dialog.getByLabel('Amount in CAD').fill('12')
  await dialog.getByLabel('What for').fill('Kite shop')
  await chooseCategory(dialog.getByLabel('Category'), 'Food')
  await dialog.getByLabel('Account').selectOption({ label: 'Daily (CAD)' })
  await saveButton.click()
  await expect(dialog).toHaveCount(0)

  // Opened in this window, and meanwhile split and saved in another one.
  await open(page, 'Kite shop')
  await expect(note).toHaveValue('')
  const other = await page.context().newPage()
  await other.goto(`${app.origin}/transactions`)
  await open(other, 'Kite shop')
  const there = other.getByRole('dialog')
  await there.getByRole('button', { name: 'Split into parts' }).click()
  await there.getByLabel('Amount of part 1 in CAD').fill('10')
  await there.getByRole('button', { name: 'Put it in part 2' }).click()
  await there.getByLabel('Note for part 2').fill('String')
  // The same note as this window changes below: that cannot be combined.
  await there.getByLabel('Note', { exact: true }).fill('From the other window')
  await there.getByRole('button', { name: 'Save' }).click()
  await expect(there).toHaveCount(0)
  await other.close()

  await note.fill('From the first window')
  await saveButton.click()
  const refusal = dialog.getByRole('alert')
  await expect(refusal).toHaveText('This payment was changed elsewhere. Open the newest version and make your change again.')
  await note.fill('From the first window, still')
  await expect(refusal).toBeVisible()
  await expect(saveButton).toBeDisabled()
  await expectGoodLayout(page)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await screenshot(page, `refused-${colorScheme}`, { fullPage: false })
  }
  // The browser names the refused request.
  expect(problems.splice(0)).toEqual([expect.stringContaining('409')])

  await dialog.getByRole('button', { name: 'Open newest version' }).click()
  await expect(dialog.getByLabel('Note for part 2')).toHaveValue('String')
  await expect(note).toHaveValue('From the other window')
  await note.fill('Seen both')
  await saveButton.click()
  await expect(dialog).toHaveCount(0)
  await open(page, 'Kite shop', 'Change the parts')
  await expect(note).toHaveValue('Seen both')
  await expect(dialog.getByLabel('Note for part 2')).toHaveValue('String')
  await dialog.getByRole('button', { name: 'Delete…' }).click()
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(dialog).toHaveCount(0)
})

test('a payment opens without a connection, and is saved once there is one again', async ({ page }) => {
  const dialog = page.getByRole('dialog')
  const note = dialog.getByLabel('Note', { exact: true })
  const saveButton = dialog.getByRole('button', { name: 'Save' })
  await page.getByRole('button', { name: 'Add transaction' }).click()
  await dialog.getByLabel('Amount in CAD').fill('7')
  await dialog.getByLabel('What for').fill('Train stop')
  await chooseCategory(dialog.getByLabel('Category'), 'Food')
  await dialog.getByLabel('Account').selectOption({ label: 'Daily (CAD)' })
  await saveButton.click()
  await expect(dialog).toHaveCount(0)
  await expect(row(page, 'Train stop')).toBeVisible()

  await page.context().setOffline(true)
  await open(page, 'Train stop')
  await expect(dialog).toContainText('No connection. This is the payment as this device last showed it.')
  await expect(dialog.getByRole('button', { name: 'Delete…' })).toHaveCount(0)
  await note.fill('Written on the train')
  await saveButton.click()
  await expect(dialog.getByRole('alert')).toContainText('Check your connection')
  await expectGoodLayout(page)
  await screenshot(page, 'offline', { fullPage: false })

  await page.context().setOffline(false)
  await saveButton.click()
  await expect(dialog).toHaveCount(0)
  await open(page, 'Train stop')
  await expect(note).toHaveValue('Written on the train')
  await dialog.getByRole('button', { name: 'Split into parts' }).click()
  await dialog.getByLabel('Amount of part 1 in CAD').fill('5')
  await dialog.getByRole('button', { name: 'Put it in part 2' }).click()
  await dialog.getByLabel('Note for part 1').fill('Ticket')
  await dialog.getByLabel('Note for part 2').fill('Snack')
  await saveButton.click()
  await expect(dialog).toHaveCount(0)

  // The search shows one of the two parts, and that opens with both.
  await (await searchField(page, 'Search descriptions')).fill('Snack')
  await expect(page.getByText('Ticket')).toHaveCount(0)
  await expect(row(page, 'Snack').first()).toBeVisible()
  await page.context().setOffline(true)
  await open(page, 'Train stop', 'Change the parts')
  await expect(dialog).toContainText('No connection. This is the payment as this device last showed it.')
  await expect(dialog.getByLabel('Note for part 1')).toHaveValue('Ticket')
  await expect(dialog.getByLabel('Amount of part 2 in CAD')).toHaveValue('2.00')
  await dialog.getByLabel('Note for part 1').fill('Return ticket')
  await expectGoodLayout(page)
  await screenshot(page, 'offline-split', { fullPage: false })
  await page.context().setOffline(false)
  await saveButton.click()
  await expect(dialog).toHaveCount(0)
  await open(page, 'Train stop', 'Change the parts')
  await expect(dialog.getByLabel('Note for part 1')).toHaveValue('Return ticket')
  await expect(dialog.getByLabel('Note for part 2')).toHaveValue('Snack')
  await dialog.getByRole('button', { name: 'Delete…' }).click()
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  // The browser names what could not be sent.
  problems.splice(0, problems.length, ...problems.filter((text) => !text.includes('ERR_INTERNET_DISCONNECTED')))
})

test('a category that is chosen for a payment can become a category rule at once', async ({ page }) => {
  const dialog = page.getByRole('dialog')
  await open(page, 'To the jar')
  await expect(dialog.getByLabel(/^Also make a rule/)).toHaveCount(0)
  await chooseCategory(dialog.getByLabel('Category'), 'Food')
  await dialog.getByLabel(/^Also make a rule: later imports like this become Food/).check()
  await expect(dialog.getByLabel('Rule words')).toHaveValue('to the jar')
  await dialog.getByLabel('Rule words').fill('the jar')
  await expectGoodLayout(page)
  await screenshot(page, 'rule-from-category', { fullPage: false })
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(row(page, 'To the jar')).toContainText('Food')

  await page.goto(`${app.origin}/category-rules`)
  const rule = page.getByRole('table', { name: 'Category rules' }).getByRole('row').filter({ hasText: 'the jar' })
  await expect(rule).toContainText('Food')
})
