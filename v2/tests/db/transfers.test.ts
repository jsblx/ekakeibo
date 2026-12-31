import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import type { CategoryRule, ReviewedRow, RuleSuggestion } from '../../app/data/import-types.ts'
import type { Reports } from '../../app/data/report-types.ts'
import type { AccountDetails } from '../../app/data/sharing-types.ts'
import type { Split, TransferSide, TransferSuggestion } from '../../app/data/transfer-types.ts'
import type { BudgetList, CashFlow, TransactionPage } from '../../app/data/types.ts'
import { readWorkbook } from '../read-xlsx.ts'
import { createTestApp, join, type TestApp, type Visitor } from './test-app.ts'

// Transfers, splits and suggested rules with a real database. Who may do what is in access.test.ts.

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

const TODAY = '2030-06-15'
const add = (accountId: string, amount: string, more: { date?: string; description?: string; categoryId?: string | null } = {}) =>
  me.make('POST', 'transactions', {
    accountId,
    amount,
    date: '2030-06-10',
    description: 'Kite Cafe #77',
    categoryId: null,
    ...more,
  })
const pair = (one: string, other: string) => me.request('PUT', `transactions/${one}/transfer`, { transactionId: other })
const paired = async (one: string, other: string) => expect((await pair(one, other)).status).toBe(204)
const list = (query = '') => me.get<TransactionPage>(`transactions${query}`)
const find = async (id: string) => (await list()).items.find((item) => item.id === id)!
const balances = async () =>
  Object.fromEntries(
    (await me.get<AccountDetails[]>('accounts')).map(({ name, balance }): [string, string] => [name, balance]),
  )
const spent = async () => (await me.get<CashFlow>('cash-flow?month=2030-06&hideZero=true')).totals
const report = <Name extends keyof Reports>(name: Name, currency = 'CAD', today = TODAY) =>
  me.get<Reports[Name]>(`reports/${name}?currency=${currency}&today=${today}`)
const answer = async (response: Response) => [response.status, (await response.json()) as unknown]

