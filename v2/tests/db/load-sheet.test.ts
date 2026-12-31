import { execFile } from 'node:child_process'
import { rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { Pool } from 'pg'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest'
import { addAmounts } from '../../app/data/money.ts'
import { migrate } from '../../server/migrate.ts'
import { parseSettings, planLoad, type LoadPlan } from '../../scripts/sheet-load-plan.ts'
import { readSnapshot, type Snapshot } from '../../scripts/sheet-snapshot.ts'
import { writeMadeUpSnapshot } from '../made-up-snapshot.ts'
import { createThrowawayDatabase } from './throwaway-database.ts'

// "pnpm load:sheet" as the owner runs it, with the made-up snapshot, against a throwaway database.

const ME = 'alex@example.com'
const OTHER = 'odette@example.com'

/** What the made-up owner would write. Tokyo Wallet is in a currency V2 does not handle. */
const SETTINGS = JSON.stringify({
  accounts: {
    'Maple Chequing': { currency: 'CAD', openingBalance: '1250.00' },
    'Maple Savings': { currency: 'CAD' },
    'Manila Payroll': { currency: 'PHP', openingBalance: '-300.5', owner: 'Odette@Example.com' },
    'Dollar Card': { currency: 'USD' },
    'Tokyo Wallet': { currency: 'JPY' },
  },
  currency: 'CAD',
  incompleteDates: 'first-of-month',
})

let snapshotPath: string
let settingsPath: string
let snapshot: Snapshot
let plan: LoadPlan

beforeAll(async () => {
  snapshotPath = await writeMadeUpSnapshot()
  settingsPath = join(dirname(snapshotPath), 'settings.json')
  await writeFile(settingsPath, SETTINGS)
  snapshot = readSnapshot(snapshotPath)
  plan = planLoad(snapshot, parseSettings(SETTINGS))
})
afterAll(() => rm(dirname(snapshotPath), { recursive: true }))

let db: Awaited<ReturnType<typeof createThrowawayDatabase>>
let pool: Pool
beforeEach(async () => {
  db = await createThrowawayDatabase()
  pool = db.pool
  await migrate(pool)
  await pool.query(`insert into ekakeibo.people (email, display_name) values ($1, 'Alex'), ($2, 'Odette')`, [ME, OTHER])
})
afterEach(() => db?.drop())

/** Runs the command. The exit code is 0 when it went well. */
function run(...flags: string[]): Promise<{ code: number; out: string; err: string }> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ['scripts/load-sheet.ts', snapshotPath, '--settings', settingsPath, ...flags],
      { env: { ...process.env, DATABASE_URL: db.url } },
      (error, out, err) => resolve({ code: error ? Number(error.code ?? 1) : 0, out, err }),
    )
  })
}

const TABLES = ['accounts', 'categories', 'budgets', 'budget_months', 'transactions', 'loose_entries']

async function rowCounts(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  for (const table of TABLES) {
    counts[table] = (await pool.query<{ n: number }>(`select count(*)::int as n from ekakeibo.${table}`)).rows[0]!.n
  }
  return counts
}

const NOTHING = Object.fromEntries(TABLES.map((table) => [table, 0]))

test('the dry run writes nothing', async () => {
  const { code, out } = await run()
  expect(code).toBe(0)
  expect(out).toContain('Dry run: nothing was written.')
  expect(await rowCounts()).toEqual(NOTHING)
})

test('the load succeeds, the check passes, and the database holds what the snapshot does', async () => {
  const { code, out, err } = await run('--write', '--as', ME)
  expect(err).toBe('')
  expect(code).toBe(0)
  const check = out.split('\n').filter((line) => / (match|differ)$/.test(line))
  // Four tabs, two lines for each account, and one for each account and month.
  const months = new Set(plan.transactions.map(({ account, date }) => `${account} ${date.slice(0, 7)}`))
  expect(check).toHaveLength(4 + 2 * plan.accounts.length + months.size)
  expect(check.filter((line) => line.endsWith('differ'))).toEqual([])
  expect(out).toContain('Rows of Itemization: read 17, loaded 14, cannot place 3, in the database 14: match')
  expect(out).toContain('Total of Maple Chequing in 2030-01: snapshot 1665.63, database 1665.63: match')
  expect(out).toContain('Everything matches. The load is written.')
  expect(out).toContain('Not carried over: past budget history')
  expect(out).toContain('formulas of the sheet')

  // Counts. Odette gets the two categories that the rows of her account use, beside the six of Alex.
  expect(await rowCounts()).toEqual({
    accounts: plan.accounts.length,
    categories: plan.categories.length + 2,
    budgets: plan.budgets.length,
    budget_months: plan.budgets.length,
    transactions: plan.transactions.length,
    loose_entries: plan.notes.length,
  })
  expect(plan.transactions.length + plan.unplaced.filter(({ tab }) => tab === 'Itemization').length).toBe(snapshot.itemization.length)

  // Totals per account and month, added up here from the plan.
  const { rows: totals } = await pool.query<{ key: string; total: string }>(
    `select a.name || ' ' || to_char(t.date, 'YYYY-MM') as key, sum(t.amount)::text as total
     from ekakeibo.transactions t join ekakeibo.accounts a on a.id = t.account_id group by 1`,
  )
  const expected = new Map<string, string>()
  for (const { account, date, amount } of plan.transactions) {
    const key = `${account} ${date.slice(0, 7)}`
    expected.set(key, addAmounts(expected.get(key) ?? '0', amount))
  }
  expect(new Map(totals.map(({ key, total }) => [key, Number(total)]))).toEqual(new Map([...expected].map(([key, total]) => [key, Number(total)])))

  // Owners and opening balances.
  const { rows: accounts } = await pool.query<{ name: string; owner: string; currency: string; opening: string }>(
    `select a.name, p.email as owner, a.currency, a.opening_balance::text as opening
     from ekakeibo.accounts a join ekakeibo.people p on p.id = a.owner_id order by a.name`,
  )
  expect(accounts).toEqual([
    { name: 'Dollar Card', owner: ME, currency: 'USD', opening: '0' },
    { name: 'Manila Payroll', owner: OTHER, currency: 'PHP', opening: '-300.5' },
    { name: 'Maple Chequing', owner: ME, currency: 'CAD', opening: '1250.00' },
    { name: 'Maple Savings', owner: ME, currency: 'CAD', opening: '0' },
  ])

  // The order of the sheet is the order within the database, and every row kept its category.
  const { rows: loaded } = await pool.query<{ description: string; code: string | null }>(
    `select t.description, c.code from ekakeibo.transactions t left join ekakeibo.categories c on c.id = t.category_id order by t.seq`,
  )
  expect(loaded).toEqual(plan.transactions.map(({ description, code }) => ({ description, code })))
  const { rows: notes } = await pool.query<{ description: string; owner: string }>(
    `select e.description, p.email as owner from ekakeibo.loose_entries e join ekakeibo.people p on p.id = e.owner_id order by e.seq`,
  )
  expect(notes).toEqual(plan.notes.map(({ description }) => ({ description, owner: ME })))
})

