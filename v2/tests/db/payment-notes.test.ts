import { randomUUID } from 'node:crypto'
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import type { Reports } from '../../app/data/report-types.ts'
import type { AccountDetails } from '../../app/data/sharing-types.ts'
import type { Split } from '../../app/data/transfer-types.ts'
import type { BudgetList, CashFlow, LooseEntry, LooseEntryPage, TransactionPage } from '../../app/data/types.ts'
import { prepareDatabase } from '../../scripts/prepare-database.ts'
import { migrate, migrationsDir } from '../../server/migrate.ts'
import { readWorkbook } from '../read-xlsx.ts'
import { createTestApp, type TestApp, type Visitor } from './test-app.ts'
import { createThrowawayDatabase } from './throwaway-database.ts'

// Notes on payments, payments saved already split, and entries that are not in an account. Who may
// see and do what is in access.test.ts.

let t: TestApp
let me: Visitor
let cad: string
let php: string
let food: string
let fun: string

beforeAll(async () => {
  t = await createTestApp()
})
afterAll(() => t?.drop())
beforeEach(async () => {
  me = await t.person('me')
  cad = await me.make('POST', 'accounts', { name: 'Chequing', currency: 'CAD', openingBalance: '100.00' })
  php = await me.make('POST', 'accounts', { name: 'Peso', currency: 'PHP' })
  const category = (item: string) =>
    me.make('POST', 'categories', { code: `Outflow:${item}`, item, category: 'Living', kind: 'spending' })
  ;[food, fun] = [await category('Food'), await category('Fun')]
})

const payment = (more: object = {}) => ({
  accountId: cad,
  categoryId: food,
  date: '2030-06-10',
  description: 'Market hall',
  amount: '-10.00',
  ...more,
})
const add = (more: object = {}) => me.make('POST', 'transactions', payment(more))
const list = (query = '') => me.get<TransactionPage>(`transactions${query}`)
const only = async () => {
  const { items } = await list()
  expect(items).toHaveLength(1)
  return items[0]!
}
const split = (id: string) => me.get<Split>(`transactions/${id}/split`)
const notesOf = async (id: string) => {
  const { note, parts } = await split(id)
  return [note, ...parts.map((part) => part.note)]
}
const answer = async (response: Response) => [response.status, (await response.json()) as unknown]
const balances = async () => (await me.get<AccountDetails[]>('accounts')).map(({ balance }) => balance)

