import path from 'node:path'
import { serve } from '@hono/node-server'
import { expect, test, type Browser, type Page } from '@playwright/test'
import type { AddressInfo } from 'node:net'
import { localSignIn } from '../../local/sign-in.ts'
import { allowLocalPeople, asServerRole, prepareDatabase } from '../../scripts/prepare-database.ts'
import { createApp } from '../../server/app.ts'
import { createDatabase, createPool } from '../../server/database.ts'
import { createThrowawayDatabase } from '../db/throwaway-database.ts'

// The built app, the server and a real database together. Needs PostgreSQL, like "pnpm test:db".

let origin: string
let stop: (() => Promise<void>) | undefined

test.beforeEach(async () => {
  const { pool: owner, url, drop } = await createThrowawayDatabase()
  await prepareDatabase(owner)
  await allowLocalPeople(owner)
  const pool = createPool(asServerRole(url))
  const database = createDatabase(pool)
  const app = createApp({
    checkDatabase: database.check,
    database,
    signInMethod: localSignIn(),
    clientDir: path.resolve(import.meta.dirname, '../../build/client'),
  })
  const server = await new Promise<ReturnType<typeof serve>>((resolve) => {
    const started = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }, (info: AddressInfo) => {
      origin = `http://localhost:${info.port}`
      resolve(started)
    })
  })
  stop = async () => {
    if ('closeAllConnections' in server) server.closeAllConnections()
    server.close()
    await pool.end()
    await drop()
  }
})
test.afterEach(async () => {
  await stop?.()
  stop = undefined
})

async function signIn(page: Page, email: string) {
  await page.goto(`${origin}/`)
  await page.getByRole('link', { name: 'Sign in' }).click()
  await page.getByLabel('Email address').fill(email)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Budgets' })).toBeVisible()
}

/** Another person on a device of the same kind. */
async function anotherPage(browser: Browser) {
  const { viewport, userAgent, isMobile, hasTouch, deviceScaleFactor } = test.info().project.use
  return (await browser.newContext({ viewport, userAgent, isMobile, hasTouch, deviceScaleFactor })).newPage()
}

async function screenshot(page: Page, name: string) {
  const info = test.info()
  const file = info.outputPath(`${info.project.name}-${name}.png`)
  await page.screenshot({ path: file, fullPage: true })
  await info.attach(`${info.project.name} ${name}`, { path: file, contentType: 'image/png' })
}

async function expectGoodLayout(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  const small = await page
    .locator('main, dialog')
    .locator('button, a, select, input:not([type=checkbox]), label:has(input[type=checkbox])')
    .evaluateAll((elements) =>
      elements
        .filter((element) => element.getBoundingClientRect().height < 44)
        .map((element) => element.outerHTML.slice(0, 120)),
    )
  expect(small).toEqual([])
}

test('a new person signs in to an empty app, and out again', async ({ page }) => {
  const problems: string[] = []
  page.on('console', (message) => ['error', 'warning'].includes(message.type()) && problems.push(message.text()))
  page.on('pageerror', (error) => problems.push(error.message))

  await page.goto(`${origin}/transactions`)
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await expectGoodLayout(page)
  await screenshot(page, 'sign-in')

  await signIn(page, 'alex@example.com')
  for (const [name, text] of [
    ['Budgets', 'No budgets yet.'],
    ['Cash Flow', 'Nothing this month.'],
    ['Transactions', 'No transactions yet.'],
    ['Notes', 'No notes yet.'],
  ] as const) {
    await page.getByRole('link', { name, exact: true }).click()
    await expect(page.getByText(text)).toBeVisible()
    await expectGoodLayout(page)
  }
  await expect(page.getByText('sample data')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Add note' })).toHaveCount(0)
  await screenshot(page, 'empty')

  // Neither the session nor anything else can be read by scripts or stays on the device.
  expect(
    await page.evaluate(async () => [document.cookie, localStorage.length, (await indexedDB.databases()).length]),
  ).toEqual(['', 0, 0])

  await page.getByRole('link', { name: /Accounts and sharing/ }).click()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()
  await page.reload()
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()
  expect(problems).toEqual([])
})

test('two people form a group and share one of two accounts', async ({ page, browser }) => {
  await signIn(page, 'alex@example.com')
  await page.getByRole('link', { name: /Accounts and sharing/ }).click()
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
  await page.getByRole('button', { name: 'Invite to Household' }).click()
  await page.getByRole('dialog').getByLabel('Email address').fill('sam@example.com')
  await page.getByRole('dialog').getByRole('button', { name: 'Invite' }).click()
  await expect(page.getByText('Invited, not accepted yet')).toBeVisible()

  const other = await anotherPage(browser)
  await signIn(other, 'sam@example.com')
  await other.getByRole('link', { name: /Accounts and sharing/ }).click()
  await other.getByRole('button', { name: 'Accept Household' }).click()
  await expect(other.getByRole('group', { name: 'Household' })).toContainText('alex@example.com')
  // In the group, but nothing is shared yet.
  await expect(other.getByText('No accounts yet.')).toBeVisible()

  await page.reload()
  await page.getByRole('button', { name: 'Share Everyday chequing' }).click()
  // Not check(): the box shows what the server has, so it changes a moment after the click.
  await page.getByRole('dialog').getByRole('checkbox', { name: /sam/ }).click()
  await expect(page.getByRole('dialog').getByRole('checkbox', { name: /sam/ })).toBeChecked()
  await expectGoodLayout(page)
  await screenshot(page, 'share')
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click()
  await expect(page.getByText('Shared with sam')).toBeVisible()
  await expectGoodLayout(page)
  await screenshot(page, 'sharing')

  await other.reload()
  const accounts = other.getByRole('region', { name: 'Accounts' })
  await expect(accounts).toContainText('Everyday chequing')
  await expect(accounts).toContainText('Belongs to alex')
  await expect(other.getByText('Private savings')).toHaveCount(0)
  await expect(accounts.getByRole('button', { name: /Delete|Rename|Share/ })).toHaveCount(0)
  await other.getByRole('link', { name: 'Transactions' }).click()
  await expect(other.getByLabel('Account').locator('option')).toHaveText(['All accounts', 'Everyday chequing (CAD)'])
  await other.context().close()
})

test('a session that ended elsewhere sends the person to sign in', async ({ page, browser }) => {
  await signIn(page, 'alex@example.com')
  await page.getByRole('link', { name: /Accounts and sharing/ }).click()
  await expect(page.getByText('No accounts yet.')).toBeVisible()

  const other = await anotherPage(browser)
  await signIn(other, 'alex@example.com')
  await other.getByRole('link', { name: /Accounts and sharing/ }).click()
  await other.getByRole('button', { name: 'Sign out on all devices' }).click()
  await expect(other.getByRole('link', { name: 'Sign in' })).toBeVisible()
  await other.context().close()

  await page.getByRole('button', { name: 'Add account' }).click()
  await page.getByRole('dialog').getByLabel('Name').fill('Too late')
  await page.getByRole('dialog').getByRole('button', { name: 'Add account' }).click()
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible()
})