describe('transfers', () => {
  test('a pair is neither spending nor income anywhere, and the balances stay', async () => {
    await me.make('POST', 'budgets', { categoryId: food, currency: 'CAD', amount: '500', period: 'monthly' })
    await add(chequing, '-10.00', { categoryId: food, date: '2030-04-02' })
    const out = await add(chequing, '-200.00', { categoryId: food, description: 'To savings' })
    const into = await add(savings, '200.00', { description: 'From chequing', date: '2030-06-11' })
    const before = await balances()
    expect(await spent()).toEqual([{ currency: 'CAD', income: '200.00', spending: '-200.00', net: '0.00' }])
    await paired(out, into)

    expect(await balances()).toEqual(before)
    expect(await spent()).toEqual([])
    expect((await me.get<BudgetList>(`budgets?today=${TODAY}`)).lines[0]).toMatchObject({ used: '0.00', remaining: '500.00' })
    expect((await find(out)).transfer).toEqual({
      other: { date: '2030-06-11', accountName: 'Savings', money: { amount: '200.00', currency: 'CAD' } },
    })
    expect((await find(into)).transfer!.other).toMatchObject({ accountName: 'Chequing' })
    const page = await list()
    expect(page.flows).toEqual([{ currency: 'CAD', in: '0', out: '-10.00', moved: '0.00' }])
    expect(page.totals).toEqual([{ currency: 'CAD', amount: '-10.00' }])
    // Under no category, although one is still stored: else the filter and the sums by category would differ.
    expect((await list(`?category=${food}`)).items.map((item) => item.money.amount)).toEqual(['-10.00'])
    expect((await list('?category=none')).total).toBe(0)

    const monthly = await report('monthly')
    expect([monthly.income.yearToDate, monthly.spending.yearToDate]).toEqual(['0', '-10.00'])
    expect(monthly.lines.map((line) => line.item)).toEqual(['Food'])
    expect(monthly.cash.months[5]).toBe('1990.00')
    expect((await report('ratios')).spending.amount).toBe('10.00')
    expect((await report('years')).spending.now).toBe('10.00')
    expect((await report('forecast', 'CAD', '2030-07-15')).lines.map((line) => line.soFar)).toEqual(['10.00'])
    // April, May and June.
    expect((await report('trend', 'CAD', '2030-07-15')).spending.months).toEqual(['10.00', '0', '0'])

    const file = await me.request('GET', `export?currency=CAD&today=${TODAY}`)
    const rows = readWorkbook(Buffer.from(await file.arrayBuffer())).Itemization!.slice(1)
    expect(rows.map((row) => [row[2], row[3]])).toEqual([
      ['-10.00', 'Outflow:Food'],
      ['-200.00', ''],
      ['200.00', ''],
    ])

    const version = await me.version(into)
    await me.make('DELETE', `transactions/${into}/transfer`, { version })
    // Each side counts again, the one going in as income.
    expect(await spent()).toEqual([{ currency: 'CAD', income: '200.00', spending: '-200.00', net: '0.00' }])
    expect((await find(out)).transfer).toBeUndefined()
    expect((await find(out)).categoryId).toBe(food)
    expect((await me.request('DELETE', `transactions/${into}/transfer`, { version: await me.version(into) })).status).toBe(404)
  })

  test('between currencies, each keeps its amount, and the running cash of a report still adds up', async () => {
    const out = await add(chequing, '-100.00', { date: '2030-05-31' })
    const into = await add(peso, '4100.00', { date: '2030-06-02' })
    await add(peso, '-600.00', { categoryId: food })
    await paired(into, out)
    const [cad, php] = [await report('monthly'), await report('monthly', 'PHP')]
    expect([cad.spending.yearToDate, cad.net.yearToDate]).toEqual(['0', '0'])
    expect(cad.transfers!.months.slice(4, 6)).toEqual(['-100.00', '0'])
    expect(cad.cash.months.slice(3, 6)).toEqual(['2000.00', '1900.00', '1900.00'])
    expect([php.income.yearToDate, php.spending.yearToDate]).toEqual(['0', '-600.00'])
    expect(php.cash.now).toBe((await balances()).Peso)
    expect((await list()).flows).toEqual([
      { currency: 'CAD', in: '0', out: '0', moved: '-100.00' },
      { currency: 'PHP', in: '0', out: '-600.00', moved: '4100.00' },
    ])
    const forecast = await report('forecast', 'PHP', '2030-07-15')
    // June is the one complete month: as much again for each of the six months from July on.
    expect(forecast.transfersRest).toBe('24600.00')
    // 4500 now, less 600 spent in each of those months, and what still comes over.
    expect(forecast.cashAtYearEnd).toBe('25500.00')
  })

  test('within one currency, a pair across the end of a month changes no forecast', async () => {
    const out = await add(chequing, '-5000.00', { date: '2030-11-30' })
    const into = await add(savings, '5000.00', { date: '2030-12-01' })
    await paired(out, into)
    const forecast = (today = '2030-12-10') => report('forecast', 'CAD', today)
    // November is the one complete month.
    const short = await forecast()
    expect([short.basedOn, short.transfersRest, short.cashNow, short.cashAtYearEnd]).toEqual([1, undefined, '2000.00', '2000.00'])

    // With twelve complete months, of which this is one twelfth each.
    await add(chequing, '-12.00', { date: '2029-12-05', categoryId: food })
    const long = await forecast()
    expect([long.basedOn, long.transfersRest, long.cashNow, long.cashAtYearEnd]).toEqual([12, undefined, '1988.00', '1987.00'])
    // Early in the next year too, when an average would be added for each month left.
    expect((await forecast('2031-01-10')).transfersRest).toBeUndefined()

    // The report by month still has it: at the end of November, the money was on neither account.
    const monthly = await report('monthly', 'CAD', '2030-12-10')
    expect(monthly.transfers!.months.slice(10)).toEqual(['-5000.00', '5000.00'])
    expect(monthly.cash.months.slice(10)).toEqual(['-3012.00', '1988.00'])

    // Next to it, one to another currency is still expected to go on.
    await paired(await add(chequing, '-120.00', { date: '2030-11-15' }), await add(peso, '4920.00', { date: '2030-11-15' }))
    const both = await forecast()
    expect([both.transfersRest, both.cashNow, both.cashAtYearEnd]).toEqual(['-10.00', '1868.00', '1857.00'])
  })

  test('for somebody who sees only one of the two accounts, a pair in one currency is money that goes', async () => {
    const friend = await t.person('friend')
    const group = await me.make('POST', 'groups', { name: 'Home' })
    await join(me, group, friend)
    await me.make('PUT', `accounts/${chequing}/shares/${group}/${friend.id}`)
    await paired(await add(chequing, '-300.00', { date: '2030-11-30' }), await add(savings, '300.00', { date: '2030-12-01' }))
    const forecast = () => friend.get<Reports['forecast']>('reports/forecast?currency=CAD&today=2030-12-10')
    expect(await forecast()).toMatchObject({ cashNow: '700.00', transfersRest: '-300.00', cashAtYearEnd: '400.00' })
    await me.make('PUT', `accounts/${savings}/shares/${group}/${friend.id}`)
    const seesBoth = await forecast()
    expect([seesBoth.transfersRest, seesBoth.cashAtYearEnd]).toEqual([undefined, '2000.00'])
  })

  test('refuses what cannot be a transfer', async () => {
    const out = await add(chequing, '-50.00')
    const others = [
      out,
      await add(chequing, '50.00'),
      await add(savings, '-50.00'),
      await add(savings, '49.99'),
      await add(savings, '0'),
    ]
    for (const other of others) {
      expect(await answer(await pair(out, other))).toEqual([400, { error: 'not_a_transfer' }])
    }
    expect((await pair(out, randomUUID())).status).toBe(404)
    const into = await add(savings, '50.00')
    await paired(out, into)
    expect(await answer(await pair(await add(chequing, '-50.00'), into))).toEqual([409, { error: 'already_paired' }])
  })

  test('two changes at the same moment pair a side once', async () => {
    const into = await add(savings, '50.00')
    const outs = [await add(chequing, '-50.00'), await add(chequing, '-50.00')]
    const answers = await Promise.all(outs.map((out) => pair(out, into)))
    expect(answers.map((response) => response.status).sort()).toEqual([204, 409])
    expect((await list()).items.filter((item) => item.transfer)).toHaveLength(2)
  })

  test('a change of the amount or account of a side ends the transfer, any other change does not', async () => {
    const out = await add(chequing, '-50.00')
    const into = await add(savings, '50.00')
    const change = async (id: string, accountId: string, amount: string, more: object = {}) =>
      me.make('PATCH', `transactions/${id}`, {
        version: await me.version(id),
        accountId,
        amount,
        date: '2030-06-10',
        description: 'Kite Cafe #77',
        categoryId: null,
        ...more,
      })
    const sides = async () => [(await find(out)).transfer !== undefined, (await find(into)).transfer !== undefined]
    for (const [accountId, amount] of [
      [chequing, '-51.00'],
      [chequing, '50.00'],
      [peso, '-50.00'],
    ] as const) {
      await change(out, chequing, '-50.00')
      await paired(out, into)
      // Written with fewer decimals, it is still the same amount.
      await change(out, chequing, '-50', { date: '2030-06-20', description: 'Later', categoryId: fun })
      expect(await sides()).toEqual([true, true])
      await change(out, accountId, amount)
      expect(await sides(), `${accountId} ${amount}`).toEqual([false, false])
    }
  })

  test('both sides can go at once, as when all accounts of a person are deleted', async () => {
    await paired(await add(chequing, '-50.00'), await add(savings, '50.00'))
    await t.owner.query('delete from ekakeibo.accounts where owner_id = $1', [me.id])
    expect((await list()).total).toBe(0)
  })

  test.each(['the transaction', 'its account', 'its import'])('when %s of one side is deleted, the other is spending or income again', async (what) => {
    const out = await add(chequing, '-50.00')
    const id = randomUUID()
    await me.make('POST', 'imports', {
      id,
      accountId: savings,
      fileName: 'june.csv',
      rows: [{ date: '2030-06-10', description: 'In', amount: '50.00', categoryId: null }],
    })
    const into = (await list()).items.find((item) => item.description === 'In')!.id
    await paired(out, into)
    const path = what === 'the transaction' ? `transactions/${into}` : what === 'its account' ? `accounts/${savings}` : `imports/${id}`
    await me.make('DELETE', path, what === 'the transaction' ? { version: await me.version(into) } : undefined)
    expect((await find(out)).transfer).toBeUndefined()
    expect(await spent()).toEqual([{ currency: 'CAD', income: '0.00', spending: '-50.00', net: '-50.00' }])
  })

  test('offers what could be the other side, the closest day first', async () => {
    const out = await add(chequing, '-50.00')
    const near = await add(savings, '50.00', { date: '2030-06-11' })
    const far = await add(savings, '50.00', { date: '2030-06-24' })
    const other = await add(peso, '2000.00', { date: '2030-06-12' })
    for (const [account, amount, date] of [
      [savings, '50.00', '2030-06-25'],
      [savings, '49.00', '2030-06-10'],
      [savings, '-50.00', '2030-06-10'],
      [peso, '-2000.00', '2030-06-10'],
      [chequing, '50.00', '2030-06-10'],
    ] as const) {
      await add(account, amount, { date })
    }
    const offered = async (query = '') =>
      (await me.get<TransferSide[]>(`transactions/${out}/transfer-candidates${query}`)).map(({ id }) => id)
    expect(await offered()).toEqual([near, other, far])
    expect(await offered(`?account=${peso}`)).toEqual([other])
  })

  test('suggests pairs of one currency, each transaction once, and not again after a no', async () => {
    const outs = [await add(chequing, '-50.00'), await add(chequing, '-50.00', { date: '2030-06-01' })]
    const into = await add(savings, '50.00', { date: '2030-06-12' })
    await add(savings, '50.00', { date: '2030-06-05' })
    await add(peso, '50.00')
    const suggestions = () => me.get<TransferSuggestion[]>('transfer-suggestions')
    expect((await suggestions()).map((one) => [one.out.id, one.in.id])).toEqual([[outs[0], into]])
    const dismiss = () => me.make('POST', 'transfer-suggestions/dismiss', { outId: outs[0], inId: into })
    await dismiss()
    await dismiss()
    expect(await suggestions()).toEqual([])
    // Said no to, it can still be paired by hand.
    await paired(outs[0]!, into)
  })
})