describe('a note on a payment', () => {
  test('is saved with it, changed, kept when nothing is said about it, and taken away', async () => {
    const id = await add({ note: ' Sam pays half ' })
    expect(await only()).toMatchObject({ note: 'Sam pays half' })
    expect((await only()).noteBy).toBeUndefined()
    // As a page does that does not know about notes.
    await me.make('PATCH', `transactions/${id}`, payment({ description: 'Market', version: await me.version(id) }))
    expect(await only()).toMatchObject({ description: 'Market', note: 'Sam pays half' })
    await me.make('PATCH', `transactions/${id}`, payment({ note: 'Paid back', version: await me.version(id) }))
    expect((await only()).note).toBe('Paid back')
    await me.make('PUT', `transactions/${id}/note`, { note: 'Really' })
    expect((await only()).note).toBe('Really')
    for (const note of ['', null]) {
      await me.make('PATCH', `transactions/${id}`, payment({ note: 'Again', version: await me.version(id) }))
      await me.make('PATCH', `transactions/${id}`, payment({ note, version: await me.version(id) }))
      expect((await only()).note).toBeUndefined()
    }
  })

  test('refuses what is no note, and a note for a part where nothing is split', async () => {
    const id = await add()
    for (const note of [5, 'a\nb', 'x'.repeat(5001)]) {
      expect(await answer(await me.request('POST', 'transactions', payment({ note })))).toEqual([400, { error: 'invalid_note' }])
      expect((await me.request('PUT', `transactions/${id}/note`, { note })).status).toBe(400)
    }
    expect((await me.request('PUT', `transactions/${id}/note`, {})).status).toBe(400)
    expect((await me.request('PUT', `transactions/${id}/part-note`, { note: 'x' })).status).toBe(404)
    expect((await only()).note).toBeUndefined()
  })

  test('goes to all parts of a split, each with a note of its own, and into one when they are joined', async () => {
    const id = await add({ note: 'For the party' })
    const wanted = [
      { id, amount: '-6.00', categoryId: food, note: 'Rice' },
      { amount: '-4.00', categoryId: fun, note: 'Balloons' },
    ]
    await me.make('PUT', `transactions/${id}/split`, { parts: wanted, version: await me.version(id) })
    expect(await notesOf(id)).toEqual(['For the party', 'Rice', 'Balloons'])
    expect((await list()).items.map(({ note, partNote }) => [note, partNote])).toEqual([
      ['For the party', 'Balloons'],
      ['For the party', 'Rice'],
    ])

    // The parts changed by a page that does not know about notes keep theirs.
    const { parts } = await split(id)
    const other = parts[1]!.id
    await me.make('PUT', `transactions/${id}/split`, {
      version: await me.version(id),
      parts: [
        ...parts.map((part) => ({ id: part.id, amount: part.id === id ? '-5.00' : '-4.00', categoryId: fun })),
        { amount: '-1.00', categoryId: null },
      ],
    })
    expect(await notesOf(id)).toEqual(['For the party', 'Rice', 'Balloons', null])
    // Asked for by any part, the note of the payment changes on all of them.
    await me.make('PUT', `transactions/${other}/note`, { note: 'For the feast' })
    await me.make('PUT', `transactions/${other}/part-note`, { note: 'Kites' })
    expect(new Set((await list()).items.map(({ note }) => note))).toEqual(new Set(['For the feast']))
    expect(await notesOf(id)).toEqual(['For the feast', 'Rice', 'Kites', null])

    await me.make('DELETE', `transactions/${other}/split`, { version: await me.version(other) })
    const whole = await only()
    expect(whole).toMatchObject({ note: 'For the feast; Rice; Kites', money: { amount: '-10.00' } })
    expect(whole.partNote).toBeUndefined()
  })

  test('joining keeps every note or does not happen', async () => {
    const parts = [
      { amount: '-6.00', categoryId: null, note: 'Rice' },
      { amount: '-4.00', categoryId: null },
    ]
    const id = await add({ note: 'x'.repeat(5000), parts })
    expect(await answer(await me.request('DELETE', `transactions/${id}/split`, { version: await me.version(id) }))).toEqual([409, { error: 'notes_too_long' }])
    expect((await split(id)).parts).toHaveLength(2)
    await me.make('PUT', `transactions/${id}/note`, { note: null })
    await me.make('DELETE', `transactions/${id}/split`, { version: await me.version(id) })
    expect((await only()).note).toBe('Rice')
  })

  test('a note saved at the same moment as a split is on all parts', async () => {
    for (let i = 0; i < 5; i++) {
      const id = await add({ note: 'Before' })
      const parts = [
        { id, amount: '-6.00', categoryId: null },
        { amount: '-4.00', categoryId: null },
      ]
      const [splitting] = await Promise.all([
        me.request('PUT', `transactions/${id}/split`, { parts, version: await me.version(id) }),
        me.make('PUT', `transactions/${id}/note`, { note: 'After' }),
      ])
      // If the note was first, the split was made from before it: it is refused, and made anew.
      if (splitting.status !== 204) {
        expect(await answer(splitting)).toEqual([409, { error: 'changed' }])
        await me.make('PUT', `transactions/${id}/split`, { parts, version: await me.version(id) })
      }
      expect((await list()).items.map(({ note }) => note)).toEqual(['After', 'After'])
      await me.make('DELETE', `transactions/${id}`, { version: await me.version(id) })
    }
  })

  test('is found by a search, of a split only the part that has it', async () => {
    await add({ note: 'Sam pays HALF' })
    await add({
      description: 'Bulk store',
      note: 'Big trip',
      parts: [
        { amount: '-6.00', categoryId: food, note: 'Rice for two months' },
        { amount: '-4.00', categoryId: fun, note: 'Basket' },
      ],
    })
    const found = async (search: string) =>
      (await list(`?search=${encodeURIComponent(search)}`)).items.map(({ money }) => money.amount)
    expect(await found('half')).toEqual(['-10.00'])
    expect(await found('two months')).toEqual(['-6.00'])
    expect((await list('?search=two months')).totals).toEqual([{ amount: '-6.00', currency: 'CAD' }])
    expect(await found('big trip')).toHaveLength(2)
    // Not across two of them.
    expect(await found('tripRice')).toEqual([])
    expect(await found('trip rice')).toEqual([])
  })

  test('outlives the person who wrote it', async () => {
    const id = await add()
    const { rows } = await t.owner.query<{ id: string }>(
      `insert into ekakeibo.people (email, display_name) values ('gone-' || gen_random_uuid() || '@example.com', 'Gone') returning id`,
    )
    await t.owner.query(`update ekakeibo.transactions set note = 'Old', note_author_id = $2 where id = $1`, [id, rows[0]!.id])
    await t.owner.query('delete from ekakeibo.people where id = $1', [rows[0]!.id])
    expect(await only()).toMatchObject({ note: 'Old', noteBy: 'Somebody who left' })
  })
})

