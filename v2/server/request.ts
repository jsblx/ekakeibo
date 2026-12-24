import { isIP } from 'node:net'
import { getConnInfo } from '@hono/node-server/conninfo'
import type { Context } from 'hono'
import type { Database } from './database.ts'

/** An answer with an error that the client may see. Everything else is only logged. */
export class Refusal extends Error {
  readonly status: 400 | 401 | 403 | 404 | 409 | 429
  readonly code: string
  constructor(status: Refusal['status'], code: string) {
    super(code)
    this.status = status
    this.code = code
  }
}

/** The same answer for "does not exist" and "not yours", so that asking tells nothing. */
export const notFound = () => new Refusal(404, 'not_found')

/**
 * The address of the visitor. Each proxy adds the address that it saw at the end of
 * X-Forwarded-For. Only the last `trustedProxies` of them are ours; what comes before can be made up
 * by the visitor.
 */
export function clientAddress(connection: string | undefined, forwardedFor: string | undefined, trustedProxies: number) {
  const seen = [...(forwardedFor?.split(',') ?? []), connection ?? ''].map((part) =>
    part.trim().replace(/^::ffff:(?=\d+\.)/i, ''),
  )
  const address = seen[Math.max(0, seen.length - 1 - trustedProxies)] ?? ''
  return isIP(address) && !address.includes('%') ? address : null
}

export function addressOf(c: Context, trustedProxies: number) {
  let connection: string | undefined
  try {
    connection = getConnInfo(c).remote.address
  } catch {
    // Not every host has a socket to ask, and neither has a test.
  }
  return clientAddress(connection, c.req.header('X-Forwarded-For'), trustedProxies)
}

/** What a limit counts by. One visitor can use all addresses of an IPv6 /64 network. */
export function addressKey(address: string | null) {
  if (!address) return 'unknown'
  if (!address.includes(':')) return address
  const [head = '', tail] = address.toLowerCase().split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const all = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right]
  return all
    .slice(0, 4)
    .map((part) => part.replace(/^0+(?=.)/, ''))
    .join(':')
}

/**
 * Whether a request that changes something comes from a page of this app, and not from another site
 * that uses the cookie of the visitor.
 */
export function isSameOrigin(c: Context) {
  const site = c.req.header('Sec-Fetch-Site')
  if (site) return site === 'same-origin'
  const origin = c.req.header('Origin')
  return URL.canParse(origin ?? '') && new URL(origin!).host === c.req.header('Host')
}

/** Counts a hit, and says how many there were in this window. Kept in the database, so that it also holds with several servers. */
export async function countHit(database: Database, key: string, seconds: number) {
  const { rows } = await database.query<{ hits: number }>(
    'select ekakeibo.count_hit($1, make_interval(secs => $2)) as hits',
    [key, seconds],
  )
  return rows[0]!.hits
}
