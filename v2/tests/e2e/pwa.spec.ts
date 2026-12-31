import { appendFile, cp, mkdtemp, rm } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { serve } from '@hono/node-server'
import { expect, test, type Page } from '@playwright/test'
import { createApp } from '../../server/app.ts'
import { expectPolicy, watchPolicy } from './policy.ts'

// Each test gets its own copy of the build and its own server, so it can publish a new version.
let clientDir: string
let origin: string
let server: ReturnType<typeof serve>
/** What the Content-Security-Policy refused, in the page or in the service worker. */
let refused: string[]

test.beforeEach(async ({ page }) => {
  refused = await watchPolicy(page)
  clientDir = await mkdtemp(path.join(tmpdir(), 'ekakeibo-pwa-'))
  await cp(path.resolve(import.meta.dirname, '../../build/client'), clientDir, { recursive: true })
  const app = createApp({ checkDatabase: () => Promise.resolve(), clientDir })
  origin = await new Promise((resolve) => {
    server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }, (info: AddressInfo) =>
      resolve(`http://127.0.0.1:${info.port}`),
    )
  })
})
test.afterEach(async ({ page }) => {
  // The header is there for the page and the worker, and installing, keeping and updating need no more.
  await expectPolicy(page, `${origin}/budgets`)
  await expectPolicy(page, `${origin}/sw.js`)
  expect(refused).toEqual([])
  server.close()
  await rm(clientDir, { recursive: true })
})

async function openControlled(page: Page) {
  await page.goto(`${origin}/budgets`)
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
}

test('can be installed', async ({ page, request }) => {
  await page.goto(`${origin}/budgets`)
  const href = await page.locator('link[rel=manifest]').getAttribute('href')
  const manifest = (await (await request.get(origin + href)).json()) as {
    display: string
    icons: { src: string; sizes: string; purpose?: string }[]
  }
  expect(manifest.display).toBe('standalone')
  expect(manifest.icons.map((icon) => icon.sizes)).toEqual(['192x192', '512x512', '512x512'])
  for (const icon of manifest.icons) {
    const size = await page.evaluate(async (src) => {
      const bitmap = await createImageBitmap(await (await fetch(src)).blob())
      return `${bitmap.width}x${bitmap.height}`
    }, icon.src)
    expect(size, icon.src).toBe(icon.sizes)
  }
})

test('opens offline, and no API answer is kept', async ({ page, context }) => {
  await openControlled(page)
  // A request made while the service worker is in charge, the one it could wrongly keep.
  expect(await page.evaluate(async () => (await fetch('/api/health')).status)).toBe(200)

  const kept = await page.evaluate(async () => {
    const urls: string[] = []
    for (const name of await caches.keys()) {
      for (const request of await (await caches.open(name)).keys()) urls.push(new URL(request.url).pathname)
    }
    return urls
  })
  expect(kept).toContain('/index.html')
  // The font too, so that the app looks the same without a connection.
  expect(
    kept
      .filter((url) => url.endsWith('.woff2'))
      // Without the hash that the build adds to a name.
      .map((url) => /archivo-(.+)-wdth-normal/.exec(url)?.[1])
      .sort(),
  ).toEqual(['extra', 'latin', 'latin-ext'])
  expect(kept.filter((url) => url.startsWith('/api'))).toEqual([])

  await context.setOffline(true)
  await page.goto(`${origin}/transactions`)
  await expect(page.getByRole('heading', { name: 'Transactions' })).toBeVisible()
  await expect(page.getByRole('status')).toContainText('offline')
  expect(await page.evaluate(() => fetch('/api/health').then(() => 'answered', () => 'failed'))).toBe('failed')
})

test('asks before it updates', async ({ page }) => {
  await openControlled(page)
  const prompt = page.getByRole('status').filter({ hasText: 'A new version is ready.' })
  await expect(prompt).toHaveCount(0)

  await appendFile(path.join(clientDir, 'sw.js'), '\n// a newer version\n')
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())!.update())
  await expect(prompt).toBeVisible()
  const isWaiting = () =>
    page.evaluate(async () => Boolean((await navigator.serviceWorker.getRegistration())!.waiting))
  expect(await isWaiting()).toBe(true)

  // "Later" keeps the old version; the next start asks again.
  await prompt.getByRole('button', { name: 'Later' }).click()
  await expect(prompt).toHaveCount(0)
  await page.reload()
  await expect(prompt).toBeVisible()

  const reloaded = page.waitForEvent('load')
  await prompt.getByRole('button', { name: 'Update' }).click()
  await reloaded
  await expect(page.getByRole('heading', { name: 'Budgets' })).toBeVisible()
  await expect.poll(isWaiting).toBe(false)
  await expect(prompt).toHaveCount(0)
})
