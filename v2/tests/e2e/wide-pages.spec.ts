import { expect, test } from '@playwright/test'

// The pages for bigger screens, with the sample data: months on a phone, the tables from 769px.

test('Reports by month: months on a phone, the full table from 769px', async ({ page, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 769, height: 900 })
  await page.goto('/reports/monthly')
  const main = page.getByRole('main')
  if (isMobile) {
    await expect(main.getByText('Kept each month')).toBeVisible()
    await expect(main.getByText('The full table, every item by every month, opens on a bigger screen.')).toBeVisible()
    await expect(page.getByRole('table', { name: 'Actual by month' })).toHaveCount(0)
    return
  }
  const table = page.getByRole('table', { name: 'Actual by month' })
  await expect(table).toBeVisible()
  await expect(table.getByRole('columnheader', { name: 'Monthly average' })).toBeVisible()
  await expect(main.getByText('Kept each month')).toHaveCount(0)
  // The table scrolls inside its frame, the page does not grow sideways.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath('reports-769.png') })
})

test('Import: a file is chosen on a phone too, the table with Undo from 769px', async ({ page, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 769, height: 900 })
  await page.goto('/import')
  const main = page.getByRole('main')
  const list = page.getByRole('table', { name: 'Earlier imports' })
  await expect(list).toContainText('chequing-2026-11.csv')
  const undo = list.getByRole('button', { name: 'Undo import of chequing-2026-11.csv' })
  if (isMobile) {
    await expect(main).not.toContainText(/computer|bigger screen/i)
    await expect(main.getByLabel('CSV file from your bank')).toBeVisible()
    await expect(main.getByRole('button', { name: 'Try a made-up file' })).toBeVisible()
    await expect(undo).toHaveCount(0)
    await expect(list.getByRole('columnheader', { name: 'File' })).not.toBeInViewport()
    return
  }
  await expect(main.getByLabel('CSV file from your bank')).toBeVisible()
  for (const name of ['File', 'Saved', 'Account', 'Transactions']) {
    await expect(list.getByRole('columnheader', { name })).toBeInViewport()
  }
  await expect(undo).toBeVisible()
  // Nothing is cut: the button ends inside the table.
  const [box, frame] = [await undo.boundingBox(), await list.boundingBox()]
  expect(box!.x + box!.width).toBeLessThanOrEqual(frame!.x + frame!.width)
  await undo.click()
  await expect(page.getByRole('dialog')).toContainText('Undo import?')
  await page.screenshot({ path: test.info().outputPath('import-769.png') })
})

test('Import on a phone: a chosen file goes through the three steps to confirm', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'the wide window has its own tests')
  await page.goto('/import')
  const main = page.getByRole('main')
  await expect(main.getByLabel('Into account')).toBeVisible()
  // The made-up file stays, and the person's own is chosen beside it: one row twice, so that one is flagged.
  await main.getByRole('button', { name: 'Try a made-up file' }).click()
  await main.getByRole('button', { name: 'Choose another file' }).click()
  await main.getByLabel('CSV file from your bank').setInputFiles({
    name: 'phone.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('Date,Description,Amount\n2031-05-05,Paper Boat,-12\n2031-05-05,Paper Boat,-12\n2031-05-06,Reed Flute,-1234.5\n'),
  })
  await expect(main.getByText(/phone\.csv: 3 rows staged/)).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('import-phone-staged.png') })
  await main.getByRole('button', { name: 'Detect duplicates' }).click()
  const flagged = page.getByRole('table', { name: 'Flagged rows' })
  await expect(flagged).toContainText('Recommended: Skip')
  await expect(flagged).toContainText('-C$12.00')
  await flagged.getByRole('radio', { name: 'Import' }).check()
  await expect(flagged).toContainText('Overridden')
  await main.getByRole('button', { name: /^Category of Reed Flute/ }).click()
  await page.getByRole('dialog').getByLabel('Category').selectOption({ index: 1 })
  await page.getByRole('dialog').getByRole('button', { name: 'Set category' }).click()
  // Nothing is wider than the phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath('import-phone-flagged.png'), fullPage: true })
  await main.getByRole('button', { name: 'Go on to confirm' }).click()
  await expect(main).toContainText('Recommendations overridden')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: test.info().outputPath('import-phone-confirm.png') })
  await main.getByRole('button', { name: 'Save 3 transactions' }).click()
  await expect(main.getByText(/^3 transactions saved to/)).toBeVisible()
  await expect(page.getByRole('table', { name: 'Earlier imports' })).toContainText('phone.csv')
})

test('Category rules: for reading on a phone, the tables with their buttons from 769px', async ({ page, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 769, height: 900 })
  await page.goto('/category-rules')
  const main = page.getByRole('main')
  const rules = page.getByRole('table', { name: 'Category rules' })
  const suggested = page.getByRole('table', { name: 'Suggested rules' })
  await expect(suggested).toContainText('pizza night')
  if (isMobile) {
    await expect(main.getByText(/written and changed on a bigger screen/)).toBeVisible()
    await expect(suggested).toContainText('Comes from')
    await expect(rules.getByRole('button', { name: /^Edit rule/ })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Add rule', exact: true })).toHaveCount(0)
    return
  }
  await expect(rules.getByRole('columnheader', { name: 'Category' })).toBeInViewport()
  await expect(rules.getByRole('cell', { name: 'Income: Salary' })).toBeVisible()
  await expect(suggested.getByRole('button', { name: 'Dismiss the suggested rule: pizza night' })).toBeVisible()
  const add = suggested.getByRole('button', { name: 'Add the suggested rule: pizza night' })
  const [box, frame] = [await add.boundingBox(), await suggested.boundingBox()]
  expect(box!.x + box!.width).toBeLessThanOrEqual(frame!.x + frame!.width)
  // At 769px there is no room for 'Because of': the words stay on one line. It is there when wider.
  await expect(suggested.getByRole('columnheader', { name: 'Because of' })).toHaveCount(0)
  const words = await suggested.getByRole('cell', { name: 'pizza night', exact: true }).boundingBox()
  expect(words!.width).toBeGreaterThan(90)
  await page.setViewportSize({ width: 1100, height: 900 })
  await expect(suggested.getByRole('columnheader', { name: 'Because of' })).toBeVisible()
  await page.setViewportSize({ width: 769, height: 900 })
  await rules.getByRole('button', { name: 'Edit rule: pay deposit' }).click()
  await expect(page.getByRole('dialog')).toContainText('Edit rule')
  await page.screenshot({ path: test.info().outputPath('category-rules-769.png') })
})
