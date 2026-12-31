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
        // More than one face of it: the pages drawn ahead for the swipe bring further signs, such as ₱.
        return [...new Set([...document.fonts].filter((face) => face.status === 'loaded').map((face) => face.family))]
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

test('with sample data, Net worth is in the navigation and behind More', async ({ page, isMobile }) => {
  await page.goto('/more')
  await expect(page.getByRole('main').getByRole('link', { name: 'Net worth', exact: true })).toBeVisible()
  if (!isMobile)
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Net worth' })).toBeVisible()
  await page.goto('/net-worth')
  await expect(page.getByRole('heading', { level: 1, name: 'Net worth' })).toBeVisible()
})

test('Notes and Ledgers are gone from the navigation, and their addresses lead to Transactions', async ({ page }) => {
  // That of Notes leads to the note placeholders that are still open.
  for (const [address, to] of [
    ['/notes', '/transactions?notes=open'],
    ['/ledgers', '/transactions'],
  ] as const) {
    await page.goto(address)
    await expect(page).toHaveURL(to)
    await expect(page.getByRole('heading', { level: 1, name: 'Transactions' })).toBeVisible()
  }
  await expect(page.getByText(/^Showing: .*Open notes/)).toHaveCount(0)
  await page.goto('/notes')
  await expect(page.getByText(/^Showing: .*Open notes/)).toBeVisible()
  await expect(page.getByRole('link', { name: /^(Notes|Ledgers)$/ })).toHaveCount(0)
})

test('a swipe between the tabs never leaves the screen empty', async ({ page, isMobile }, testInfo) => {
  test.skip(!isMobile, 'Only on a phone, with a touch screen.')
  const { width, height } = page.viewportSize()!
  const y = Math.round(height * 0.7)
  /** Swipes, and says the least of the width that was covered in any frame, from the first move of the finger on. */
  const swipe = async (by: -1 | 1, shot?: string) => {
    const from = { x: width / 2, y }
    const touch = await page.context().newCDPSession(page)
    await page.evaluate(() => {
      const state = { least: Infinity, frames: 0, done: false, outline: false }
      Object.assign(window, { covered: state })
      const start = location.pathname
      const frame = () => {
        // The page, its copy that slides out, and what stands in for the page beside it.
        const parts = [...document.querySelectorAll<HTMLElement>('main, [data-skeleton], [data-preview]')].filter(
          (part) => getComputedStyle(part).visibility !== 'hidden',
        )
        const covered = parts.reduce((sum, part) => {
          const box = part.getBoundingClientRect()
          return sum + Math.max(0, Math.min(box.right, window.innerWidth) - Math.max(box.left, 0))
        }, 0)
        state.frames += 1
        state.least = Math.min(state.least, covered)
        state.outline ||= parts.some((part) => part.matches('[data-skeleton]'))
        // Over when the next page stands alone.
        if (location.pathname !== start && parts.length === 1 && parts[0]?.tagName === 'MAIN') {
          state.done = true
          return
        }
        requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
    })
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })
    for (const x of [20, 60, 100, 150]) {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + by * x, y }] })
      // A frame is painted with the finger here.
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(resolve)))
    }
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await touch.detach()
    // Nothing waits for the next page: what stands in for it moves on at once.
    const waited = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const over = [...document.querySelectorAll('[data-skeleton], [data-preview]')].find(
            (part) => getComputedStyle(part).visibility !== 'hidden',
          )!
          const at = () => over.getBoundingClientRect().left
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
    return page.evaluate(
      () => (window as unknown as { covered: { least: number; frames: number; outline: boolean } }).covered,
    )
  }

  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible()
    // Every page of the bar is drawn ahead, so it is the page itself that comes in, not an outline.
    await expect(page.locator('[data-preview][data-ready="true"]')).toHaveCount(5)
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
      const { least, frames, outline } = await swipe(by, `swipe-${colorScheme}${url.replace('/', '-')}`)
      await expect(page).toHaveURL(url)
      expect(frames, `no frame seen on the way to ${url}`).toBeGreaterThan(1)
      expect(least, `the screen was partly empty on the way to ${url}`).toBeGreaterThanOrEqual(width - 1)
      expect(outline, `an outline stood in for ${url}`).toBe(false)
    }
    await expect(page.locator('main')).toHaveCount(1)
  }
})

