import { expect, test } from '@playwright/test'

// The build with sample data has no sign-in. Its More leads to the sign-in screen of the built server,
// drawn by the same component, to look at.

for (const scheme of ['light', 'dark'] as const) {
  test(`with sample data, More leads to the sign-in page and its states (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    const asked: string[] = []
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/api/')) asked.push(request.url())
    })
    const shot = async (name: string) => {
      const info = test.info()
      await page.screenshot({ path: info.outputPath(`${info.project.name}-sign-in-${name}-${scheme}.png`) })
    }

    await page.goto('/more')
    await page.getByRole('main').getByRole('link', { name: 'Sign-in page (preview)' }).click()
    await expect(page).toHaveURL(/\/sign-in-preview$/)

    // As on the built server: the screen alone, without the bar of the app.
    await expect(page).toHaveTitle('Sign in · eKakeibo')
    await expect(page.getByRole('heading', { level: 1, name: 'eKakeibo' })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Main' })).toHaveCount(0)
    const signIn = page.getByRole('link', { name: 'Sign in', exact: true })
    await expect(signIn).toHaveAttribute('href', '/api/sign-in/google')
    await shot('ready')

    // The button does not pretend: it goes nowhere and says why.
    await signIn.click()
    await expect(page.getByRole('status')).toHaveText('This is a preview. Sign-in works only in production.')
    await expect(page).toHaveURL(/\/sign-in-preview$/)
    expect(asked).toEqual([])
    await shot('tapped')

    const states = page.getByRole('navigation', { name: 'States' })
    await states.getByRole('link', { name: 'Not set up' }).click()
    await expect(page.getByText('Signing in is not set up on this server yet.')).toBeVisible()
    await expect(signIn).toHaveCount(0)
    await expect(page.getByRole('status')).toHaveCount(0)
    await shot('not-set-up')

    await states.getByRole('link', { name: 'Ready' }).click()
    await expect(signIn).toBeVisible()
    await states.getByRole('link', { name: 'Back to More' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'More' })).toBeVisible()
  })
}
