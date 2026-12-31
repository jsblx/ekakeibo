import type { Locator } from '@playwright/test'

/**
 * Picks a category in the sheet that the button of a category opens, after typing its name into the
 * search field. Without a name: the first category that is offered.
 */
export async function chooseCategory(field: Locator, name?: string) {
  await field.click()
  const picker = field.page().getByRole('dialog', { name: /^Category/ }).last()
  if (name === undefined) {
    await picker.locator('button[aria-pressed]:not(:text-is("No category"))').first().click()
    return
  }
  await picker.getByRole('searchbox', { name: 'Search categories' }).fill(name)
  await picker.getByRole('button', { name, exact: true }).click()
}