describe('a payment changed as a whole, as the drawer saves it', () => {
  const part = (amount: string, more: object = {}) => ({ amount, categoryId: null, ...more })
  const change = async (id: string, more: object) =>
    me.request('PATCH', `transactions/${id}`, payment({ version: await me.version(id), ...more }))
  const done = async (id: string, more: object) => expect((await change(id, more)).status).toBe(204)

  test('is split, and gets another account, day, name, amount and parts in one step', async () => {
    const id = await add({ note: 'Saturday' })
    await done(id, { parts: [part('-6.00', { id, categoryId: food, note: 'Rice' }), part('-4.00')] })
    const before = await split(id)
    expect(before.parts).toMatchObject([
      { id, amount: '-6.00', categoryId: food, note: 'Rice' },
      { amount: '-4.00', categoryId: null, note: null },
    ])
    const [first, second] = before.parts

    await done(second!.id, {
      accountId: php,
      date: '2030-06-11',
      description: 'Bulk store',
      amount: '-20.00',
      // Nothing is said about the note of the first part and of the payment: they stay.
      parts: [part('-15.00', { id: first!.id, categoryId: food }), part('-3.00', { note: 'Basket' }), part('-2.00')],
    })
    expect(await split(id)).toMatchObject({
      accountId: php,
      date: '2030-06-11',
      description: 'Bulk store',
      money: { amount: '-20.00', currency: 'PHP' },
      note: 'Saturday',
      parts: [
        { id, amount: '-15.00', note: 'Rice' },
        { amount: '-3.00', note: 'Basket' },
        { amount: '-2.00', note: null },
      ],
    })
    const { items } = await list()
    expect(items).toHaveLength(3)
    expect(items.every((item) => item.accountId === php && item.date === '2030-06-11' && item.note === 'Saturday')).toBe(true)
    expect((await balances()).sort()).toEqual(['-20.00', '100.00'])
  })

  test('is made one again, with the notes of all parts or the one that is sent', async () => {
    const parts = [part('-6.00', { note: 'Rice' }), part('-4.00', { note: 'Kites' })]
    const id = await add({ note: 'Feast', parts })
    await done(id, { amount: '-12.00', categoryId: fun, parts: null })
    expect(await only()).toMatchObject({ note: 'Feast; Rice; Kites', categoryId: fun, money: { amount: '-12.00' } })
    expect((await only()).splitId).toBeUndefined()
    expect((await only()).partNote).toBeUndefined()

    const other = await add({ description: 'Second', note: 'Old', parts })
    await done(other, { description: 'Second', note: null, parts: null })
    const { items } = await list('?search=Second')
    expect(items).toHaveLength(1)
    expect(items[0]!.note).toBeUndefined()
  })

  test('is refused whole, and then nothing changes', async () => {
    const id = await add({ note: 'x'.repeat(5000), parts: [part('-6.00', { note: 'Rice' }), part('-4.00')] })
    const before = await split(id)
    const [first, second] = before.parts
    const kept = [part('-6.00', { id: first!.id }), part('-4.00', { id: second!.id })]
    for (const [more, status, error] of [
      // One part alone is not changed.
      [{}, 409, 'is_split'],
      [{ amount: '-11.00', parts: kept }, 400, 'parts_do_not_add_up'],
      [{ parts: [part('-10.00', { id })] }, 400, 'invalid_parts'],
      [{ parts: [part('-6.00', { id: randomUUID() }), part('-4.00')] }, 404, 'not_found'],
      [{ parts: [part('-6.00', { categoryId: randomUUID() }), part('-4.00')] }, 404, 'not_found'],
      [{ accountId: randomUUID(), parts: kept }, 404, 'not_found'],
      // The notes of the parts do not fit behind it.
      [{ parts: null }, 409, 'notes_too_long'],
    ] as const) {
      expect(await answer(await change(id, { description: 'Changed', ...more })), JSON.stringify(more).slice(0, 80)).toEqual([
        status,
        { error },
      ])
    }
    expect(await split(id)).toEqual(before)
  })

  test('keeps a transfer of a part whose amount and account stay', async () => {
    const savings = await me.make('POST', 'accounts', { name: 'Savings', currency: 'CAD' })
    const id = await add({ amount: '-101.00' })
    const into = await add({ accountId: savings, amount: '100.00' })
    await done(id, { amount: '-101.00', parts: [part('-100.00', { id }), part('-1.00')] })
    await me.make('PUT', `transactions/${id}/transfer`, { transactionId: into })
    const fee = (await split(id)).parts.find((one) => one.id !== id)!.id
    const sides = async () => (await list()).items.filter((item) => item.transfer).length

    const parts = [part('-100.00', { id }), part('-2.00', { id: fee })]
    await done(id, { amount: '-102.00', description: 'Sent', parts })
    expect(await sides()).toBe(2)
    await done(id, { amount: '-102.00', parts: null })
    expect(await sides()).toBe(0)
  })
})

