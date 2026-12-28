import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import type { AccountSummary, TransactionPage } from '../../app/data/types.ts'
import { createTestApp, type TestApp, type Visitor } from './test-app.ts'

// The list of transactions and the figures over it. Who may see them is in access.test.ts.

let t: TestApp
let me: Visitor
let chequing: string
let savings: string
let peso: string
let food: string
let fun: string

beforeAll(async () => {
  t = await createTestApp()
})
afterAll(() => t?.drop())
beforeEach(async () => {
  me = await t.person('me')
  const account = (name: string, currency: string) => me.make('POST', 'accounts', { name, currency, openingBalance: '1000.00' })
  ;[chequing, savings, peso] = [await account('Chequing', 'CAD'), await account('Savings', 'CAD'), await account('Peso', 'PHP')]
  const category = (item: string) =>
    me.make('POST', 'categories', { code: `Outflow:${item}`, item, category: 'Living', kind: 'spending' })
  ;[food, fun] = [await category('Food'), await category('Fun')]
})

const add = (accountId: string, amount: string, more: { date?: string; description?: string; categoryId?: string | null } = {}) =>
  me.make('POST', 'transactions', {
    accountId,
    amount,
    date: '2030-06-10',
    description: 'Corner shop',
    categoryId: null,
    ...more,
  })
const list = (query = '') => me.get<TransactionPage>(`transactions${query}`)
const summary = (query = '') => me.get<AccountSummary>(`account-summary?month=2030-06${query}`)
const pair = async (one: string, other: string) =>
  expect((await me.request('PUT', `transactions/${one}/transfer`, { transactionId: other })).status).toBe(204)
const split = async (id: string, parts: object[]) =>
  expect((await me.request('PUT', `transactions/${id}/split`, { parts, version: await me.version(id) })).status).toBe(204)
const rows = (page: TransactionPage) => page.items.map((item) => [item.description, item.money.amount, item.balance])

describe('split payments in the list', () => {
  test('the parts stand together, with what the payment is as one bank line', async () => {
    const market = await add(chequing, '-100.00', { description: 'Market' })
    // Saved between the payment and its parts.
    await add(chequing, '-5.00', { description: 'Coffee' })
    await split(market, [
      { id: market, amount: '-60.00', categoryId: food },
      { amount: '-40.00', categoryId: fun },
    ])

    const page = await list()
    expect(rows(page)).toEqual([
      ['Coffee', '-5.00', '895.00'],
      ['Market', '-40.00', '900.00'],
      ['Market', '-60.00', '940.00'],
    ])
    const [coffee, ...parts] = page.items
    expect(coffee!.split).toBeUndefined()
    for (const part of parts) expect(part.split).toEqual({ amount: '-100.00', parts: 2, balance: '900.00' })
    // Two payments, three rows.
    expect([page.payments, page.total]).toEqual([2, 3])
    expect(page.days).toEqual([{ date: '2030-06-10', totals: [{ amount: '-105.00', currency: 'CAD' }] }])

    // Only the part that matches, which still says what the whole payment was.
    const found = await list(`?category=${fun}`)
    expect(found.items.map((item) => [item.money.amount, item.split])).toEqual([
      ['-40.00', { amount: '-100.00', parts: 2, balance: '900.00' }],
    ])
    expect(found.totals).toEqual([{ amount: '-40.00', currency: 'CAD' }])
    expect([found.payments, found.total]).toEqual([1, 1])
    // The day is of everything on it.
    expect(found.days).toEqual(page.days)
  })

  test('a page never ends between the parts, and the next one goes on after them', async () => {
    await add(chequing, '-1.00', { description: 'Older', date: '2030-06-01' })
    const market = await add(chequing, '-30.00', { description: 'Market', date: '2030-06-02' })
    await split(market, [
      { id: market, amount: '-10.00', categoryId: null },
      { amount: '-10.00', categoryId: null },
      { amount: '-10.00', categoryId: null },
    ])
    // With these, the first 100 rows would end after the first of the three parts.
    for (let i = 0; i < 99; i++) await add(chequing, '-1.00', { description: `Later ${i}`, date: '2030-06-20' })

    const first = await list()
    expect(first.items).toHaveLength(102)
    expect(first.items.slice(-3).map((item) => item.description)).toEqual(['Market', 'Market', 'Market'])
    const second = await list(`?cursor=${encodeURIComponent(first.nextCursor!)}`)
    expect(second.items.map((item) => item.description)).toEqual(['Older'])
    expect(second.nextCursor).toBeNull()
  })
})

describe('days and the figures of accounts', () => {
  test('with several accounts what only moved between them is left out, with one it counts', async () => {
    await add(chequing, '500.00', { date: '2030-05-03' })
    const out = await add(chequing, '-200.00')
    const into = await add(savings, '200.00')
    await add(chequing, '-10.00')
    await add(savings, '3.00')
    await add(peso, '-50.00')
    await pair(out, into)

    expect((await list()).days).toEqual([
      { date: '2030-06-10', totals: [{ amount: '-7.00', currency: 'CAD' }, { amount: '-50.00', currency: 'PHP' }] },
      { date: '2030-05-03', totals: [{ amount: '500.00', currency: 'CAD' }] },
    ])
    expect((await list(`?account=${chequing}`)).days[0]!.totals).toEqual([{ amount: '-210.00', currency: 'CAD' }])
    expect((await list('?currency=PHP')).days[0]!.totals).toEqual([{ amount: '-50.00', currency: 'PHP' }])

    const all = await summary()
    expect(all.balances).toEqual(
      expect.arrayContaining([
        { accountId: chequing, balance: '1290.00' },
        { accountId: savings, balance: '1203.00' },
        { accountId: peso, balance: '950.00' },
      ]),
    )
    expect(all.currencies).toEqual([
      { currency: 'CAD', balance: '2493.00', in: '3.00', out: '10.00', months: ['0.00', '0.00', '0.00', '0.00', '500.00', '-7.00'] },
      { currency: 'PHP', balance: '950.00', in: '0.00', out: '50.00', months: ['0.00', '0.00', '0.00', '0.00', '0.00', '-50.00'] },
    ])
    expect((await summary(`&account=${chequing}`)).currencies).toEqual([
      { currency: 'CAD', balance: '1290.00', in: '0.00', out: '210.00', months: ['0.00', '0.00', '0.00', '0.00', '500.00', '-210.00'] },
    ])
  })

  test('the year of the month that is asked for, and nothing after that month', async () => {
    await add(chequing, '-1.00', { date: '2029-12-31' })
    await add(chequing, '-2.00', { date: '2030-01-01' })
    await add(chequing, '-4.00', { date: '2030-07-01' })
    const { currencies } = await summary(`&account=${chequing}`)
    expect(currencies[0]).toMatchObject({ balance: '993.00', months: ['-2.00', '0.00', '0.00', '0.00', '0.00', '0.00'] })
  })

  test('a month and an account must be ones', async () => {
    expect((await me.request('GET', 'account-summary')).status).toBe(400)
    expect((await me.request('GET', 'account-summary?month=2030-13')).status).toBe(400)
    expect((await me.request('GET', 'account-summary?month=2030-06&account=x')).status).toBeGreaterThanOrEqual(400)
  })
})