test('a swipe right after the app opens keeps what stands in for the next page', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Only on a phone, with a touch screen.')
  const { width, height } = page.viewportSize()!
  const y = Math.round(height * 0.7)
  const device = await page.context().newCDPSession(page)
  // As slow as a phone, so that drawing a page ahead takes more than a frame.
  await device.send('Emulation.setCPUThrottlingRate', { rate: 4 })
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Home' })).toBeVisible()
  // The pages are being drawn ahead now, one after the other.
  await page.waitForFunction(() => document.querySelectorAll('[data-preview]').length > 0)
  await device.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: width / 2, y }] })
  await device.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: width / 2 - 20, y }] })
  await page.evaluate(() => {
    const state = { over: new Set<string>(), drawn: new Set<number>(), stop: false }
    Object.assign(window, { seen: state })
    const frame = () => {
      for (const part of document.querySelectorAll<HTMLElement>('[data-skeleton], [data-preview]')) {
        if (getComputedStyle(part).visibility !== 'hidden') state.over.add(part.dataset.preview ?? 'outline')
      }
      state.drawn.add(document.querySelectorAll('[data-preview]').length)
      if (!state.stop) requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })
  // The finger stays down for a second: long enough for the pages after this one to be drawn, were they.
  for (let x = 22; x <= 140; x += 2) {
    await device.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: width / 2 - x, y }] })
    await page.waitForTimeout(16)
  }
  const seen = await page.evaluate(() => {
    const state = (window as unknown as { seen: { over: Set<string>; drawn: Set<number>; stop: boolean } }).seen
    state.stop = true
    return { over: [...state.over], drawn: [...state.drawn] }
  })
  await device.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  expect(seen.over, 'what stood in for the next page changed under the finger').toHaveLength(1)
  expect(seen.drawn, 'a page was drawn ahead while the finger was down').toHaveLength(1)
  expect(seen.drawn[0], 'every page was drawn ahead already, so this showed nothing').toBeLessThan(5)
  await expect(page).toHaveURL('/budgets')
  // With the finger gone, the rest are drawn.
  await expect(page.locator('[data-preview][data-ready="true"]')).toHaveCount(5)
})

test('the button to Ask is at the bottom right above the bar, only while a key is saved', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Placed for a phone.')
  await page.goto('/budgets')
  await expect(page.getByRole('heading', { level: 1, name: 'Budgets' })).toBeVisible()
  const button = page.getByRole('link', { name: 'Ask', exact: true })
  await expect(button).toHaveCount(0)

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'More' }).click()
  await page.getByRole('main').getByRole('link', { name: 'Ask', exact: true }).click()
  await page.getByLabel('Anthropic API key').fill('made-up-key')
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Budgets' }).click()
  await expect(button).toBeVisible()

  const box = (await button.boundingBox())!
  const bar = (await page.getByRole('navigation', { name: 'Main' }).boundingBox())!
  const { width } = page.viewportSize()!
  expect(box.height).toBeGreaterThanOrEqual(44)
  expect(width - (box.x + box.width)).toBe(16)
  expect(box.y + box.height).toBeLessThan(bar.y)
  // The end of the page scrolls clear of it.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
  const last = await page.getByRole('main').evaluate((main) => {
    const style = getComputedStyle(main)
    return main.getBoundingClientRect().bottom - parseFloat(style.paddingBottom)
  })
  expect(last).toBeLessThanOrEqual(box.y)

  await button.click()
  await expect(page.getByLabel('Question')).toBeVisible()
  await expect(button).toHaveCount(0)
  await page.getByRole('button', { name: 'Remove' }).click()
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Budgets' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Budgets' })).toBeVisible()
  await expect(button).toHaveCount(0)
})
