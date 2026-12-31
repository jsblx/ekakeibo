import { expect, test } from '@playwright/test'
import { expectPolicy, watchPolicy } from './policy.ts'

// SECURITY TEST. The build with sample data, which the configuration serves with the built server:
// every answer carries the Content-Security-Policy, and the app needs nothing that it refuses.

const PAGES = [
  ['/', 'Home'],
  ['/budgets', 'Budgets'],
  ['/cash-flow', 'Cash Flow'],
  ['/transactions', 'Transactions'],
  ['/reports', 'Reports'],
  ['/net-worth', 'Net worth'],
  ['/projects', 'Projects'],
  ['/import', 'Import'],
  ['/import-export', 'Import and export'],
  ['/ask', 'Ask'],
] as const

test('every kind of answer carries the policy', async ({ page }) => {
  const policy = await expectPolicy(page, '/')
  for (const url of ['/budgets', '/sw.js', '/manifest.webmanifest', '/api/health', '/api/unknown', '/assets/gone.js']) {
    expect(await expectPolicy(page, url), url).toBe(policy)
  }
  for (const part of ["object-src 'none'", "frame-ancestors 'none'", "base-uri 'self'", "form-action 'self'"]) {
    expect(policy).toContain(part)
  }
  // Only this origin: nothing of Google or Anthropic, and no address at all.
  expect(policy).not.toMatch(/https?:|\*/)
})

for (const [url, heading] of PAGES) {
  test(`${url} loads with nothing refused`, async ({ page }) => {
    const refused = await watchPolicy(page)
    await page.goto(url)
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible()
    // The font of the app, from its own file, and the service worker with what it keeps.
    await page.evaluate(() => document.fonts.ready)
    expect(await page.evaluate(() => [...document.fonts].some((font) => font.status === 'loaded'))).toBe(true)
    await page.evaluate(() => navigator.serviceWorker.ready)
    expect(refused).toEqual([])
  })
}

// The graphs of the full pages, and those of Transactions, are in graph-page.spec.ts, under the same watch.
test('the graphs are drawn under the policy', async ({ page }) => {
  const refused = await watchPolicy(page)
  for (const url of ['/', '/budgets', '/cash-flow']) {
    await page.goto(url)
    // Cash Flow opens with its figures; its button leads on to the graphs.
    if (url === '/cash-flow') await page.getByRole('button', { name: 'In and Out' }).click()
    // The largest drawing of the page: a graph, sized by styles that React sets, not an icon.
    const largest = () =>
      page.locator('svg, [role=img]').evaluateAll((drawings) =>
        Math.max(0, ...drawings.map((drawing) => drawing.getBoundingClientRect().width * drawing.getBoundingClientRect().height)),
      )
    await expect.poll(largest, url).toBeGreaterThan(10_000)
  }
  expect(refused).toEqual([])
})

test('a question on the Ask page goes to our own server and its answer is shown', async ({ page }) => {
  const refused = await watchPolicy(page)
  const asked: string[] = []
  page.on('request', (request) => asked.push(new URL(request.url()).origin))
  // The server would pass it on to Anthropic; the made-up key must not go there.
  await page.route('**/api/ask', (route) => route.fulfill({ json: { answer: 'Mostly rent: 1,500.00 CAD.' } }))
  await page.goto('/ask')
  await page.getByLabel('Anthropic API key').fill('made-up-key')
  await page.getByLabel('Question').fill('What did I spend most on last month?')
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(page.getByText('Mostly rent: 1,500.00 CAD.')).toBeVisible()
  expect([...new Set(asked)]).toEqual([new URL(page.url()).origin])
  expect(refused).toEqual([])
})

test('a download and a chosen file work under the policy', async ({ page }) => {
  const refused = await watchPolicy(page)
  await page.goto('/import-export')
  await expect(page.getByRole('heading', { level: 1, name: 'Import and export' })).toBeVisible()
  for (const [button, name] of [['Download everything', /\.json$/], [/^Download \w+ file$/, /\.xlsx$/]] as const) {
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()])
    expect(download.suggestedFilename()).toMatch(name)
    expect(await download.failure()).toBeNull()
  }

  await page.goto('/import')
  await page.locator('input[type=file]').first().setInputFiles({
    name: 'made-up.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Date,Description,Amount\n2026-01-05,Parking meter,-4.50\n'),
  })
  await expect(page.getByText(/made-up\.csv/).first()).toBeVisible()
  expect(refused).toEqual([])
})
