import { expect, test } from '@playwright/test'

test('an amount shows its thousands separated while it is typed, in the sample data', async ({ page }) => {
  await page.goto('/net-worth')
  await page.getByRole('button', { name: 'Add holding' }).click()
  // The field that asks the phone for the digits.
  const amount = page.getByRole('dialog').locator('input[inputmode="decimal"]')
  await amount.pressSequentially('1234567.5')
  await expect(amount).toHaveValue('1,234,567.5')
  // The cursor is still behind the 5: what is typed and deleted next lands there.
  await amount.press('Backspace')
  await amount.press('Backspace')
  await expect(amount).toHaveValue('1,234,567')
  // Three to the left is behind the 4. A digit typed there goes there, and the cursor stays behind it.
  for (let i = 0; i < 4; i++) await amount.press('ArrowLeft')
  await amount.pressSequentially('90')
  await expect(amount).toHaveValue('123,490,567')
  await amount.press('Backspace')
  await expect(amount).toHaveValue('12,349,567')
})
