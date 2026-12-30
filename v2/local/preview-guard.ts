import type { MiddlewareHandler } from 'hono'
import { isSameOrigin, Refusal } from '../server/request.ts'
import { sessionToken, type SignInContext } from '../server/sign-in.ts'
import { signInWithoutAsking, URL_PATH } from './sign-in.ts'

/** This computer, and the names that Tailscale gives to the computers of a tailnet. */
const HOSTS = /^(127\.0\.0\.1|localhost|([a-z0-9-]+\.)+ts\.net)(:\d+)?$/i

/** Needed to sign in. The session says only who is signed in, which is nobody before that. */
const OPEN = new Set([`GET ${URL_PATH}`, `POST ${URL_PATH}`, 'GET /api/session'])

/**
 * For a preview: without a session, which takes the code, there is only the page that asks for it.
 * Not even the client or the health check is served. Requests under another name, from another site
 * or through Tailscale Funnel, which is public, are refused also with a session. With `withoutAsking`,
 * whoever passes those checks gets a session without typing the code.
 */
export function requirePreviewSession(context: SignInContext, { withoutAsking = false } = {}): MiddlewareHandler {
  const { database } = context
  return async (c, next) => {
    // Tailscale sets this itself, and removes it from what a visitor sends.
    if (c.req.header('Tailscale-Funnel-Request') !== undefined) throw new Refusal(403, 'public_address')
    if (!HOSTS.test(c.req.header('Host') ?? '')) throw new Refusal(403, 'other_host')

    const reads = ['GET', 'HEAD'].includes(c.req.method)
    const site = c.req.header('Sec-Fetch-Site')
    // Following a link to the preview is fine. Its cookie does not come along then.
    const isLink = reads && c.req.header('Sec-Fetch-Mode') === 'navigate'
    const isOwn = reads ? !site || site === 'none' || site === 'same-origin' || isLink : isSameOrigin(c)
    if (!isOwn) throw new Refusal(403, 'other_origin')

    const opened = withoutAsking && (await signInWithoutAsking(c, context))
    if (opened) return opened

    if (OPEN.has(`${reads ? 'GET' : c.req.method} ${c.req.path}`)) return next()
    const token = sessionToken(c)
    if (token && (await database.asPerson(token, () => Promise.resolve(true)))) return next()
    c.header('Cache-Control', 'no-store')
    if (reads && !c.req.path.startsWith('/api/')) return c.redirect(URL_PATH, 303)
    return c.json({ error: 'signed_out' }, 401)
  }
}
