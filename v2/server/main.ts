import { existsSync } from 'node:fs'
import path from 'node:path'
import { serve } from '@hono/node-server'
import { createApp } from './app.ts'
import { createPool } from './database.ts'

const connectionString = process.env.DATABASE_URL
if (!connectionString) throw new Error('DATABASE_URL is not set.')

const apiOnly = process.argv.includes('--api-only')
const clientDir = path.resolve(import.meta.dirname, '../build/client')
if (!apiOnly && !existsSync(path.join(clientDir, 'index.html'))) {
  throw new Error('No built app found. Run "pnpm build" first.')
}

const pool = createPool(connectionString)
const app = createApp({
  checkDatabase: async () => {
    await pool.query('select 1')
  },
  clientDir: apiOnly ? undefined : clientDir,
})

// Only this computer can connect unless HOST says otherwise.
const hostname = process.env.HOST ?? '127.0.0.1'
const server = serve({ fetch: app.fetch, hostname, port: Number(process.env.PORT ?? 4273) }, (info) => {
  console.log(`Server listening on http://${hostname}:${info.port}`)
})

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close()
    void pool.end().finally(() => process.exit(0))
  })
}
