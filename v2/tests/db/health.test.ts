import { randomBytes } from 'node:crypto'
import { readdir } from 'node:fs/promises'
import type { Pool } from 'pg'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import { settings } from '../../scripts/local-settings.ts'
import { createApp } from '../../server/app.ts'
import { createDatabase, createPool } from '../../server/database.ts'
import { migrate, migrationsDir } from '../../server/migrate.ts'
import { createThrowawayDatabase } from './throwaway-database.ts'

// The health answer names the highest applied migration, asked as the server does: with a login
// role that is only a member of ekakeibo_server and may not read the table of migrations.

const serverRole = `ekakeibo_test_app_${randomBytes(6).toString('hex')}`

let owner: Pool
let server: Pool
let drop: () => Promise<void>

beforeAll(async () => {
  let url: string
  ;({ pool: owner, url, drop } = await createThrowawayDatabase())
  await migrate(owner)
  await owner.query(`create role ${serverRole} login password 'app' in role ekakeibo_server`)
  const asServer = new URL(url)
  asServer.username = serverRole
  asServer.password = 'app'
  server = createPool(asServer.href)
})

afterAll(async () => {
  await server?.end()
  await drop?.()
  // Roles belong to the whole PostgreSQL server, not to the dropped database.
  const admin = createPool(process.env.TEST_DATABASE_URL ?? settings.databaseUrl)
  await admin.query(`drop role if exists ${serverRole}`)
  await admin.end()
})

test('the health answer names the highest migration file and the commit, and nothing else', async () => {
  const highest = (await readdir(migrationsDir)).filter((name) => name.endsWith('.sql')).sort().at(-1)!
  const response = await createApp({ checkDatabase: createDatabase(server).highestMigration }).request('/api/health')
  expect(response.status).toBe(200)
  expect(response.headers.get('Cache-Control')).toBe('no-store')
  expect(await response.json()).toEqual({ server: 'ok', database: 'ok', commit: 'dev', migration: highest.slice(0, 4) })
})

test('the server role still cannot read the table of migrations, and nobody else may ask the function', async () => {
  await expect(server.query('select * from public.schema_migrations')).rejects.toThrow('permission denied')
  const asked = await server.query<{ name: string }>('select ekakeibo.highest_migration() as name')
  expect(asked.rows[0]!.name).toMatch(/^\d{4}_.+\.sql$/)
  const { rows } = await owner.query(
    `select has_function_privilege('public', 'ekakeibo.highest_migration()', 'execute') as open`,
  )
  expect(rows).toEqual([{ open: false }])
})

test('without a database the answer is 503 with no migration', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const gone = createPool('postgres://nobody:nothing@127.0.0.1:1/none')
  const response = await createApp({ checkDatabase: createDatabase(gone).highestMigration }).request('/api/health')
  expect(response.status).toBe(503)
  expect(await response.json()).toEqual({ server: 'ok', database: 'unreachable', commit: 'dev', migration: null })
  expect(log).toHaveBeenCalled()
  log.mockRestore()
  await gone.end()
})