describe('a new payment that is already split', () => {
  const part = (amount: string, more: object = {}) => ({ amount, categoryId: null, ...more })

  test('is saved in one step, each part in its category, and counts once in the balance', async () => {
    const id = await add({
      amount: '-96.40',
      note: 'Saturday',
      parts: [part('-61.90', { categoryId: food, note: 'Fruit and bread' }), part('-34.50', { categoryId: fun })],
    })
    expect(await split(id)).toMatchObject({
      description: 'Market hall',
      money: { amount: '-96.40', currency: 'CAD' },
      note: 'Saturday',
      parts: [
        { id, amount: '-61.90', categoryId: food, note: 'Fruit and bread' },
        { amount: '-34.50', categoryId: fun, note: null },
      ],
    })
    expect((await balances())[0]).toBe('3.60')
    const { lines } = await me.get<CashFlow>('cash-flow?month=2030-06&hideZero=true')
    expect(lines.map(({ item, money }) => [item, money.amount])).toEqual([
      ['Food', '-61.90'],
      ['Fun', '-34.50'],
    ])
  })

  test('is refused whole when the parts do not add up to the cent', async () => {
    for (const [parts, status, error] of [
      [[], 400, 'invalid_parts'],
      ['x', 400, 'invalid_parts'],
      [[part('-10.00')], 400, 'invalid_parts'],
      [[part('-11.00'), part('1.00')], 400, 'invalid_parts'],
      [[part('-10.00'), part('0')], 400, 'invalid_parts'],
      [Array.from({ length: 51 }, () => part('-1.00')), 400, 'invalid_parts'],
      [[part('-5.00'), part('-4.99')], 400, 'parts_do_not_add_up'],
      [[part('-5.00'), part('-5.01')], 400, 'parts_do_not_add_up'],
      [[part('-5.005'), part('-4.995')], 400, 'invalid_amount'],
      [[part('-5.00'), part('-5.00', { note: 'x'.repeat(81) })], 400, 'invalid_note'],
      [[part('-5.00'), part('-5.00', { categoryId: cad })], 404, 'not_found'],
      // A new payment has no parts yet that could be named.
      [[part('-5.00', { id: await add({ accountId: php }) }), part('-5.00')], 404, 'not_found'],
    ] as const) {
      const response = await me.request('POST', 'transactions', payment({ parts }))
      expect(await answer(response), JSON.stringify(parts).slice(0, 80)).toEqual([status, { error }])
    }
    expect((await list(`?account=${cad}`)).total).toBe(0)
  })
})

