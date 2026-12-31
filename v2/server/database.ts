import { createHash } from 'node:crypto'
import pg from 'pg'

export function createPool(connectionString: string) {
  const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: 3_000 })
  // Without a listener, a dropped idle connection would end the whole process.
  pool.on('error', (error) => console.error('Database connection lost:', error.message))
  return pool
}

/** No connection to the database could be made, so nothing was read or changed. */
export class DatabaseUnavailable extends Error {}

/** The login role could go around row level security. */
export class UnsafeDatabaseRole extends Error {}

/**
 * PostgreSQL skips row level security for superusers and for the owner of a table. A server that
 * connects as one of them would work and look fine, only without its second barrier.
 */
async function checkRole(client: pg.ClientBase) {
  const { rows } = await client.query<{ role: string; unsafe: boolean }>(`
    select r.rolname as role,
      r.rolsuper or r.rolbypassrls or exists (
        select from pg_class c
        where c.relnamespace = to_regnamespace('ekakeibo') and pg_has_role(r.oid, c.relowner, 'member')
      ) as unsafe
    from pg_roles r where r.rolname = session_user`)
  if (rows[0]?.unsafe !== false) {
    throw new UnsafeDatabaseRole(
      `The server must not connect as "${rows[0]?.role}", which can go around row level security. ` +
        'Use a login role that is only a member of ekakeibo_server.',
    )
  }
}

export type Query = <Row extends pg.QueryResultRow>(text: string, values?: unknown[]) => Promise<pg.QueryResult<Row>>

/** One transaction on behalf of a signed-in person. */
export interface PersonScope {
  personId: string
  query: Query
}

export interface ScopeOptions {
  /** A write then fails if its row was changed since the transaction first read, and not only waits. */
  repeatableRead?: boolean
}

export const hashToken = (token: string) => createHash('sha256').update(token).digest()

/** All access of the server to the database. `verify` is replaced only in tests. */
export function createDatabase(pool: pg.Pool, verify: (client: pg.ClientBase) => Promise<void> = checkRole) {
  let verified = false

  async function withClient<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    let client: pg.PoolClient
    try {
      client = await pool.connect()
    } catch (error) {
      throw new DatabaseUnavailable(error instanceof Error ? error.message : String(error), { cause: error })
    }
    let broken = false
    const onError = () => {
      broken = true
    }
    // While a connection is in use, the pool does not listen for its errors.
    client.on('error', onError)
    try {
      if (!verified) {
        await verify(client)
        verified = true
      }
      return await work(client)
    } finally {
      client.off('error', onError)
      client.release(broken)
    }
  }

  const query: Query = (text, values) => withClient((client) => client.query(text, values))

  return {
    /** For what needs no person: signing in, rate limits. */
    query,

    /** Resolves when the database answers and the login role is a safe one. */
    check: async () => {
      await query('select 1')
    },

    /**
     * The file name of the highest applied migration, or null if none is. For the health answer:
     * like `check`, it rejects when the database does not answer or the login role is not a safe one.
     */
    highestMigration: async () => {
      const { rows } = await query<{ name: string | null }>('select ekakeibo.highest_migration() as name')
      return rows[0]?.name ?? null
    },

    /**
     * Runs `work` as the person of this session, in one transaction. Returns null without running it
     * if the session is unknown, too old or ended.
     */
    asPerson: <T>(
      token: string,
      work: (scope: PersonScope) => Promise<T>,
      { repeatableRead = false }: ScopeOptions = {},
    ): Promise<{ result: T } | null> =>
      withClient(async (client) => {
        await client.query(repeatableRead ? 'begin isolation level repeatable read' : 'begin')
        try {
          const { rows } = await client.query<{ id: string | null }>('select ekakeibo.open_session($1) as id', [
            hashToken(token),
          ])
          const personId = rows[0]?.id
          const result = personId
            ? { result: await work({ personId, query: (text, values) => client.query(text, values) }) }
            : null
          await client.query('commit')
          return result
        } catch (error) {
          await client.query('rollback').catch(() => undefined)
          throw error
        }
      }),
  }
}

export type Database = ReturnType<typeof createDatabase>
