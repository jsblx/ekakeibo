import { copyFile, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { addMonths } from '../../app/data/dates.ts'
import type { BudgetMonths } from '../../app/data/types.ts'
import { addMadeUpBooks, OWNER } from '../../scripts/made-up-books.ts'
import { migrate, migrationsDir } from '../../server/migrate.ts'
import { createTestApp, randomAddress, Visitor, type TestApp } from './test-app.ts'
import { createThrowawayDatabase } from './throwaway-database.ts'

// The budget of each month is kept, whatever happens to the budget later. The month of a change is
// the real one of today, so the tests move what was kept into the past instead of the clock.

const MIGRATION = '0447_budget_months.sql'

/** The day in UTC, moved by so many days. */
const day = (by = 0) => new Date(Date.now() + by * 86_400_000).toISOString().slice(0, 10)
const NOW = day().slice(0, 7)
const ago = (months: number) => addMonths(NOW, -months)

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(() => t?.drop())

describe('the budget of each month', () => {
  let me: Visitor
  let cad: string
  let php: string
  let food: string

  beforeEach(async () => {
    me = await t.person('me')
    cad = await me.make('POST', 'accounts', { name: 'Chequing', currency: 'CAD' })
    php = await me.make('POST', 'accounts', { name: 'Peso', currency: 'PHP' })
    food = await category('Food')
  })

  const category = (item: string, kind = 'spending') =>
    me.make('POST', 'categories', { code: item, item, category: 'Living', kind })
  const budget = (categoryId: string, amount: string, period = 'monthly', currency = 'CAD') =>
    me.make('POST', 'budgets', { categoryId, currency, amount, period })
  const change = (id: string, amount: string, period = 'monthly') =>
    me.make('PATCH', `budgets/${id}`, { amount, period })
  const spend = (date: string, amount: string, categoryId: string | null = food, accountId = cad) =>
    me.make('POST', 'transactions', { accountId, categoryId, date, description: 'Shop', amount })
  const months = (from: string, until: string) => me.get<BudgetMonths[]>(`budgets/months?from=${from}&until=${until}`)
  /** The budgets in CAD of the last months, this one included. */
  const planned = async (count: number) =>
    (await months(ago(count - 1), NOW)).find(({ currency }) => currency === 'CAD')?.months.map((month) => month.budget)
  /** As if everything kept so far had happened so many months earlier. */
  const letPass = (count: number) =>
    t.owner.query(
      `update ekakeibo.budget_months set month = (month - make_interval(months => $2))::date where owner_id = $1`,
      [me.id, count],
    )

  test('a change counts from its month on, and the months before keep theirs', async () => {
    const id = await budget(food, '300.00')
    await letPass(3)
    await change(id, '350.00')
    expect(await planned(5)).toEqual([null, '300.00', '300.00', '300.00', '350.00'])
    // Another change in the same month: the month has one budget, the last one.
    await change(id, '375.50')
    expect(await planned(5)).toEqual([null, '300.00', '300.00', '300.00', '375.50'])
    await letPass(1)
    await change(id, '100.00')
    expect(await planned(6)).toEqual([null, '300.00', '300.00', '300.00', '375.50', '100.00'])
  })

  test('a deleted budget ends, and keeps its past', async () => {
    const id = await budget(food, '300.00')
    await letPass(2)
    await me.make('DELETE', `budgets/${id}`)
    expect(await planned(3)).toEqual(['300.00', '300.00', '0.00'])
    // A new one for the same category does not fill the gap.
    await letPass(1)
    await budget(food, '80.00')
    expect(await planned(4)).toEqual(['300.00', '300.00', '0.00', '80.00'])
  })

  test('a deleted category keeps the past of its budget, and its spending', async () => {
    await budget(food, '300.00')
    await letPass(1)
    await spend(`${ago(1)}-05`, '-20.00')
    await me.make('DELETE', `categories/${food}`)
    expect(await months(ago(1), NOW)).toEqual([
      {
        currency: 'CAD',
        months: [
          { month: ago(1), spent: '20.00', budget: '300.00' },
          { month: NOW, spent: '0.00', budget: '0.00' },
        ],
      },
    ])
  })

  test('a budget that was made and deleted in one month leaves nothing', async () => {
    await me.make('DELETE', `budgets/${await budget(food, '300.00')}`)
    expect(await months(ago(1), NOW)).toEqual([])
  })

  test('yearly budgets count with a twelfth, rounded once for all of them', async () => {
    await budget(food, '100.00', 'yearly')
    await budget(await category('Gifts'), '100.00', 'yearly')
    await budget(await category('Rent'), '1000.00')
    // 8.333… twice is 16.67 and not 16.66.
    expect(await planned(1)).toEqual(['1016.67'])
    await letPass(1)
    const { rows } = await t.owner.query<{ id: string }>('select id from ekakeibo.budgets where category_id = $1', [food])
    await change(rows[0]!.id, '10.00', 'monthly')
    expect(await planned(2)).toEqual(['1016.67', '1018.33'])
  })

  test('each currency stays apart, and only spending and its budgets count', async () => {
    const salary = await category('Salary', 'income')
    await budget(food, '300.00')
    await budget(food, '4000.00', 'monthly', 'PHP')
    await budget(salary, '5000.00')
    await spend('2030-05-31', '-1.00')
    await spend('2030-06-01', '-10.10')
    await spend('2030-06-30', '-0.20')
    await spend('2030-06-30', '3.00')
    await spend('2030-06-30', '-7', null)
    await spend('2030-06-30', '50.00', null)
    await spend('2030-06-30', '900.00', salary)
    await spend('2030-07-01', '-2.00')
    await spend('2030-06-10', '-1500.00', food, php)
    // Only moved from one account to the other.
    const [out, back] = [await spend('2030-06-11', '-40.00', null), await spend('2030-06-11', '1600.00', null, php)]
    await me.make('PUT', `transactions/${out}/transfer`, { transactionId: back })
    expect(await months('2030-06', '2030-06')).toEqual([
      { currency: 'CAD', months: [{ month: '2030-06', spent: '14.30', budget: '300.00' }] },
      { currency: 'PHP', months: [{ month: '2030-06', spent: '1500.00', budget: '4000.00' }] },
    ])
  })

  test('without any budget, what was spent is still there', async () => {
    await spend('2030-06-01', '-10.10')
    expect(await months('2030-05', '2030-06')).toEqual([
      {
        currency: 'CAD',
        months: [
          { month: '2030-05', spent: '0.00', budget: null },
          { month: '2030-06', spent: '10.10', budget: null },
        ],
      },
    ])
  })

  test('a category that turns out to be income takes the past of its budget along', async () => {
    await budget(food, '300.00')
    await budget(await category('Rent'), '1000.00')
    await letPass(1)
    await me.make('PATCH', `categories/${food}`, { code: 'Food', item: 'Food', category: 'Living', kind: 'income' })
    expect(await planned(2)).toEqual(['1000.00', '1000.00'])
  })

  test('a deleted budget goes along when its category turns out to be income, or spending again', async () => {
    const salary = await category('Salary')
    const setKind = (kind: string) =>
      me.make('PATCH', `categories/${salary}`, { code: 'Salary', item: 'Salary', category: 'Living', kind })
    const old = await budget(salary, '5000.00')
    await budget(food, '300.00')
    await letPass(2)
    await spend(`${ago(2)}-05`, '-20.00')
    await spend(`${ago(2)}-05`, '-7.00', salary)
    await me.make('DELETE', `budgets/${old}`)
    await letPass(1)
    const before = await months(ago(3), NOW)
    const without = [
      { month: ago(3), spent: '0.00', budget: '300.00' },
      { month: ago(2), spent: '20.00', budget: '300.00' },
      { month: ago(1), spent: '0.00', budget: '300.00' },
      { month: NOW, spent: '0.00', budget: '300.00' },
    ]
    await setKind('income')
    expect(await months(ago(3), NOW)).toEqual([{ currency: 'CAD', months: without }])
    // Made again, now as income: neither the old one nor the new one is a budget for spending.
    await budget(salary, '5200.00')
    expect(await months(ago(3), NOW)).toEqual([{ currency: 'CAD', months: without }])
    // Nothing is lost: set back, the old one counts again in its own months, and only there.
    await setKind('spending')
    expect(await planned(4)).toEqual(['5300.00', '5300.00', '300.00', '5500.00'])
    expect((await months(ago(3), ago(1)))[0]!.months).toEqual(before[0]!.months.slice(0, 3))
  })

  test('the month is the one where the person is, at most a day away from UTC', async () => {
    const keptIn = async (today: string | undefined) => {
      const response = await me.request(
        'PATCH',
        `budgets/${id}`,
        { amount: '1.00', period: 'monthly' },
        today ? { 'X-Today': today } : {},
      )
      expect(response.status).toBe(204)
      const { rows } = await t.owner.query<{ month: string }>(
        `select to_char(max(month), 'YYYY-MM') as month from ekakeibo.budget_months where budget_id = $1`,
        [id],
      )
      return rows[0]!.month
    }
    const id = await budget(food, '300.00')
    await letPass(6)
    expect(await keptIn(day(1))).toBe(day(1).slice(0, 7))
    // A device behind the last one: the later month may not win over this change.
    expect(await keptIn(day(-1))).toBe(day(-1).slice(0, 7))
    // Neither a wrong clock nor a made-up day reaches further into the past or the future.
    expect(await keptIn('2001-01-01')).toBe(day(-1).slice(0, 7))
    expect(await keptIn('2199-01-01')).toBe(day(1).slice(0, 7))
    expect(await keptIn(undefined)).toBe(NOW)
    expect((await planned(7))!.slice(0, 5)).toEqual(Array(5).fill('300.00'))
    for (const wrong of ['x', '0000-01-01', '2030-02-30']) {
      const response = await me.request('DELETE', `budgets/${id}`, undefined, { 'X-Today': wrong })
      expect([response.status, await response.json()], wrong).toEqual([400, { error: 'invalid_date' }])
    }
  })

  test('refuses months that are none, the wrong way round or too many', async () => {
    for (const query of ['', '?from=2030-01', '?from=2030-13&until=2031-01', '?from=2030-02&until=2030-01', '?from=2020-01&until=2030-01']) {
      expect((await me.request('GET', `budgets/months${query}`)).status, query).toBe(400)
    }
    expect((await me.request('GET', 'budgets/months?from=2020-02&until=2030-01')).status).toBe(200)
  })

  test('a person can be deleted with everything', async () => {
    await budget(food, '300.00')
    await letPass(1)
    await t.owner.query('delete from ekakeibo.people where id = $1', [me.id])
    const { rows } = await t.owner.query('select 1 from ekakeibo.budget_months where owner_id = $1', [me.id])
    expect(rows).toEqual([])
  })
})

test('the made-up books have budgets that were raised, also after they are replaced', async () => {
  const seeded = await createTestApp()
  try {
    const today = '2030-03-15'
    await addMadeUpBooks(seeded.owner, { today })
    await addMadeUpBooks(seeded.owner, { today, replace: true })
    // Each knows its category, so that a change of its kind finds it.
    const { rows } = await seeded.owner.query(
      `select from ekakeibo.budget_months h left join ekakeibo.budgets b on b.id = h.budget_id
       where h.category_id is distinct from b.category_id`,
    )
    expect(rows).toEqual([])
    const alex = new Visitor(seeded.app)
    await alex.signIn(OWNER, { headers: { 'X-Forwarded-For': randomAddress() } })
    const found = await alex.get<BudgetMonths[]>('budgets/months?from=2025-03&until=2030-03')
    expect(found.map(({ currency }) => currency)).toEqual(['CAD', 'PHP', 'USD'])
    const cad = new Map(found[0]!.months.map(({ month, budget }) => [month, budget]))
    // The books begin in April 2025. Raised in July and October 2029.
    expect(['2025-03', '2025-04', '2029-06', '2029-07', '2029-09', '2029-10', '2030-03'].map((month) => cad.get(month))).toEqual([
      null,
      ...['3211.73', '3211.73'],
      ...['3310.03', '3310.03'],
      ...['3408.33', '3408.33'],
    ])
  } finally {
    await seeded.drop()
  }
})

test('the migration keeps the budgets that are there from this month on', async () => {
  const { pool, drop } = await createThrowawayDatabase()
  const dir = await mkdtemp(path.join(tmpdir(), 'ekakeibo-migrations-'))
  try {
    for (const name of await readdir(migrationsDir)) {
      if (name !== MIGRATION) await copyFile(path.join(migrationsDir, name), path.join(dir, name))
    }
    await migrate(pool, dir)
    await pool.query(`
      with person as (
        insert into ekakeibo.people (email, display_name) values ('alex@example.com', 'alex') returning id
      ), category as (
        insert into ekakeibo.categories (owner_id, code, item, category, kind)
        select id, 'Food', 'Food', 'Living', 'spending' from person returning id, owner_id
      )
      insert into ekakeibo.budgets (owner_id, category_id, currency, amount, period, created_at)
      select owner_id, id, 'CAD', 1200.00, 'yearly', '2020-01-01' from category`)
    // Also where another new migration was applied first.
    expect(await migrate(pool)).toEqual([MIGRATION])
    const { rows } = await pool.query(
      `select b.id = h.budget_id and b.category_id = h.category_id as same, to_char(h.month, 'YYYY-MM') as month, h.kind, h.currency, h.amount::text, h.period
       from ekakeibo.budget_months h cross join ekakeibo.budgets b`,
    )
    expect(rows).toEqual([
      { same: true, month: NOW, kind: 'spending', currency: 'CAD', amount: '1200.00', period: 'yearly' },
    ])
  } finally {
    await rm(dir, { recursive: true })
    await drop()
  }
})
