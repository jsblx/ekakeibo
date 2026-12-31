import { randomUUID } from 'node:crypto'
import type { Hono } from 'hono'
import type { Pool } from 'pg'
import { localSignIn } from '../../local/sign-in.ts'
import { asServerRole, prepareDatabase } from '../../scripts/prepare-database.ts'
import { createApp } from '../../server/app.ts'
import { createDatabase, createPool, type Database } from '../../server/database.ts'
import type { SignInMethod } from '../../server/sign-in.ts'
import { createThrowawayDatabase } from './throwaway-database.ts'

const ORIGIN = 'http://app.test'

export type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

/** A browser with at most one session. */
export class Visitor {
  cookie = ''
  id = ''
  /** Each has their own, because requests are limited for each address. */
  address = randomAddress()
  app: Hono
  constructor(app: Hono) {
    this.app = app
  }

  async request(method: Method, path: string, body?: object, headers: Record<string, string> = {}) {
    return this.app.request(`${ORIGIN}/api/${path}`, {
      method,
      headers: {
        Host: 'app.test',
        ...(method === 'GET' ? {} : { Origin: ORIGIN }),
        'X-Forwarded-For': this.address,
        ...(this.cookie ? { Cookie: this.cookie } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    })
  }

  async get<T>(path: string): Promise<T> {
    const response = await this.request('GET', path)
    if (response.status !== 200) throw new Error(`GET ${path}: ${response.status}`)
    return (await response.json()) as T
  }

  /** Expects success, and returns the id of what was made. */
  async make(method: Method, path: string, body?: object): Promise<string> {
    const response = await this.request(method, path, body)
    if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
    return response.status === 204 ? '' : ((await response.json()) as { id: string }).id
  }

  /** What the server calls the state of a payment now. Every change to one names it. */
  async version(transaction: string) {
    return (await this.get<{ version: string }>(`transactions/${transaction}/split`)).version
  }

  async signIn(email: string, { code = '', headers = {} }: { code?: string; headers?: Record<string, string> } = {}) {
    const response = await this.app.request(`${ORIGIN}/api/local-sign-in`, {
      method: 'POST',
      headers: {
        Host: 'app.test',
        Origin: ORIGIN,
        'Content-Type': 'application/x-www-form-urlencoded',
        ...(this.cookie ? { Cookie: this.cookie } : {}),
        ...headers,
      },
      body: new URLSearchParams({ email, code }).toString(),
    })
    const cookie = response.headers.get('Set-Cookie')
    if (cookie) this.cookie = cookie.split(';')[0]!
    return response
  }
}

export interface TestApp {
  owner: Pool
  /** Connects as the server does. */
  serverPool: Pool
  database: Database
  app: Hono
  /** A new person who is on the list and signed in. */
  person: (name: string) => Promise<Visitor>
  drop: () => Promise<void>
}

/**
 * The whole server on a new database. With `skipRules`, it connects as the owner of the tables, for
 * whom row level security does not count: then only the checks of the server itself are left. With
 * `signInMethod`, that is the way in instead of the test-only sign-in, and `person` cannot be used.
 */
export async function createTestApp({
  skipRules = false,
  code,
  signInMethod = localSignIn({ code }),
}: { skipRules?: boolean; code?: string; signInMethod?: SignInMethod } = {}): Promise<TestApp> {
  const { pool: owner, url, drop } = await createThrowawayDatabase()
  await prepareDatabase(owner)
  const serverPool = createPool(asServerRole(url))
  const database = skipRules ? createDatabase(owner, () => Promise.resolve()) : createDatabase(serverPool)
  const app = createApp({ checkDatabase: database.check, database, signInMethod, trustedProxies: 1 })
  return {
    owner,
    serverPool,
    database,
    app,
    async person(name) {
      const email = `${name}-${randomUUID().slice(0, 8)}@example.com`
      await owner.query('insert into ekakeibo.allowed_emails (email) values ($1)', [email])
      const visitor = new Visitor(app)
      // From an address of their own, because sign-ins are limited for each address.
      const response = await visitor.signIn(email, { headers: { 'X-Forwarded-For': randomAddress() } })
      if (response.status !== 303) throw new Error(`Signing in failed: ${response.status}`)
      visitor.id = (await visitor.get<{ person: { id: string } }>('session')).person.id
      return visitor
    },
    async drop() {
      await serverPool.end()
      await drop()
    },
  }
}

/**
 * A note on an account, as they were written before notes were on payments. The app has no way left to
 * add one, so it goes straight into the table.
 */
export async function addOldNote(
  owner: Pool,
  note: {
    accountId: string
    categoryId: string | null
    date: string
    description: string
    amount: string
    currency: string
  },
  author?: Visitor,
): Promise<string> {
  const { rows } = await owner.query<{ id: string }>(
    `insert into ekakeibo.notes (author_id, owner_id, account_id, category_id, date, description, amount, currency)
     select coalesce($1, a.owner_id), a.owner_id, a.id, $3, $4, $5, $6, $7 from ekakeibo.accounts a where a.id = $2
     returning id`,
    [author?.id ?? null, note.accountId, note.categoryId, note.date, note.description, note.amount, note.currency],
  )
  return rows[0]!.id
}

const byte = () => Math.floor(Math.random() * 254) + 1
export const randomAddress = () => `10.${byte()}.${byte()}.${byte()}`

export const emailOf = async (visitor: Visitor) =>
  (await visitor.get<{ person: { email: string } }>('session')).person.email

/** Invites and accepts. */
export async function join(manager: Visitor, group: string, newcomer: Visitor) {
  const invitation = await manager.make('POST', `groups/${group}/invitations`, { email: await emailOf(newcomer) })
  await newcomer.make('POST', `invitations/${invitation}/accept`)
}
