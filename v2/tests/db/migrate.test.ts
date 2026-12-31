import { cp, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Pool } from 'pg'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { createApp } from '../../server/app.ts'
import { migrate, migrationsDir } from '../../server/migrate.ts'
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

  test('drop the old notes, and what is in no account is still numbered after what was there', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ekakeibo-before-'))
    try {
      const before = (await readdir(migrationsDir)).filter((name) => name < '0494')
      for (const name of before) await cp(path.join(migrationsDir, name), path.join(dir, name))
      await migrate(pool, dir)

      const { rows: people } = await pool.query<{ id: string }>(
        `insert into ekakeibo.people (email, display_name) values ('owner@example.com', 'owner') returning id`,
      )
      const add = (description: string) =>
        pool.query(
          `insert into ekakeibo.loose_entries (owner_id, date, description, amount, currency) values ($1, '2030-01-01', $2, 1, 'CAD')`,
          [people[0]!.id, description],
        )
      await add('Before')

      expect(await migrate(pool)).toContain('0494_drop_notes.sql')
      const { rows } = await pool.query(
        `select to_regclass('ekakeibo.notes') as "table", to_regclass('ekakeibo.notes_seq_seq') as sequence`,
      )
      expect(rows).toEqual([{ table: null, sequence: null }])
      await add('After')
      const { rows: entries } = await pool.query('select description from ekakeibo.loose_entries order by seq')
      expect(entries).toEqual([{ description: 'Before' }, { description: 'After' }])
    } finally {
      await rm(dir, { recursive: true })
    }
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

  test('refuses a new file numbered below the highest applied one, and applies nothing', async () => {
    await writeFile(path.join(dir, '0003_third.sql'), 'create table third (id int);')
    await migrate(pool, dir)
    await writeFile(path.join(dir, '0002_second.sql'), 'create table second (id int);')
    await writeFile(path.join(dir, '0004_fourth.sql'), 'create table fourth (id int);')
    await expect(migrate(pool, dir)).rejects.toThrow(
      'Migration 0002_second.sql sorts below 0003_third.sql, the highest one already applied. Renumber it higher.',
    )
    const { rows } = await pool.query(`select to_regclass('second') as second, to_regclass('fourth') as fourth`)
    expect(rows[0]).toEqual({ second: null, fourth: null })
    const { rows: seen } = await pool.query<{ name: string }>('select name from public.schema_migrations order by name')
    expect(seen.map((row) => row.name)).toEqual(['0001_first.sql', '0003_third.sql'])
  })

  test('applies a new file numbered above the highest applied one', async () => {
    await writeFile(path.join(dir, '0003_third.sql'), 'create table third (id int);')
    await migrate(pool, dir)
    await writeFile(path.join(dir, '0004_fourth.sql'), 'create table fourth (id int);')
    expect(await migrate(pool, dir)).toEqual(['0004_fourth.sql'])
  })

  test('refuses a file name without a number', async () => {
    await writeFile(path.join(dir, 'second.sql'), 'select 1;')
    await expect(migrate(pool, dir)).rejects.toThrow('must be named like')
  })
})