describe('splits', () => {
  const parts = (id: string) => me.get<Split>(`transactions/${id}/split`)
  const split = async (id: string, wanted: object[]) =>
    me.request('PUT', `transactions/${id}/split`, { parts: wanted, version: await me.version(id) })
  const done = async (id: string, wanted: object[]) => expect((await split(id, wanted)).status).toBe(204)
  const rows = async () =>
    (await list()).items
      .map(({ money, item, balance }) => [money.amount, item, balance])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])))

  test('each part counts in its own category, and together they are what was there', async () => {
    await me.make('POST', 'budgets', { categoryId: fun, currency: 'CAD', amount: '500', period: 'monthly' })
    const id = await add(chequing, '-100.00', { categoryId: food })
    await done(id, [
      { id, amount: '-60.00', categoryId: food },
      { amount: '-40.00', categoryId: fun },
    ])
    expect((await balances()).Chequing).toBe('900.00')
    expect((await me.get<CashFlow>('cash-flow?month=2030-06&hideZero=true')).lines.map((l) => [l.item, l.money.amount])).toEqual([
      ['Food', '-60.00'],
      ['Fun', '-40.00'],
    ])
    expect((await me.get<BudgetList>(`budgets?today=${TODAY}`)).lines[0]!.used).toBe('40.00')
    const items = (await list()).items
    expect(new Set(items.map((item) => item.splitId)).size).toBe(1)
    expect(items.every((item) => item.splitId && item.description === 'Kite Cafe #77')).toBe(true)

    const other = items.find((item) => item.id !== id)!.id
    // Asked for by any of its parts.
    expect((await parts(other)).money).toEqual({ amount: '-100.00', currency: 'CAD' })
    await done(other, [
      { id: other, amount: '-25.00', categoryId: fun },
      { amount: '-25.00', categoryId: null },
      { amount: '-50.00', categoryId: food },
    ])
    expect((await parts(other)).parts.map((part) => part.amount).sort()).toEqual(['-25.00', '-25.00', '-50.00'])

    await me.make('DELETE', `transactions/${other}/split`, { version: await me.version(other) })
    expect(await rows()).toEqual([['-100.00', null, '900.00']])
    expect((await list()).items[0]!.splitId).toBeUndefined()
    const whole = (await list()).items[0]!.id
    expect((await me.request('DELETE', `transactions/${whole}/split`, { version: await me.version(whole) })).status).toBe(404)
  })

  test('joining keeps a category that all parts had', async () => {
    const id = await add(chequing, '-10.00')
    await done(id, [
      { id, amount: '-4.00', categoryId: food },
      { amount: '-6.00', categoryId: food },
    ])
    await me.make('DELETE', `transactions/${id}/split`, { version: await me.version(id) })
    expect(await rows()).toEqual([['-10.00', 'Food', '990.00']])
  })

  test('refuses parts that do not add up, and changes nothing', async () => {
    const id = await add(chequing, '-10.00')
    const part = (amount: string, more: object = {}) => ({ amount, categoryId: null, ...more })
    for (const [wanted, status, error] of [
      [[part('-10.00')], 400, 'invalid_parts'],
      [[part('-11.00'), part('1.00')], 400, 'invalid_parts'],
      [[part('-10.00'), part('0')], 400, 'invalid_parts'],
      [Array.from({ length: 51 }, () => part('-1.00')), 400, 'invalid_parts'],
      [[part('-5.00'), part('-4.99')], 400, 'parts_do_not_add_up'],
      [[part('5.00'), part('5.00')], 400, 'invalid_parts'],
      [[part('-5.005'), part('-4.995')], 400, 'invalid_amount'],
      [[part('-5.00', { id }), part('-5.00', { id })], 404, 'not_found'],
      [[part('-5.00', { id: randomUUID() }), part('-5.00')], 404, 'not_found'],
      [[part('-5.00'), part('-5.00', { categoryId: randomUUID() })], 404, 'not_found'],
    ] as const) {
      expect(await answer(await split(id, [...wanted])), JSON.stringify(wanted).slice(0, 80)).toEqual([status, { error }])
    }
    expect(await rows()).toEqual([['-10.00', null, '990.00']])
    expect((await list()).items[0]!.splitId).toBeUndefined()
  })

  test('two changes at the same moment keep the total', async () => {
    const id = await add(chequing, '-10.00')
    // Both from the same state, so that the second is refused.
    const version = await me.version(id)
    await Promise.all(
      ['-4.00', '-3.00'].map((amount) =>
        me.request('PUT', `transactions/${id}/split`, {
          version,
          parts: [
            { id, amount, categoryId: null },
            { amount: amount === '-4.00' ? '-6.00' : '-7.00', categoryId: null },
          ],
        }),
      ),
    )
    expect((await parts(id)).money.amount).toBe('-10.00')
    expect((await balances()).Chequing).toBe('990.00')
  })

  test('a part cannot be changed on its own, and deleting one deletes the whole', async () => {
    const keep = await add(chequing, '-1.00', { description: 'Stays' })
    const id = await add(chequing, '-10.00')
    await done(id, [
      { id, amount: '-4.00', categoryId: food },
      { amount: '-6.00', categoryId: fun },
    ])
    const changed = await me.request('PATCH', `transactions/${id}`, {
      version: await me.version(id),
      accountId: savings,
      categoryId: null,
      date: '2030-06-10',
      description: 'Moved',
      amount: '-99.00',
    })
    expect(await answer(changed)).toEqual([409, { error: 'is_split' }])
    // The category of one part is changed like that of any transaction.
    await me.make('PUT', `transactions/${id}/category`, { categoryId: fun })
    await me.make('DELETE', `transactions/${id}`, { version: await me.version(id) })
    expect((await list()).items.map((item) => item.id)).toEqual([keep])
  })

  test('a delete at the same moment as a split leaves no part behind', async () => {
    for (let i = 0; i < 5; i++) {
      const id = await add(chequing, '-10.00')
      const version = await me.version(id)
      const [, deleting] = await Promise.all([
        me.request('PUT', `transactions/${id}/split`, {
          version,
          parts: [
            { id, amount: '-4.00', categoryId: null },
            { amount: '-6.00', categoryId: null },
          ],
        }),
        me.request('DELETE', `transactions/${id}`, { version }),
      ])
      // If the split was first, the deletion was made from before it: it is refused, and made anew.
      if (deleting.status !== 204) {
        expect(await answer(deleting)).toEqual([409, { error: 'changed' }])
        await me.make('DELETE', `transactions/${id}`, { version: await me.version(id) })
      }
      expect((await list()).total).toBe(0)
    }
  })

  test('a part can be a side of a transfer, as when a fee was taken on the way', async () => {
    const id = await add(chequing, '-101.00')
    const into = await add(savings, '100.00')
    await done(id, [
      { id, amount: '-100.00', categoryId: null },
      { amount: '-1.00', categoryId: fun },
    ])
    await paired(id, into)
    expect(await spent()).toEqual([{ currency: 'CAD', income: '0.00', spending: '-1.00', net: '-1.00' }])
    expect((await parts(id)).parts.map((part) => part.isTransfer).sort()).toEqual([false, true])
    // The other part changes, this one does not: still a transfer.
    const [side, fee] = [id, (await parts(id)).parts.find((part) => part.id !== id)!.id]
    await done(id, [
      { id: side, amount: '-100.00', categoryId: null },
      { id: fee, amount: '-1.00', categoryId: food },
    ])
    expect((await find(into)).transfer).toBeDefined()
    await me.make('DELETE', `transactions/${id}/split`, { version: await me.version(id) })
    expect((await find(into)).transfer).toBeUndefined()
    expect((await balances()).Chequing).toBe('899.00')
  })

  test('an import finds a split transaction again, teaches no merchant by its parts, and undoes it whole', async () => {
    const bank = { date: '2030-06-10', description: 'Corner Store', amount: '-10.00' }
    const imported = randomUUID()
    await me.make('POST', 'imports', { id: imported, accountId: chequing, fileName: 'june.csv', rows: [{ ...bank, categoryId: food }] })
    const id = (await list()).items[0]!.id
    await done(id, [
      { id, amount: '-4.00', categoryId: food },
      { amount: '-6.00', categoryId: fun },
    ])
    const review = await me.request('POST', 'imports/review', { accountId: chequing, rows: [bank, { ...bank, amount: '-4.00' }] })
    expect((await review.json()) as ReviewedRow[]).toMatchObject([
      { duplicate: { kind: 'duplicate' }, categoryId: null, because: null },
      // No part answers for a row; it has only the day and words of the row before it.
      { duplicate: { kind: 'possible', match: { where: 'file', index: 0 }, recommendation: 'import' } },
    ])
    await me.make('DELETE', `imports/${imported}`)
    expect((await list()).total).toBe(0)
  })
})

