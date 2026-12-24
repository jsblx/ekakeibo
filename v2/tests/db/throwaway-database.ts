import { randomBytes } from 'node:crypto'
import type { Pool } from 'pg'
import { settings } from '../../scripts/local-settings.ts'
import { createPool } from '../../server/database.ts'

/** Creates an empty database for one test file. It never touches the data of an existing one. */
export async function createThrowawayDatabase(): Promise<{
  /** Connects as the owner of everything. */
  pool: Pool
  url: string
  drop: () => Promise<void>
}> {
  const url = new URL(process.env.TEST_DATABASE_URL ?? settings.databaseUrl)
  const name = `ekakeibo_test_${randomBytes(6).toString('hex')}`
  const admin = createPool(url.href)
  try {
    await admin.query(`create database ${name}`)
  } catch (error) {
    await admin.end()
    throw new Error('The database tests need a PostgreSQL: start "pnpm dev" or set TEST_DATABASE_URL.', {
      cause: error,
    })
  }
  url.pathname = `/${name}`
  const pool = createPool(url.href)
  return {
    pool,
    url: url.href,
    drop: async () => {
      await pool.end()
      await admin.query(`drop database ${name}`)
      await admin.end()
    },
  }
}
