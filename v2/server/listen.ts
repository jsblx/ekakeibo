import { serve } from '@hono/node-server'
import { createApp, type AppOptions } from './app.ts'
import { createDatabase, createPool, UnsafeDatabaseRole } from './database.ts'

type Options = Pick<AppOptions, 'clientDir' | 'signInMethods' | 'trustedProxies' | 'guard'> & {
  /** PostgreSQL, as the server's role. */
  databaseUrl: string | undefined
  hostname: string
  port: number
}

/** Starts the server until the process is asked to stop. */
export async function listen({ databaseUrl: connectionString, hostname, port, ...options }: Options) {
  if (!connectionString) throw new Error('DATABASE_URL is not set.')
  const pool = createPool(connectionString)
  const database = createDatabase(pool)
  try {
    await database.check()
  } catch (error) {
    if (error instanceof UnsafeDatabaseRole) throw error
    // The database may come back; until then the app says that it cannot be reached.
    console.error('The database does not answer yet:', error instanceof Error ? error.message : error)
  }

  const app = createApp({ checkDatabase: database.highestMigration, database, ...options })
  const server = serve({ fetch: app.fetch, hostname, port }, (info) => {
    console.log(`Server listening on http://${hostname}:${info.port}`)
  })
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      server.close()
      void pool.end().finally(() => process.exit(0))
    })
  }
}
