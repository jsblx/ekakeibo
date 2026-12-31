import { expect, type Page } from '@playwright/test'

/**
 * Collects what the Content-Security-Policy refuses on a page and in its service worker: the
 * events of the page, and what the browser writes to the console. Call it before the page opens.
 */
export async function watchPolicy(page: Page) {
  const refused: string[] = []
  const fromConsole = (message: { text: () => string }) => {
    if (message.text().includes('Content Security Policy')) refused.push(message.text())
  }
  page.on('console', fromConsole)
  page.context().on('serviceworker', (worker) => worker.on('console', fromConsole))
  await page.exposeBinding('__policyRefused', (_source, text: string) => void refused.push(text))
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) => {
      const report = (window as unknown as { __policyRefused: (text: string) => void }).__policyRefused
      report(`${event.violatedDirective} refused ${event.blockedURI} on ${event.documentURI}`)
    })
  })
  return refused
}

/** The policy as the server sent it with `url`, checked for what must never be in it. */
export async function expectPolicy(page: Page, url: string) {
  const policy = (await page.request.get(url)).headers()['content-security-policy']
  expect(policy, url).toContain("default-src 'self'")
  expect(policy, url).toMatch(/script-src 'self'( 'sha256-[A-Za-z0-9+/]+=*')+(;|$)/)
  expect(policy, url).not.toMatch(/unsafe-inline|unsafe-eval/)
  return policy
}
