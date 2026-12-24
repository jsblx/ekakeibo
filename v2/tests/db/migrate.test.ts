import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Pool } from 'pg'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { createApp } from '../../server/app.ts'
import { migrate } from '../../server/migrate.ts'
import { createThrowawayDatabase } from './throwaway-database.ts'

let pool: Pool
let drop: (() => Promise<void>) | undefined

beforeEach(async () => {
  ;({ pool, drop } = await createThrowawayDatabase())
})
afterEach(async () => {
  await drop?.()
  drop = undefined
})

test('the health check works with a real database', async () => {
  const checkDatabase = async () => {
    await pool.query('select 1')
  }
  const response = await createApp({ checkDatabase }).request('/api/health')
  expect(response.status).toBe(200)
})

describe('the migrations of this repository', () => {
  test('apply to an empty database, and only once', async () => {
    expect(await migrate(pool)).toContain('0001_create_app_schema.sql')
    expect(await migrate(pool)).toEqual([])
  })

  test('are safe when two servers start at the same time', async () => {
    const results = await Promise.all([migrate(pool), migrate(pool)])
    expect(results.filter((applied) => applied.length > 0)).toHaveLength(1)
  })

  test('keep other database users out of the app schema', async () => {
    await migrate(pool)
    const { rows } = await pool.query<{ allowed: boolean }>(
      `select has_schema_privilege('pg_monitor', 'ekakeibo', 'usage') as allowed`,
    )
    expect(rows[0]?.allowed).toBe(false)
  })
})

describe('the migration runner', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'ekakeibo-migrations-'))
    await writeFile(path.join(dir, '0001_first.sql'), 'create table first (id int);')
  })
  afterEach(() => rm(dir, { recursive: true }))

  test('undoes a failing file completely and keeps the ones before it', async () => {
    await writeFile(path.join(dir, '0002_broken.sql'), 'create table second (id int); select nonsense;')
    await expect(migrate(pool, dir)).rejects.toThrow('0002_broken.sql failed')
    const { rows } = await pool.query(`select to_regclass('first') is not null as first, to_regclass('second') as second`)
    expect(rows[0]).toEqual({ first: true, second: null })
  })

  test('refuses a file that changed after it was applied', async () => {
    await migrate(pool, dir)
    await writeFile(path.join(dir, '0001_first.sql'), 'create table first (id bigint);')
    await expect(migrate(pool, dir)).rejects.toThrow('changed after it was applied')
  })

  test('refuses a database that knows a missing file', async () => {
    await migrate(pool, dir)
    await rm(path.join(dir, '0001_first.sql'))
    await expect(migrate(pool, dir)).rejects.toThrow('its file is missing')
  })

  test('refuses a file name without a number', async () => {
    await writeFile(path.join(dir, 'second.sql'), 'select 1;')
    await expect(migrate(pool, dir)).rejects.toThrow('must be named like')
  })
})
