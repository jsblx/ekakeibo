import { timingSafeEqual } from 'node:crypto'
import type { Context } from 'hono'
import { html } from 'hono/html'
import { normalizeEmail } from '../server/input.ts'
import { sessionToken, signIn, type SignInContext, type SignInMethod, type SignInOutcome } from '../server/sign-in.ts'

export const URL_PATH = '/api/local-sign-in'

const MESSAGES: Record<Exclude<SignInOutcome, 'signed_in'>, { status: 403 | 429; text: string }> = {
  not_listed: { status: 403, text: 'This address is not on the list. Add it with "pnpm people allow".' },
  refused: { status: 403, text: 'The address or the code is wrong.' },
  rate_limited: { status: 429, text: 'Too many attempts. Try again in 15 minutes.' },
}

/** A file of its own: the Content-Security-Policy of the built client allows no style inside a page. */
const STYLE = `
body { max-width: 24rem; margin: 15vh auto; padding: 0 16px; background: #f7f4f0; color: #2d2d2d; font: 16px/1.5 system-ui, sans-serif; }
label, input, button { display: block; width: 100%; box-sizing: border-box; }
input, button { min-height: 44px; margin: 4px 0 16px; padding: 0 12px; border: 1px solid #6b7a3e; border-radius: 8px; font: inherit; }
button { background: #6b7a3e; color: #fff; font-weight: 600; }
h1, strong { font-weight: 600; }
`

/** The made-up person who owns the made-up books. */
const OPEN_AS = 'alex@example.com'

/**
 * While this is a proof of concept, nobody is asked who they are: a visitor without a session gets
 * one as OPEN_AS. Only where the app starts, the page itself and the question who is signed in, and
 * then that request is sent again, now with the cookie. Gives nothing where it did not sign in.
 */
export async function signInWithoutAsking(c: Context, context: SignInContext) {
  // A page the visitor goes to, not what the page then asks for (the manifest comes without cookies).
  const isPage =
    !/^\/(api\/|\/)/.test(c.req.path) &&
    (c.req.header('Sec-Fetch-Mode') === 'navigate' || (c.req.header('Accept') ?? '').includes('text/html'))
  const isStart = c.req.path === '/api/session' || isPage
  if (c.req.method !== 'GET' || !isStart) return undefined
  const token = sessionToken(c)
  if (token && (await context.database.asPerson(token, () => Promise.resolve(true)))) return undefined
  if ((await signIn(c, context, localClaim(OPEN_AS), () => true)) !== 'signed_in') return undefined
  c.header('Cache-Control', 'no-store')
  return c.redirect(c.req.path + new URL(c.req.url).search, 307)
}

/** This sign-in has no accounts of its own: the address is the id. */
const localClaim = (email: string) => ({ provider: 'local', subject: normalizeEmail(email) ?? '', email })

function sameText(a: string, b: string) {
  const [left, right] = [Buffer.from(a), Buffer.from(b)]
  return left.length === right.length && timingSafeEqual(left, right)
}

/**
 * TEST-ONLY SIGN-IN: takes the visitor's word for who they are. Nothing in server/ or app/ may
 * import this folder, so it is not in what "pnpm build" makes; tests/unit/build-output.test.ts
 * proves that. With `code`, which "pnpm phone" always gives, the visitor also has to type the code
 * from the terminal. `email` is filled in already, and `codeLabel` says which code is meant.
 */
export function localSignIn({
  code,
  email = '',
  codeLabel = 'Code from the terminal',
}: { code?: string; email?: string; codeLabel?: string } = {}): SignInMethod {
  // The code of "pnpm phone" has only capitals, so it may be typed in small letters. Others are taken as they are too.
  const isCode = (typed: string) => !code || sameText(typed, code) || sameText(typed.toUpperCase(), code)

  const page = (c: Context, status: 200 | 403 | 429, problem = '') =>
    c.html(
      html`<!doctype html>
        <html lang="en">
          <head>
            <meta charset="utf-8" />
            <meta name="viewport" content="width=device-width, initial-scale=1" />
            <title>Test-only sign-in</title>
            <link rel="stylesheet" href="${URL_PATH}?style" />
          </head>
          <body>
            <h1>Test-only sign-in</h1>
            <p>For local development. A deployed app does not have this page.</p>
            ${problem ? html`<p role="alert"><strong>${problem}</strong></p>` : ''}
            <form method="post" action="${URL_PATH}">
              <label>Email address <input name="email" type="email" required autocomplete="off"${email ? html` value="${email}"` : ''} /></label>
              ${code ? html`<label>${codeLabel} <input name="code" required autocomplete="off" /></label>` : ''}
              <button>Sign in</button>
            </form>
          </body>
        </html>`,
      status,
    )

  return {
    id: 'local',
    label: 'a test account',
    url: URL_PATH,
    addRoutes(app, context) {
      app.get(URL_PATH, (c) =>
        c.req.query('style') === undefined ? page(c, 200) : c.body(STYLE, 200, { 'Content-Type': 'text/css; charset=utf-8' }),
      )
      app.post(URL_PATH, async (c) => {
        const form = await c.req.parseBody()
        const text = (name: string) => (typeof form[name] === 'string' ? form[name] : '')
        const outcome = await signIn(
          c,
          context,
          localClaim(text('email')),
          () => isCode(text('code').trim()),
        )
        if (outcome === 'signed_in') return c.redirect('/', 303)
        return page(c, MESSAGES[outcome].status, MESSAGES[outcome].text)
      })
    },
  }
}
