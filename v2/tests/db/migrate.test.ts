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

  test('make of every old note on an account a transaction tagged as a placeholder, and keep the note', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ekakeibo-before-'))
    try {
      const before = (await readdir(migrationsDir)).filter((name) => name < '0493')
      for (const name of before) await cp(path.join(migrationsDir, name), path.join(dir, name))
      await migrate(pool, dir)

      const one = async (text: string, values: unknown[] = []) => (await pool.query<{ id: string }>(text, values)).rows[0]!.id
      const person = (name: string) =>
        one('insert into ekakeibo.people (email, display_name) values ($1, $2) returning id', [`${name}@example.com`, name])
      const [owner, member] = [await person('owner'), await person('member')]
      const account = await one(
        `insert into ekakeibo.accounts (owner_id, name, currency, opening_balance) values ($1, 'Shared', 'CAD', 100) returning id`,
        [owner],
      )
      const category = await one(
        `insert into ekakeibo.categories (owner_id, code, item, category, kind) values ($1, 'X', 'Food', 'Living', 'spending') returning id`,
        [owner],
      )
      await pool.query(
        `insert into ekakeibo.transactions (owner_id, account_id, date, description, amount) values ($1, $2, '2030-01-01', 'Paid', -10)`,
        [owner, account],
      )
      // By the owner with a category, and by the member without.
      await pool.query(
        `insert into ekakeibo.notes (owner_id, author_id, account_id, category_id, date, description, amount, currency)
         values ($1, $1, $3, $4, '2030-01-02', 'By the owner', -3.50, 'CAD'), ($1, $2, $3, null, '2030-01-03', 'By the member', -1.25, 'CAD')`,
        [owner, member, account, category],
      )
      const { rows: notes } = await pool.query<{ id: string; created_at: Date }>('select * from ekakeibo.notes order by seq')

      expect(await migrate(pool)).toContain('0493_note_placeholders.sql')
      const { rows } = await pool.query(
        `select t.id, t.owner_id, t.author_id, t.account_id, t.category_id, t.date::text, t.description, t.amount::text,
           t.is_note, t.splits_to_adjust, t.split_id, t.created_at
         from ekakeibo.transactions t order by t.seq`,
      )
      const made = { account_id: account, owner_id: owner, is_note: true, splits_to_adjust: false, split_id: null }
      expect(rows).toMatchObject([
        { description: 'Paid', is_note: false, splits_to_adjust: false, author_id: null },
        { ...made, id: notes[0]!.id, author_id: null, category_id: category, date: '2030-01-02', description: 'By the owner', amount: '-3.50', created_at: notes[0]!.created_at },
        { ...made, id: notes[1]!.id, author_id: member, category_id: null, date: '2030-01-03', description: 'By the member', amount: '-1.25', created_at: notes[1]!.created_at },
      ])
      // They count in the balance from now on.
      const { rows: sum } = await pool.query(
        `select (a.opening_balance + sum(t.amount))::text as balance
         from ekakeibo.accounts a join ekakeibo.transactions t on t.account_id = a.id group by a.id`,
      )
      expect(sum).toEqual([{ balance: '85.25' }])
      // The notes are as they were, so the conversion can be undone.
      expect((await pool.query('select * from ekakeibo.notes order by seq')).rows).toEqual(notes)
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

  test('refuses a file name without a number', async () => {
    await writeFile(path.join(dir, 'second.sql'), 'select 1;')
    await expect(migrate(pool, dir)).rejects.toThrow('must be named like')
  })
})
