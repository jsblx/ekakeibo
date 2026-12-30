import { expect, test } from '@playwright/test'

// The Projects page and one project's page on a phone, as in the design proposal, with sample data.

test('on a phone, Projects shows what is left of each project and leads to its page', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'The stacked rows are those of a phone.')
  await page.goto('/projects')
  const rows = page.getByRole('table', { name: 'Projects' }).getByRole('row')
  const trip = rows.filter({ hasText: 'Coast road trip' })
  // Left of the budget with its word, and the budget with its symbol under the name.
  await expect(trip).toContainText(/of C\$2,500\.00/)
  await expect(trip).toContainText(/C\$[\d,]+\.\d\d (left|over)/)
  // Without a budget, what was spent, with its minus.
  await expect(rows.filter({ hasText: 'no budget' })).toContainText(/-C\$[\d,]+\.\d\d spent/)

  // The amounts end at one place, near the arrow: they are aligned on the decimal point.
  const ends = await rows.evaluateAll((all) =>
    all
      .map((row) => [...row.querySelectorAll('small')].find((word) => /left|over|spent/.test(word.textContent ?? '')))
      .filter((word) => word !== undefined)
      .map((word) => Math.round(word.getBoundingClientRect().left)),
  )
  expect(ends.length).toBeGreaterThan(1)
  expect(new Set(ends).size).toBe(1)
  const arrow = (await trip.locator('svg').boundingBox())!
  expect(arrow.x - ends[0]!).toBeLessThan(90)

  await trip.getByRole('link').click()
  await expect(page.getByRole('heading', { level: 1, name: 'Coast road trip' })).toBeVisible()
  const hero = page.locator('[data-hero]')
  await expect(hero).toContainText(/-C\$[\d,]+\.\d\d of C\$2,500\.00 used/)
  await expect(hero).toContainText(/All of it in -\$[\d,]+\.\d\d/)

  // A tap on an entry shows what was paid and the rate. Its actions are not on the row.
  const entries = page.getByRole('table', { name: 'Entries' })
  await entries.getByRole('button', { name: 'Fuel stop', exact: true }).first().click()
  await expect(entries).toContainText('Paid in')
  await expect(entries).toContainText(/C\$1 = \$0\.\d+/)
  await expect(entries.getByRole('button', { name: /^Edit / })).toHaveCount(0)
})
