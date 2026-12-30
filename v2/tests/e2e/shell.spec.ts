import { expect, test } from '@playwright/test'

const PAGES = [
  ['Home', '/'],
  ['Budgets', '/budgets'],
  ['Cash Flow', '/cash-flow'],
  ['Transactions', '/transactions'],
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
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible()
  await expect(page).toHaveURL('/')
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
  await expect(page.getByRole('heading', { level: 1, name: 'Transactions' })).toBeVisible()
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

test('the names in the bar of a narrow phone stay apart', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'The bar at the bottom is only on a phone.')
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Main' }).locator('[aria-current="page"]')).toHaveText('Home')
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 700 })
    // With the figure and the rows of Home on the screen.
    await expect(page.locator('[data-hero]')).toBeVisible()
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    expect(overflow, `Home scrolls sideways at ${width}px`).toBeLessThanOrEqual(0)
    const edges = await page
      .getByRole('navigation', { name: 'Main' })
      .locator('a')
      .filter({ visible: true })
      .evaluateAll((links) =>
        links.map((link) => {
          const range = document.createRange()
          range.selectNodeContents(link.lastChild!)
          const { left, right } = range.getBoundingClientRect()
          return { left, right }
        }),
      )
    for (let i = 1; i < edges.length; i++) expect(edges[i]!.left, `at ${width}px`).toBeGreaterThan(edges[i - 1]!.right)
    expect(edges.at(-1)!.right).toBeLessThanOrEqual(width)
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
  await page.getByRole('link', { name: 'Transactions' }).click()
  await expect(page.getByRole('heading', { name: 'Transactions' })).toBeVisible()
})

test('Notes and Ledgers are gone from the navigation, and their addresses lead to Transactions', async ({ page }) => {
  for (const address of ['/notes', '/ledgers']) {
    await page.goto(address)
    await expect(page).toHaveURL('/transactions')
    await expect(page.getByRole('heading', { level: 1, name: 'Transactions' })).toBeVisible()
  }
  await expect(page.getByRole('link', { name: /^(Notes|Ledgers)$/ })).toHaveCount(0)
})

test('a swipe between the tabs never leaves the screen empty', async ({ page, isMobile }, testInfo) => {
  test.skip(!isMobile, 'Only on a phone, with a touch screen.')
  const { width, height } = page.viewportSize()!
  const y = Math.round(height * 0.7)
  /** Swipes, and says the least of the width that the pages covered in any frame after the finger left. */
  const swipe = async (by: -1 | 1, shot?: string) => {
    const from = { x: width / 2, y }
    const touch = await page.context().newCDPSession(page)
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + by * 60, y }] })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + by * 150, y }] })
    await page.evaluate(() => {
      const state = { least: Infinity, frames: 0, done: false }
      Object.assign(window, { covered: state })
      const frame = () => {
        const covered = [...document.querySelectorAll('main')].reduce((sum, main) => {
          const box = main.getBoundingClientRect()
          return sum + Math.max(0, Math.min(box.right, window.innerWidth) - Math.max(box.left, 0))
        }, 0)
        // The finger is still down in the first frames: from its release on the screen must be full.
        if (state.frames > 0 || document.querySelectorAll('main').length > 1) {
          state.frames += 1
          state.least = Math.min(state.least, covered)
        }
        if (state.frames > 0 && covered >= window.innerWidth && document.querySelectorAll('main').length === 1) {
          state.done = true
          return
        }
        requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await touch.detach()
    // The next page was drawn while the finger was down, so the pages move on at once.
    const waited = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const at = () => document.querySelector('main')!.getBoundingClientRect().left
          const from = at()
          let frames = 0
          const frame = () => {
            frames += 1
            if (at() !== from || frames > 30) resolve(frames)
            else requestAnimationFrame(frame)
          }
          requestAnimationFrame(frame)
        }),
    )
    expect(waited, 'the pages stood still after the finger left').toBeLessThanOrEqual(3)
    if (shot) {
      await page.waitForTimeout(60)
      const file = testInfo.outputPath(`${shot}.png`)
      await page.screenshot({ path: file })
      await testInfo.attach(shot, { path: file, contentType: 'image/png' })
    }
    await page.waitForFunction(() => (window as unknown as { covered: { done: boolean } }).covered.done)
    return page.evaluate(() => (window as unknown as { covered: { least: number; frames: number } }).covered)
  }

  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible()
    // To the left through every tab and round to the first, then back round to the last.
    const way = [
      [-1, '/budgets'],
      [-1, '/cash-flow'],
      [-1, '/transactions'],
      [-1, '/more'],
      [-1, '/'],
      [1, '/more'],
      [1, '/transactions'],
    ] as const
    for (const [by, url] of way) {
      const { least, frames } = await swipe(by, `swipe-${colorScheme}${url.replace('/', '-')}`)
      await expect(page).toHaveURL(url)
      expect(frames, `no frame seen on the way to ${url}`).toBeGreaterThan(1)
      expect(least, `the screen was partly empty on the way to ${url}`).toBeGreaterThanOrEqual(width - 1)
    }
    await expect(page.locator('main')).toHaveCount(1)
  }
})
