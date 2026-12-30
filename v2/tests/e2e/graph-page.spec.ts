import { expect, test, type Page } from '@playwright/test'

/** A finger that moves from one point to another, as a touch screen reports it. */
async function swipe(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  const touch = await page.context().newCDPSession(page)
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })
  await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [to] })
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await touch.detach()
}

test('a swipe down on the graph opens it over the whole page, and the handle or a swipe up closes it', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'Only on a phone, with a touch screen.')
  await page.goto('/cash-flow')
  const hero = page.locator('[data-hero]')
  const open = page.locator('[data-hero][data-expanded]')
  const hint = page.getByRole('button', { name: 'Show the graph on the full page' })
  await expect(hint).toBeVisible()
  const box = (await hero.boundingBox())!
  const from = { x: box.x + box.width / 2, y: box.y + 30 }

  await swipe(page, from, { x: from.x + 5, y: from.y + 200 })
  await expect(open).toBeVisible()
  // From the header to the tabs.
  const full = (await open.boundingBox())!
  const tabs = (await page.getByRole('navigation', { name: 'Main' }).boundingBox())!
  expect(Math.abs(full.y + full.height - tabs.y)).toBeLessThanOrEqual(1)
  expect(await page.evaluate(() => window.scrollY)).toBe(0)

  await page.getByRole('button', { name: 'Close' }).tap()
  await expect(open).toHaveCount(0)

  await hint.tap()
  await expect(open).toBeVisible()
  await swipe(page, { x: from.x, y: from.y + 200 }, { x: from.x + 5, y: from.y })
  await expect(open).toHaveCount(0)
})
