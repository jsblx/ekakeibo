import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import type { Reports } from '../../app/data/report-types.ts'
import type { Split } from '../../app/data/transfer-types.ts'
import type { AccountSummary, TransactionPage } from '../../app/data/types.ts'
import { addOldNote, createTestApp, join, type TestApp, type Visitor } from './test-app.ts'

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

  test('for the owner, each part has all parts of its payment with it, also in a filtered list', async () => {
    const market = await add(chequing, '-100.00', { description: 'Market' })
    await split(market, [
      { id: market, amount: '-60.00', categoryId: null },
      { amount: '-40.00', categoryId: fun, note: 'Kite' },
    ])
    await pair(market, await add(savings, '60.00'))
    const { parts } = await me.get<Split>(`transactions/${market}/split`)
    expect(parts).toMatchObject([
      { id: market, amount: '-60.00', isTransfer: true, transfer: '2030-06-10|Savings|60.00' },
      { amount: '-40.00', categoryId: fun, note: 'Kite', isTransfer: false },
    ])
    for (const query of ['', `?category=${fun}`, '?search=kite']) {
      const found = (await list(query)).items.filter((item) => item.splitId)
      expect(found.length).toBe(query ? 1 : 2)
      for (const item of found) expect(item.allParts).toEqual(parts)
    }
    expect((await list()).items.filter((item) => !item.splitId && item.allParts)).toEqual([])

    // Whom the account is shared with gets the parts as rows of the list, and nothing more.
    const member = await t.person('member')
    const group = await me.make('POST', 'groups', { name: 'Home' })
    await join(me, group, member)
    await me.make('PUT', `accounts/${chequing}/shares/${group}/${member.id}`)
    const { items } = await member.get<TransactionPage>('transactions')
    expect(items).toHaveLength(2)
    for (const item of items) expect(item).not.toHaveProperty('allParts')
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

describe('old notes on an account', () => {
  const note = (more: Partial<Parameters<typeof addOldNote>[1]> = {}) =>
    addOldNote(t.owner, {
      accountId: chequing,
      categoryId: food,
      date: '2030-06-10',
      description: 'Ask about this',
      amount: '-3.00',
      currency: 'CAD',
      ...more,
    })
  /** Every page to the end, each as what it has of both. */
  async function allPages(query = '') {
    const pages: TransactionPage[] = []
    let cursor: string | null = null
    do {
      const page: TransactionPage = await list(`?${query}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
      pages.push(page)
      cursor = page.nextCursor
    } while (cursor)
    return pages
  }

  test('come with the transactions, and count in no sum, balance or number', async () => {
    await add(chequing, '-5.00', { categoryId: food })
    const before = [await list(), await summary()]
    const id = await note()
    const page = await list()
    expect(page.notes).toEqual([
      {
        id,
        date: '2030-06-10',
        description: 'Ask about this',
        item: 'Food',
        money: { amount: '-3.00', currency: 'CAD' },
        accountId: chequing,
        accountName: 'Chequing',
        authorName: null,
        canDelete: true,
      },
    ])
    expect([{ ...page, notes: [], noteCount: 0 }, await summary()]).toEqual(before)
  })

  test('follow the search and every filter of the list', async () => {
    await note()
    await note({ accountId: peso, currency: 'PHP', categoryId: null, date: '2030-05-31', description: 'Whose is it?' })
    const found = async (query: string) => {
      const { notes, noteCount } = await list(query)
      expect(noteCount).toBe(notes.length)
      return notes.map(({ description }) => description)
    }
    expect(await found('')).toEqual(['Ask about this', 'Whose is it?'])
    expect(await found('?search=WHOSE')).toEqual(['Whose is it?'])
    expect(await found(`?account=${chequing}`)).toEqual(['Ask about this'])
    expect(await found(`?account=${savings}`)).toEqual([])
    expect(await found('?currency=PHP')).toEqual(['Whose is it?'])
    expect(await found('?month=2030-05')).toEqual(['Whose is it?'])
    expect(await found(`?category=${food}`)).toEqual(['Ask about this'])
    expect(await found('?category=none')).toEqual(['Whose is it?'])
  })

  test('are each on exactly one page, wherever a page ends', async () => {
    // Days with several of both, days with one kind alone, and more notes in a row than a page holds.
    await t.owner.query(
      `insert into ekakeibo.transactions (owner_id, account_id, date, description, amount)
       select $1, $2, date '2030-01-01' + n / 7, 'Row ' || n, -1 from generate_series(1, 230) n where n / 7 % 5 <> 0`,
      [me.id, chequing],
    )
    await t.owner.query(
      `insert into ekakeibo.notes (author_id, owner_id, account_id, date, description, amount, currency)
       select $1, $1, $2, d, 'Note ' || n, -1, 'CAD' from (
         select n, date '2030-01-01' + n / 5 as d from generate_series(1, 170) n where n / 5 % 3 <> 0
         union all select n, date '2029-06-01' from generate_series(1000, 1219) n
       ) x`,
      [me.id, chequing],
    )
    const pages = await allPages()
    const items = pages.flatMap((page) => page.items)
    const notes = pages.flatMap((page) => page.notes)
    expect(new Set(items.map(({ id }) => id)).size).toBe(items.length)
    expect(new Set(notes.map(({ id }) => id)).size).toBe(notes.length)
    expect([items.length, notes.length]).toEqual([pages[0]!.total, pages[0]!.noteCount])
    expect(notes.length).toBeGreaterThan(320)
    for (const page of pages) expect(page.items.length + page.notes.length).toBeLessThanOrEqual(100)
    // No page has anything newer than the page before had last.
    const days = pages.map((page) => [...page.items, ...page.notes].map(({ date }) => date).sort())
    for (let i = 1; i < days.length; i++) expect(days[i]!.at(-1)! <= days[i - 1]![0]!).toBe(true)
    // Within a day, notes come after its transactions.
    for (const [i, page] of pages.entries()) {
      for (const { date } of page.notes) {
        expect(pages.slice(i + 1).some((later) => later.items.some((item) => item.date === date))).toBe(false)
      }
    }
  })

  test('a cursor that is none is refused', async () => {
    for (const cursor of ['2030-02-30|note|1', '2030-02-01|note|x', '2030-02-01|other|1']) {
      expect((await me.request('GET', `transactions?cursor=${encodeURIComponent(cursor)}`)).status, cursor).toBe(400)
    }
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
      { currency: 'CAD', balance: '2493.00', in: '3.00', out: '10.00', months: ['0.00', '0.00', '0.00', '0.00', '500.00', '-7.00'], cash: { before: '2000.00', months: ['2000.00', '2000.00', '2000.00', '2000.00', '2500.00', '2493.00'] } },
      { currency: 'PHP', balance: '950.00', in: '0.00', out: '50.00', months: ['0.00', '0.00', '0.00', '0.00', '0.00', '-50.00'], cash: { before: '1000.00', months: ['1000.00', '1000.00', '1000.00', '1000.00', '1000.00', '950.00'] } },
    ])
    expect((await summary(`&account=${chequing}`)).currencies).toEqual([
      { currency: 'CAD', balance: '1290.00', in: '0.00', out: '210.00', months: ['0.00', '0.00', '0.00', '0.00', '500.00', '-210.00'], cash: { before: '1000.00', months: ['1000.00', '1000.00', '1000.00', '1000.00', '1500.00', '1290.00'] } },
    ])
  })

  test('the year of the month that is asked for, and nothing after that month', async () => {
    await add(chequing, '-1.00', { date: '2029-12-31' })
    await add(chequing, '-2.00', { date: '2030-01-01' })
    await add(chequing, '-4.00', { date: '2030-07-01' })
    const { currencies } = await summary(`&account=${chequing}`)
    expect(currencies[0]).toMatchObject({ balance: '993.00', months: ['-2.00', '0.00', '0.00', '0.00', '0.00', '0.00'] })
    // What is dated after that month is in the balance, but not yet at its end.
    expect(currencies[0]!.cash).toEqual({ before: '999.00', months: Array(6).fill('997.00') })
  })

  test('what was on the accounts at the end of each month is the cash of Reports, exchanges included', async () => {
    await add(chequing, '-40.00', { date: '2029-11-05' })
    await add(chequing, '500.00', { date: '2030-03-03' })
    // Money on its way from one account to the other over the end of a month.
    const out = await add(chequing, '-200.00', { date: '2030-04-30' })
    await pair(out, await add(savings, '200.00', { date: '2030-05-02' }))
    // Out of the CAD accounts and into the PHP one.
    const sold = await add(savings, '-100.00', { date: '2030-05-20' })
    await pair(sold, await add(peso, '4100.00', { date: '2030-05-20' }))
    await add(chequing, '-25.00', { date: '2030-07-01' })

    for (const currency of ['CAD', 'PHP']) {
      const line = (await summary()).currencies.find((one) => one.currency === currency)!
      const report = await me.get<Reports['monthly']>(`reports/monthly?currency=${currency}&today=2030-06-15`)
      expect(line.cash).toEqual({ before: report.cash.before, months: report.cash.months.slice(0, 6) })
    }
    const [cad, php] = (await summary()).currencies
    expect(cad!.cash).toEqual({
      before: '1960.00',
      months: ['1960.00', '1960.00', '2460.00', '2260.00', '2360.00', '2360.00'],
    })
    expect(php!.cash.months.slice(3)).toEqual(['1000.00', '5100.00', '5100.00'])
    // The changes of the months leave out what only moved, as before.
    expect(cad!.months).toEqual(['0.00', '0.00', '500.00', '0.00', '0.00', '0.00'])
  })

  test('a month and an account must be ones', async () => {
    expect((await me.request('GET', 'account-summary')).status).toBe(400)
    expect((await me.request('GET', 'account-summary?month=2030-13')).status).toBe(400)
    expect((await me.request('GET', 'account-summary?month=2030-06&account=x')).status).toBeGreaterThanOrEqual(400)
  })
})
