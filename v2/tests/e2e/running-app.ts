import path from 'node:path'
import { serve } from '@hono/node-server'
import { expect, test, type Browser, type Locator, type Page } from '@playwright/test'
import type { AddressInfo } from 'node:net'
import type { Pool } from 'pg'
import { localSignIn } from '../../local/sign-in.ts'
import { allowLocalPeople, asServerRole, prepareDatabase } from '../../scripts/prepare-database.ts'
import { createApp } from '../../server/app.ts'
import { createDatabase, createPool } from '../../server/database.ts'
import { createThrowawayDatabase } from '../db/throwaway-database.ts'

// The built app, the server and a real database together. Needs PostgreSQL, like "pnpm test:db".

export interface RunningApp {
  origin: string
  stop: () => Promise<void>
}

/** `fill` gets a connection as the owner of the tables, before the server starts. */
export async function startApp(fill?: (owner: Pool) => Promise<unknown>): Promise<RunningApp> {
  const { pool: owner, url, drop } = await createThrowawayDatabase()
  await prepareDatabase(owner)
  await allowLocalPeople(owner)
  await fill?.(owner)
  const pool = createPool(asServerRole(url))
  const database = createDatabase(pool)
  const app = createApp({
    checkDatabase: database.check,
    database,
    signInMethods: [localSignIn()],
    clientDir: path.resolve(import.meta.dirname, '../../build/client'),
  })
  const { server, port } = await new Promise<{ server: ReturnType<typeof serve>; port: number }>((resolve) => {
    const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }, (info: AddressInfo) =>
      resolve({ server, port: info.port }),
    )
  })
  return {
    origin: `http://localhost:${port}`,
    stop: async () => {
      if ('closeAllConnections' in server) server.closeAllConnections()
      server.close()
      await pool.end()
      await drop()
    },
  }
}

export async function signIn(page: Page, origin: string, email: string) {
  await page.goto(`${origin}/`)
  await page.getByRole('link', { name: 'Sign in' }).click()
  await page.getByLabel('Email address').fill(email)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible()
}

/** A finger that stays on a row. */
export const hold = (row: Locator) => row.click({ delay: 600 })

/** What a row offers: a button in a table, and on a stacked row an entry in the menu that holding opens. */
export async function rowAction(page: Page, row: Locator, button: string | RegExp, entry: string) {
  if (!test.info().project.use.isMobile) return row.getByRole('button', { name: button }).click()
  await hold(row)
  await page.getByRole('dialog').getByRole('button', { name: entry, exact: true }).click()
}

/** The search field takes the place of the header once it is asked for. */
export async function searchField(page: Page, label: string) {
  const field = page.getByRole('searchbox', { name: label })
  const button = page.getByRole('button', { name: /^Search( and filter)?$/ })
  await expect(field.or(button)).toBeVisible()
  if (await button.isVisible()) await button.click()
  return field
}

/** A wide screen has the link at the top of every page, a phone has it behind "More". */
export async function openAccounts(page: Page) {
  if (test.info().project.use.isMobile) await page.getByRole('link', { name: 'More', exact: true }).click()
  await page.getByRole('link', { name: /Accounts and sharing/ }).filter({ visible: true }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Accounts and sharing' })).toBeVisible()
}

/** Another person on a device of the same kind. */
export async function anotherPage(browser: Browser) {
  const { viewport, userAgent, isMobile, hasTouch, deviceScaleFactor } = test.info().project.use
  return (await browser.newContext({ viewport, userAgent, isMobile, hasTouch, deviceScaleFactor })).newPage()
}

export async function screenshot(page: Page, name: string, { fullPage = true } = {}) {
  const info = test.info()
  const file = info.outputPath(`${info.project.name}-${name}.png`)
  await page.screenshot({ path: file, fullPage })
  await info.attach(`${info.project.name} ${name}`, { path: file, contentType: 'image/png' })
}

export async function expectGoodLayout(page: Page) {
  // A sheet that still slides in measures a hair under its height.
  await page.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)))
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  const small = await page
    .locator('main, dialog')
    .locator('button, a, select, input:not([type=checkbox]), label:has(input[type=checkbox])')
    // What is not shown on this screen, such as the month arrows on a phone, cannot be tapped.
    .filter({ visible: true })
    .evaluateAll((elements) =>
      elements
        .filter((element) => element.getBoundingClientRect().height < 44)
        .map((element) => element.outerHTML.slice(0, 120)),
    )
  expect(small).toEqual([])
}