describe('entries that are not in an account', () => {
  const entry = (more: object = {}) => ({
    categoryId: food,
    date: '2030-06-10',
    description: 'Lent for the bus',
    amount: '-12.00',
    currency: 'CAD',
    ...more,
  })
  const addEntry = (more: object = {}) => me.make('POST', 'loose-entries', entry(more))
  /** What a change of the entry has to name. */
  const version = async (id: string) => (await me.get<LooseEntry>(`loose-entries/${id}`)).version
  const entries = (query = '') => me.get<LooseEntryPage>(`loose-entries${query}`)

  test('can be added, found, changed and deleted, with sums for each currency', async () => {
    const id = await addEntry({ note: 'Back on Monday' })
    await addEntry({ amount: '38.00', description: 'Refund to come', date: '2030-06-11', categoryId: null })
    await addEntry({ amount: '-850.00', currency: 'PHP', date: '2030-06-01' })
    const page = await entries()
    expect(page.items.map(({ description }) => description)).toEqual(['Refund to come', 'Lent for the bus', 'Lent for the bus'])
    expect(page.items[1]).toEqual({
      id,
      date: '2030-06-10',
      description: 'Lent for the bus',
      categoryId: food,
      item: 'Food',
      money: { amount: '-12.00', currency: 'CAD' },
      note: 'Back on Monday',
      version: await version(id),
    })
    expect(page).toMatchObject({
      total: 3,
      totals: [
        { amount: '26.00', currency: 'CAD' },
        { amount: '-850.00', currency: 'PHP' },
      ],
    })
    expect((await entries('?currency=PHP')).total).toBe(1)
    expect((await entries('?month=2030-06')).total).toBe(3)
    expect(await entries('?month=2030-05')).toMatchObject({ total: 0, items: [], totals: [] })
    expect((await entries('?search=MONDAY')).items.map((one) => one.id)).toEqual([id])
    expect((await entries('?category=none')).total).toBe(1)
    expect((await entries(`?category=${food}`)).total).toBe(2)

    await me.make('PATCH', `loose-entries/${id}`, {
      ...entry({ amount: '-15.50', currency: 'PHP', categoryId: fun, description: 'Taxi' }),
      version: await version(id),
    })
    expect((await entries('?search=taxi')).items[0]).toMatchObject({
      item: 'Fun',
      money: { amount: '-15.50', currency: 'PHP' },
      note: 'Back on Monday',
    })
    await me.make('PATCH', `loose-entries/${id}`, entry({ note: null, version: await version(id) }))
    expect((await entries()).items[1]).toMatchObject({ id, note: null })
    const last = await version(id)
    await me.make('DELETE', `loose-entries/${id}`, { version: last })
    expect((await me.request('PATCH', `loose-entries/${id}`, entry({ version: last }))).status).toBe(404)
    expect((await me.request('DELETE', `loose-entries/${id}`, { version: last })).status).toBe(404)
    expect((await entries()).total).toBe(2)
  })

  test('come a page at a time', async () => {
    await t.owner.query(
      `insert into ekakeibo.loose_entries (owner_id, date, description, amount, currency)
       select $1, '2030-01-01', 'Row ' || n, -1, 'CAD' from generate_series(1, 150) n`,
      [me.id],
    )
    const first = await entries()
    const second = await entries(`?cursor=${first.nextCursor}`)
    expect([first.items.length, second.items.length, first.total, second.nextCursor]).toEqual([100, 50, 150, null])
    expect(new Set([...first.items, ...second.items].map(({ id }) => id)).size).toBe(150)
  })

  /** All figures that count money on accounts. */
  const figures = async () =>
    JSON.stringify([
      await balances(),
      await list(),
      await me.get<BudgetList>('budgets?today=2030-06-15'),
      await me.get<CashFlow>('cash-flow?month=2030-06'),
      ...(await Promise.all(
        (['monthly', 'forecast', 'years', 'ratios', 'trend'] satisfies (keyof Reports)[]).map((name) =>
          me.get(`reports/${name}?currency=CAD&today=2030-06-15`),
        ),
      )),
      await me.get('categories'),
    ])

  test('count in no balance, budget, cash flow or report until they are moved into an account', async () => {
    await me.make('POST', 'budgets', { categoryId: food, currency: 'CAD', amount: '500', period: 'monthly' })
    await add()
    const before = await figures()
    const id = await addEntry({ note: 'Back on Monday' })
    await me.make('PATCH', `loose-entries/${id}`, entry({ amount: '-20.00', version: await version(id) }))
    expect(await figures()).toBe(before)

    const move = { accountId: cad, version: await version(id) }
    const moved = await me.make('POST', `loose-entries/${id}/move`, move)
    expect((await list()).items.find((item) => item.id === moved)).toMatchObject({
      accountId: cad,
      date: '2030-06-10',
      description: 'Lent for the bus',
      item: 'Food',
      money: { amount: '-20.00', currency: 'CAD' },
      note: 'Back on Monday',
    })
    expect((await balances())[0]).toBe('70.00')
    expect((await me.get<BudgetList>('budgets?today=2030-06-15')).lines[0]!.used).toBe('30.00')
    expect((await entries()).total).toBe(0)
    expect((await me.request('POST', `loose-entries/${id}/move`, move)).status).toBe(404)
  })

  test('can be changed and split while they are moved', async () => {
    const id = await addEntry()
    const moved = await me.make('POST', `loose-entries/${id}/move`, {
      accountId: cad,
      version: await version(id),
      date: '2030-06-20',
      amount: '-13.00',
      note: 'With a tip',
      parts: [
        { amount: '-12.00', categoryId: food },
        { amount: '-1.00', categoryId: fun, note: 'Tip' },
      ],
    })
    expect(await split(moved)).toMatchObject({ date: '2030-06-20', money: { amount: '-13.00' }, note: 'With a tip' })
    expect(await notesOf(moved)).toEqual(['With a tip', null, 'Tip'])
  })

  test('stay as they are when a move is refused', async () => {
    const id = await addEntry()
    for (const [body, status, error] of [
      [{ accountId: php }, 400, 'invalid_currency'],
      [{ accountId: food }, 404, 'not_found'],
      [{}, 404, 'not_found'],
      [{ accountId: cad, amount: 'x' }, 400, 'invalid_amount'],
      [{ accountId: cad, categoryId: cad }, 404, 'not_found'],
      [{ accountId: cad, parts: [{ amount: '-1.00' }, { amount: '-1.00' }] }, 400, 'parts_do_not_add_up'],
    ] as const) {
      expect(await answer(await me.request('POST', `loose-entries/${id}/move`, { ...body, version: await version(id) }))).toEqual([status, { error }])
    }
    expect((await entries()).items.map((one) => one.id)).toEqual([id])
    expect((await list()).total).toBe(0)
  })

  test('are moved once, also when asked twice at the same moment', async () => {
    const id = await addEntry()
    const move = { accountId: cad, version: await version(id) }
    const answers = await Promise.all([1, 2, 3].map(() => me.request('POST', `loose-entries/${id}/move`, move)))
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 404, 404])
    expect((await list()).total).toBe(1)
  })

  test('are not written over, deleted or moved once they were changed elsewhere', async () => {
    const id = await addEntry({ note: 'Back on Monday' })
    const seen = await version(id)
    // On another device.
    await me.make('PATCH', `loose-entries/${id}`, entry({ note: 'Back on Friday', version: seen }))
    const changes = [
      ['PATCH', `loose-entries/${id}`, entry({ amount: '-1.00' })],
      ['DELETE', `loose-entries/${id}`, {}],
      ['POST', `loose-entries/${id}/move`, { accountId: cad }],
    ] as const
    for (const [method, path, body] of changes) {
      expect(await answer(await me.request(method, path, { ...body, version: seen })), method).toEqual([409, { error: 'changed' }])
      expect(await answer(await me.request(method, path, body)), method).toEqual([400, { error: 'version_missing' }])
    }
    expect((await entries()).items).toMatchObject([{ id, money: { amount: '-12.00' }, note: 'Back on Friday' }])
    expect((await list()).total).toBe(0)
    // The same again is no other state.
    expect(await version(id)).toBe(await version(id))
    await me.make('DELETE', `loose-entries/${id}`, { version: await version(id) })
  })

  test('are in the export, after the open placeholders of their day', async () => {
    await addEntry({ description: 'First' })
    await me.make('POST', 'transactions', { ...entry({ description: 'On the account' }), accountId: cad, isNote: true })
    await addEntry({ description: 'Third' })
    expect((await entries()).items.map(({ description }) => description)).toEqual(['Third', 'First'])
    expect((await list('?notes=open')).items.map(({ description }) => description)).toEqual(['On the account'])
    const file = await me.request('GET', 'export?currency=CAD&today=2030-06-15')
    const book = readWorkbook(Buffer.from(await file.arrayBuffer()))
    expect(book.Notes!.slice(1).map((row) => row[1])).toEqual(['On the account', 'First', 'Third'])
  })
})

