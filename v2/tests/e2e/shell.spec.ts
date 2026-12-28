import { expect, test } from '@playwright/test'

const PAGES = [
  ['Budgets', '/budgets'],
  ['Cash Flow', '/cash-flow'],
  ['Transactions', '/transactions'],
  ['Notes', '/notes'],
] as const

// The tests run with or without a database; here the shell itself is what counts.
test.beforeEach(({ page }) =>
  page.route('**/api/health', (route) => route.fulfill({ json: { server: 'ok', database: 'ok' } })),
)

test('every page opens from the navigation and fits the screen', async ({ page }, testInfo) => {
  const problems: string[] = []
  page.on('console', (message) => message.type() === 'error' && problems.push(message.text()))
  page.on('pageerror', (error) => problems.push(error.message))

  await page.goto('/')
  await expect(page).toHaveURL('/budgets')
  for (const [name, url] of PAGES) {
    await page.getByRole('link', { name, exact: true }).click()
    await expect(page).toHaveURL(url)
    await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible()
    await expect(page).toHaveTitle(`${name} · eKakeibo`)
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow, `${name} scrolls sideways`).toBeLessThanOrEqual(0)

    const file = testInfo.outputPath(`${testInfo.project.name}${url.replace('/', '-')}.png`)
    await page.screenshot({ path: file })
    await testInfo.attach(`${testInfo.project.name} ${name}`, { path: file, contentType: 'image/png' })
  }
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Notes' })).toBeVisible()
  expect(problems).toEqual([])
})

test('the navigation is at the bottom on a phone and at the side on a desktop', async ({ page, isMobile }) => {
  await page.goto('/budgets')
  // The first frame from index.html is replaced once the scripts run, so wait for the page.
  await expect(page.getByRole('heading', { name: 'Budgets' })).toBeVisible()
  const box = await page.getByRole('navigation', { name: 'Main' }).boundingBox()
  const { width, height } = page.viewportSize()!
  if (isMobile) {
    expect(box!.width).toBe(width)
    expect(box!.y + box!.height).toBe(height)
  } else {
    expect(box!.width).toBe(200)
    expect(box!.height).toBe(height)
  }
})

test('the font comes with the app, and the colours follow the setting of the device', async ({ page, baseURL }) => {
  const hosts = new Set<string>()
  page.on('request', (request) => hosts.add(new URL(request.url()).host))
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/budgets')
  await expect(page.getByRole('heading', { name: 'Budgets' })).toBeVisible()
  // Loaded faces only: a font that failed would leave the system font in its place without a word.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        await document.fonts.ready
        return [...document.fonts].filter((face) => face.status === 'loaded').map((face) => face.family)
      }),
    )
    .toEqual(['Archivo'])
  expect([...hosts]).toEqual([new URL(baseURL!).host])

  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  expect(await background()).toBe('rgb(249, 251, 245)')
  await page.emulateMedia({ colorScheme: 'dark' })
  expect(await background()).toBe('rgb(18, 23, 13)')
})

test('an unknown address says so', async ({ page }) => {
  await page.goto('/nowhere')
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
  await page.getByRole('link', { name: 'Notes' }).click()
  await expect(page.getByRole('heading', { name: 'Notes' })).toBeVisible()
})
