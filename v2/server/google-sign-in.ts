import { createPublicKey, randomBytes, timingSafeEqual, verify, type JsonWebKey } from 'node:crypto'
import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { html } from 'hono/html'
import { signIn, type SignInMethod } from './sign-in.ts'

export const GOOGLE_SIGN_IN_URL = '/api/sign-in/google'
const CALLBACK_PATH = `${GOOGLE_SIGN_IN_URL}/callback`

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
export const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token'
export const GOOGLE_KEYS_URL = 'https://www.googleapis.com/oauth2/v3/certs'
const ISSUERS = ['accounts.google.com', 'https://accounts.google.com']

/** Holds the state and the nonce while the visitor is at Google. */
export const STATE_COOKIE = '__Host-google-sign-in'
const STATE_SECONDS = 10 * 60

export interface GoogleSettings {
  clientId: string
  clientSecret: string
  /** The public address of the app, such as https://money.example.com. */
  publicOrigin: string
}

const NAMES = { clientId: 'GOOGLE_CLIENT_ID', clientSecret: 'GOOGLE_CLIENT_SECRET', publicOrigin: 'PUBLIC_ORIGIN' } as const

/** Throws when a setting is missing: the server must not start without a way to sign in. */
export function readGoogleSettings(env: Record<string, string | undefined>): GoogleSettings {
  const read = (name: string) => env[name]?.trim() ?? ''
  const missing = Object.values(NAMES).filter((name) => !read(name))
  if (missing.length) {
    throw new Error(`${missing.join(', ')} not set. The server does not start without sign-in with Google; see docs/google-sign-in.md.`)
  }
  return {
    clientId: read(NAMES.clientId),
    clientSecret: read(NAMES.clientSecret),
    publicOrigin: read(NAMES.publicOrigin).replace(/\/+$/, ''),
  }
}

interface Options extends GoogleSettings {
  fetch?: typeof fetch
  /** Milliseconds, as Date.now. */
  now?: () => number
}

interface Claims {
  iss?: unknown
  aud?: unknown
  sub?: unknown
  exp?: unknown
  nonce?: unknown
  email?: unknown
  email_verified?: unknown
  name?: unknown
}

function sameText(a: string, b: string) {
  const [left, right] = [Buffer.from(a), Buffer.from(b)]
  return left.length === right.length && timingSafeEqual(left, right)
}

const fromJson = (part: string | undefined) => JSON.parse(Buffer.from(part ?? '', 'base64url').toString('utf8')) as Record<string, unknown>

/**
 * Sign-in with Google, done by the server: the visitor goes to Google and comes back with a code,
 * the server exchanges it for an ID token and checks that token itself. The browser loads nothing
 * from Google.
 */
export function googleSignIn({ clientId, clientSecret, publicOrigin, fetch: fetchIt = fetch, now = Date.now }: Options): SignInMethod {
  const redirectUri = publicOrigin + CALLBACK_PATH
  let keys = new Map<string, JsonWebKey>()

  /** Google's public key with this id. Fetched again when the id is unknown, because the keys change. */
  async function keyOf(kid: string) {
    if (!keys.has(kid)) {
      const response = await fetchIt(GOOGLE_KEYS_URL)
      if (!response.ok) throw new Error(`Google's keys: ${response.status}`)
      const { keys: list } = (await response.json()) as { keys: (JsonWebKey & { kid: string })[] }
      keys = new Map(list.map((key) => [key.kid, key]))
    }
    return keys.get(kid)
  }

  /** The claims of the token, and whether every check on it passed. */
  async function check(idToken: string, nonce: string): Promise<{ claims: Claims; valid: boolean }> {
    const [head, body, signature, ...rest] = idToken.split('.')
    const claims = fromJson(body) as Claims
    const header = fromJson(head)
    const jwk = header.alg === 'RS256' && typeof header.kid === 'string' && !rest.length ? await keyOf(header.kid) : undefined
    const valid =
      !!jwk &&
      verify('RSA-SHA256', Buffer.from(`${head}.${body}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(signature ?? '', 'base64url')) &&
      ISSUERS.includes(claims.iss as string) &&
      claims.aud === clientId &&
      typeof claims.sub === 'string' &&
      !!claims.sub &&
      typeof claims.exp === 'number' &&
      claims.exp * 1000 > now() &&
      typeof claims.nonce === 'string' &&
      sameText(claims.nonce, nonce) &&
      claims.email_verified === true
    return { claims, valid }
  }

  async function idTokenFor(code: string) {
    const response = await fetchIt(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
      }).toString(),
    })
    if (!response.ok) throw new Error(`Google's token answer: ${response.status}`)
    const { id_token: idToken } = (await response.json()) as { id_token?: unknown }
    if (typeof idToken !== 'string') throw new Error('No ID token from Google.')
    return idToken
  }

  // The session cookie is SameSite=Strict, and the browser would not send it on a redirect that
  // follows the return from Google. So the way back into the app is a page of our own. It is the
  // same whether the sign-in worked or not: the app then shows what the visitor may see.
  const backToApp = (c: Context) =>
    c.html(
      html`<!doctype html>
        <html lang="en">
          <head>
            <meta charset="utf-8" />
            <meta name="viewport" content="width=device-width, initial-scale=1" />
            <meta http-equiv="refresh" content="0; url=/" />
            <title>Sign-in</title>
          </head>
          <body>
            <p><a href="/">Continue to the app</a></p>
          </body>
        </html>`,
    )

  return {
    id: 'google',
    label: 'Google',
    url: GOOGLE_SIGN_IN_URL,
    addRoutes(app, context) {
      app.get(GOOGLE_SIGN_IN_URL, (c) => {
        const state = randomBytes(32).toString('base64url')
        const nonce = randomBytes(32).toString('base64url')
        // Lax, not Strict: it has to come back with the visitor from Google.
        setCookie(c, STATE_COOKIE, `${state}.${nonce}`, {
          path: '/',
          httpOnly: true,
          secure: true,
          sameSite: 'Lax',
          maxAge: STATE_SECONDS,
        })
        const query = new URLSearchParams({
          response_type: 'code',
          scope: 'openid email profile',
          client_id: clientId,
          redirect_uri: redirectUri,
          state,
          nonce,
        })
        return c.redirect(`${AUTHORIZE_URL}?${query}`, 302)
      })

      app.get(CALLBACK_PATH, async (c) => {
        const [state = '', nonce = ''] = (getCookie(c, STATE_COOKIE) ?? '').split('.')
        deleteCookie(c, STATE_COOKIE, { path: '/', secure: true })
        const code = c.req.query('code')
        if (!state || !nonce || !code || !sameText(c.req.query('state') ?? '', state)) return backToApp(c)

        let checked: Awaited<ReturnType<typeof check>>
        try {
          checked = await check(await idTokenFor(code), nonce)
        } catch (error) {
          console.error('Sign-in with Google failed:', error instanceof Error ? error.message : error)
          return backToApp(c)
        }
        const { claims, valid } = checked
        // A token that failed a check still goes to signIn where it names an address, to be logged as refused.
        if (typeof claims.email === 'string' && claims.email) {
          await signIn(
            c,
            context,
            {
              provider: 'google',
              // Google's own id for the account, which stays the same when the address changes.
              subject: typeof claims.sub === 'string' ? claims.sub : '',
              email: claims.email,
              name: typeof claims.name === 'string' ? claims.name : undefined,
            },
            () => valid,
          )
        }
        return backToApp(c)
      })
    },
  }
}