describe('suggested rules', () => {
  const suggestions = () => me.get<RuleSuggestion[]>('rule-suggestions')
  const correct = (id: string, categoryId: string | null) => me.make('PUT', `transactions/${id}/category`, { categoryId })
  const shop = (description: string, categoryId: string | null = null, date = '2030-06-10') =>
    add(chequing, '-5.00', { description, categoryId, date })

  test('two corrections of a merchant to the same category suggest a rule', async () => {
    // What a transaction was added with is no correction.
    await shop('Harbour Books 11', food)
    await shop('Harbour Books 12', food)
    expect(await suggestions()).toEqual([])
    const ids = [await shop('HARBOUR BOOKS #204'), await shop('Harbour Books 7731'), await shop('Harbour Books 9')]
    await correct(ids[0]!, fun)
    expect(await suggestions()).toEqual([])
    // Changing the whole transaction corrects it too.
    await me.make('PATCH', `transactions/${ids[1]}`, {
      version: await me.version(ids[1]!),
      accountId: chequing,
      amount: '-5.00',
      date: '2030-06-10',
      description: 'Harbour Books 7731',
      categoryId: fun,
    })
    const rule = { words: 'harbour books', categoryId: fun, item: 'Fun', category: 'Living', count: 2, ruleId: null }
    expect(await suggestions()).toEqual([rule])
    // Saved again with nothing new, it is not counted twice.
    await correct(ids[1]!, fun)
    expect(await suggestions()).toEqual([rule])

    await me.make('POST', 'category-rules', { words: rule.words, categoryId: rule.categoryId })
    expect(await suggestions()).toEqual([])
  })

  test('goes by what was chosen last, and offers to change the rule for the same words', async () => {
    const rule = await me.make('POST', 'category-rules', { words: 'Harbour Books', categoryId: food })
    const ids = [await shop('Harbour Books'), await shop('Harbour Books'), await shop('Harbour Books')]
    await correct(ids[0]!, fun)
    await correct(ids[1]!, fun)
    expect(await suggestions()).toMatchObject([{ categoryId: fun, ruleId: rule }])
    // One the other way since, and it is no longer clear.
    await correct(ids[2]!, food)
    expect(await suggestions()).toEqual([])
    await correct(ids[2]!, fun)
    await me.make('PATCH', `category-rules/${rule}`, { words: 'harbour books', categoryId: fun })
    expect(await suggestions()).toEqual([])
    expect(await me.get<CategoryRule[]>('category-rules')).toHaveLength(1)
  })

  test('a dismissed one stays away, and corrections in an import count', async () => {
    const row = (description: string, corrected: boolean) => ({
      date: '2030-06-10',
      description,
      amount: '-5.00',
      categoryId: fun,
      corrected,
    })
    const save = (rows: object[]) =>
      me.make('POST', 'imports', { id: randomUUID(), accountId: chequing, fileName: 'june.csv', rows })
    // Taken as offered.
    await save([row('Harbour Books 1', false), row('Harbour Books 2', false)])
    expect(await suggestions()).toEqual([])
    await save([row('Harbour Books 3', true), row('Harbour Books 4', true)])
    expect(await suggestions()).toMatchObject([{ words: 'harbour books', categoryId: fun, count: 2 }])
    await me.make('POST', 'rule-suggestions/dismiss', { words: 'harbour books', categoryId: fun })
    await me.make('POST', 'rule-suggestions/dismiss', { words: 'harbour books', categoryId: fun })
    expect(await suggestions()).toEqual([])
    // For another category it is another suggestion.
    for (const id of [await shop('Harbour Books'), await shop('Harbour Books')]) await correct(id, food)
    expect(await suggestions()).toMatchObject([{ categoryId: food }])
  })
})