test('the migration keeps every note as it was, for exactly those who saw it before', async () => {
  const { pool, drop } = await createThrowawayDatabase()
  const dir = await mkdtemp(path.join(tmpdir(), 'ekakeibo-before-'))
  try {
    const before = (await readdir(migrationsDir)).filter((name) => name < '0448')
    for (const name of before) await cp(path.join(migrationsDir, name), path.join(dir, name))
    await migrate(pool, dir)

    const one = async (text: string, values: unknown[] = []) => (await pool.query<{ id: string }>(text, values)).rows[0]!.id
    const person = (name: string) =>
      one('insert into ekakeibo.people (email, display_name) values ($1, $2) returning id', [`${name}@example.com`, name])
    const [owner, member, other] = [await person('owner'), await person('member'), await person('other')]
    const group = await one(`insert into ekakeibo.groups (name) values ('Home') returning id`)
    await pool.query(
      `insert into ekakeibo.group_members (group_id, person_id, role) values ($1, $2, 'manager'), ($1, $3, 'member'), ($1, $4, 'member')`,
      [group, owner, member, other],
    )
    const account = await one(`insert into ekakeibo.accounts (owner_id, name, currency) values ($1, 'Shared', 'CAD') returning id`, [owner])
    await pool.query('insert into ekakeibo.account_shares (account_id, owner_id, group_id, person_id) values ($1, $2, $3, $4)', [
      account, owner, group, member,
    ])
    const category = await one(
      `insert into ekakeibo.categories (owner_id, code, item, category, kind) values ($1, 'X', 'Food', 'Living', 'spending') returning id`,
      [owner],
    )
    // Without an account, of two people; on the account, by its owner and by the member. More than once, on two days.
    await pool.query(
      `insert into ekakeibo.notes (owner_id, author_id, account_id, category_id, date, description, amount, currency)
       select w.owner_id, w.author_id, w.account_id, w.category_id, date '2030-01-01' + n % 2, w.what || ' ' || n, -n - 0.25, 'CAD'
       from generate_series(1, 6) n cross join (values
         ($1::uuid, $1::uuid, null::uuid, $4::uuid, 'Lent'), ($2, $2, null, null, 'Secret of the member'),
         ($1, $1, $3::uuid, $4, 'By the owner'), ($1, $2, $3, null, 'By the member')
       ) as w (owner_id, author_id, account_id, category_id, what)`,
      [owner, member, account, category],
    )

    /** What the login role of the server gets for a person without any condition: the rules alone. */
    const seenBy = async (who: string, tables: string[]) => {
      const client = await pool.connect()
      try {
        await client.query('begin')
        await client.query('set local role ekakeibo_server')
        await client.query(`select set_config('ekakeibo.person_id', $1, true)`, [who])
        const columns = 'id, seq, owner_id, category_id, date, description, amount, currency, created_at'
        const { rows } = await client.query<Record<string, unknown>>(
          `select x::text as note from (${tables.map((table) => `select ${columns} from ekakeibo.${table}`).join(' union all ')}) x order by seq`,
        )
        return rows.map((row) => row.note)
      } finally {
        await client.query('rollback')
        client.release()
      }
    }
    const everybody = [owner, member, other]
    const seen = await Promise.all(everybody.map((who) => seenBy(who, ['notes'])))
    expect(seen.map((notes) => notes.length)).toEqual([18, 18, 0])

    expect(await migrate(pool)).toContain('0448_payment_notes_and_loose_entries.sql')
    expect(await Promise.all(everybody.map((who) => seenBy(who, ['notes', 'loose_entries'])))).toEqual(seen)
    const { rows } = await pool.query(
      `select (select count(*)::int from ekakeibo.loose_entries) as loose, count(*)::int as kept,
         count(*) filter (where author_id = $1)::int as "byMember" from ekakeibo.notes`,
      [member],
    )
    expect(rows).toEqual([{ loose: 12, kept: 12, byMember: 6 }])
    // A new one comes after those that were moved.
    await prepareDatabase(pool)
    await pool.query(
      `insert into ekakeibo.loose_entries (owner_id, date, description, amount, currency) values ($1, '2030-01-01', 'New', 1, 'CAD')`,
      [owner],
    )
    const { rows: last } = await pool.query('select description from ekakeibo.loose_entries order by seq desc limit 1')
    expect(last).toEqual([{ description: 'New' }])
  } finally {
    await rm(dir, { recursive: true })
    await drop()
  }
})