test('the row in a fourth currency is reported and not loaded', async () => {
  const { out } = await run('--write', '--as', ME)
  expect(out).toMatch(/Itemization row 16: account "Tokyo Wallet" is in JPY, which v2 does not handle/)
  const { rows } = await pool.query(
    `select from ekakeibo.transactions where description = 'Ramen Counter' union all select from ekakeibo.accounts where name = 'Tokyo Wallet'`,
  )
  expect(rows).toEqual([])
})

test('a second run is refused, and runs with the flag', async () => {
  expect((await run('--write', '--as', ME)).code).toBe(0)
  const before = await rowCounts()

  const refused = await run('--write', '--as', ME)
  expect(refused.code).not.toBe(0)
  expect(refused.err).toContain('The load did not start: nothing was written.')
  expect(refused.err).toContain('The database already holds transactions. To load beside them, add --into-existing.')
  expect(await rowCounts()).toEqual(before)

  const again = await run('--write', '--as', ME, '--into-existing')
  expect(again.err).toBe('')
  expect(again.code).toBe(0)
  expect(again.out).toContain('Everything matches. The load is written.')
  // New accounts with their rows; the categories and budgets that were there are used again.
  expect(await rowCounts()).toEqual({
    ...before,
    accounts: before.accounts! * 2,
    transactions: before.transactions! * 2,
    loose_entries: before.loose_entries! * 2,
  })
})

test('a person who is not in the database stops the load with a plain message', async () => {
  const stranger = await run('--write', '--as', 'nobody@example.com')
  expect(stranger.code).not.toBe(0)
  expect(stranger.err).toContain('Nobody with the address nobody@example.com is in the database.')
  expect(stranger.err).not.toContain('    at ')

  await pool.query('delete from ekakeibo.people where email = $1', [OTHER])
  const missing = await run('--write', '--as', ME)
  expect(missing.code).not.toBe(0)
  expect(missing.err).toContain(`The settings give an account to ${OTHER}, but nobody with that address is in the database.`)

  expect((await run('--write')).err).toContain('--as <your email>')
  expect(await rowCounts()).toEqual(NOTHING)
})

test('a failure in the middle of the load leaves no rows', async () => {
  // The notes are written last: by then everything else is in.
  await pool.query(`
    create function ekakeibo.fail() returns trigger language plpgsql as $$ begin raise exception 'forced failure'; end $$;
    create trigger fail before insert on ekakeibo.loose_entries for each row execute function ekakeibo.fail()`)
  const { code, err } = await run('--write', '--as', ME)
  expect(code).not.toBe(0)
  expect(err).toContain('The load failed and was undone: nothing was written.')
  expect(err).toContain('forced failure')
  expect(await rowCounts()).toEqual(NOTHING)
})

test('a difference found by the check undoes the load', async () => {
  await pool.query(`
    create function ekakeibo.one_more() returns trigger language plpgsql as $$ begin
      if new.description = 'Corner Market' then new.amount := new.amount + 0.01; end if;
      return new;
    end $$;
    create trigger one_more before insert on ekakeibo.transactions for each row execute function ekakeibo.one_more()`)
  const { code, out } = await run('--write', '--as', ME)
  expect(code).not.toBe(0)
  expect(out).toContain('Total of Maple Chequing: snapshot 2803.29, database 2803.30: differ')
  expect(out).toContain('Total of Maple Chequing in 2030-01: snapshot 1665.63, database 1665.64: differ')
  expect(out).toContain('Total of Maple Chequing in 2030-02: snapshot -1462.34, database -1462.34: match')
  expect(out).toContain('Something differs. The load was undone: nothing was written.')
  expect(await rowCounts()).toEqual(NOTHING)
})
