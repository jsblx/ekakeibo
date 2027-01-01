import { randomBytes } from 'node:crypto'
import type { Context, Hono } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { hashToken, type Database } from './database.ts'
import { normalizeEmail } from './input.ts'
import { addressKey, addressOf, countHit } from './request.ts'

/** The prefix makes the browser refuse the cookie unless it is Secure and for this host only. */
export const SESSION_COOKIE = '__Host-session'
/** The database ends a session after this time too, and earlier when it is not used. */
const SESSION_SECONDS = 12 * 60 * 60

const SIGN_IN_WINDOW_SECONDS = 15 * 60
const SIGN_INS_PER_ADDRESS = 10

export interface SignInContext {
  database: Database
  trustedProxies: number
}

/**
 * A way to sign in: its provider name as signIn() gets it ('google'), what the sign-in screen calls
 * it ('Google'), where the app sends the visitor, and the routes behind that.
 */
export interface SignInMethod {
  id: string
  label: string
  url: string
  addRoutes: (app: Hono, context: SignInContext) => void
}

export type SignInOutcome = 'signed_in' | 'not_listed' | 'refused' | 'rate_limited'

export const sessionToken = (c: Context) => getCookie(c, SESSION_COOKIE)

export const clearSessionCookie = (c: Context) => deleteCookie(c, SESSION_COOKIE, { path: '/', secure: true })

/**
 * The end of every way to sign in: limits, the list of addresses, the log and the session. `provider`
 * names the way ('google') and `subject` is that provider's own id for the account. `prove` says
 * whether the visitor has shown that the account and the address are theirs; it is not asked over
 * the limit.
 */
export async function signIn(
  c: Context,
  { database, trustedProxies }: SignInContext,
  claim: { provider: string; subject: string; email: string; name?: string },
  prove: () => boolean,
): Promise<SignInOutcome> {
  const address = addressOf(c, trustedProxies)
  const userAgent = c.req.header('User-Agent') ?? null
  const email = normalizeEmail(claim.email)
  const log = (outcome: SignInOutcome) =>
    database.query('select ekakeibo.log_sign_in($1, $2, $3, $4, $5)', [
      outcome,
      claim.provider,
      email ?? claim.email.replaceAll('\0', ''),
      address,
      userAgent,
    ])

  const hits = await countHit(database, `sign-in ${addressKey(address)}`, SIGN_IN_WINDOW_SECONDS)
  if (hits > SIGN_INS_PER_ADDRESS) {
    // Once for each window, so that nobody can fill the log.
    if (hits === SIGN_INS_PER_ADDRESS + 1) await log('rate_limited')
    return 'rate_limited'
  }
  if (!email || !prove()) {
    await log('refused')
    return 'refused'
  }

  const token = randomBytes(32).toString('base64url')
  const { rows } = await database.query<{ started: boolean }>(
    'select ekakeibo.start_session($1, $2, $3, $4, $5, $6, $7) as started',
    [claim.provider, claim.subject, email, claim.name?.trim() || email.split('@')[0], hashToken(token), address, userAgent],
  )
  if (!rows[0]?.started) return 'not_listed'

  const previous = sessionToken(c)
  if (previous) await database.query('select ekakeibo.end_session($1)', [hashToken(previous)])
  setCookie(c, SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    secure: true,
    sameSite: 'Strict',
    maxAge: SESSION_SECONDS,
  })
  return 'signed_in'
}
