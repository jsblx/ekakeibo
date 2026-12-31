import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import type { Split } from '../../app/data/transfer-types.ts'
import type { SharedPayment } from '../../app/data/types.ts'
import { createTestApp, join, type Method, type TestApp, type Visitor } from './test-app.ts'

// Every save of a payment names the state that it was made from, and is refused if that is no longer
// the state. So nothing is written over that the person has not seen.

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(() => t?.drop())

let me: Visitor
let daily: string
let jar: string
let food: string
let fun: string
/** A split payment of 101.00; `side`, its first part, is one side of a transfer into the jar. */
let side: string
let fee: string

const payment = (more: object = {}) => ({
  accountId: daily,
  date: '2030-06-10',
  description: 'To the jar',
  amount: '-101.00',
  categoryId: null,
  ...more,
})
const parts = (ids = [side, fee]) => [
  { id: ids[0], amount: '-100.00', categoryId: null },
  { id: ids[1], amount: '-1.00', categoryId: food },
]

beforeEach(async () => {
  me = await t.person('me')
  const account = (name: string) => me.make('POST', 'accounts', { name, currency: 'CAD' })
  ;[daily, jar] = [await account('Daily'), await account('Jar')]
  const category = (item: string) =>
    me.make('POST', 'categories', { code: `Outflow:${item}`, item, category: 'Living', kind: 'spending' })
  ;[food, fun] = [await category('Food'), await category('Fun')]
  side = await me.make('POST', 'transactions', payment({ note: 'Saturday' }))
  await me.make('PATCH', `transactions/${side}`, {
    ...payment({ parts: [{ id: side, amount: '-100.00', categoryId: null, note: 'Rice' }, { amount: '-1.00', categoryId: food }] }),
    version: await me.version(side),
  })
  fee = (await read(side)).parts[1]!.id
  const into = await me.make('POST', 'transactions', payment({ accountId: jar, amount: '100.00' }))
  await me.make('PUT', `transactions/${side}/transfer`, { transactionId: into })
})

const read = (id: string) => me.get<Split>(`transactions/${id}/split`)
/** Every row of the person, as it is in the database. */
const rows = async () =>
  (await t.owner.query('select * from ekakeibo.transactions where owner_id = $1 order by seq', [me.id])).rows as unknown[]
const answer = async (response: Response) => [response.status, response.status === 204 ? '' : ((await response.json()) as unknown)]
const CHANGED = [409, { error: 'changed' }]

/** `label` tells two sends apart, so that each would change something. */
type Change = [name: string, method: Method, path: () => string, body: (label?: string) => object]
const changes: Change[] = [
  ['changing the payment', 'PATCH', () => `transactions/${side}`, (label = 'Sent') => payment({ description: label, parts: parts() })],
  ['deleting the payment', 'DELETE', () => `transactions/${side}`, () => ({})],
  ['changing the parts', 'PUT', () => `transactions/${side}/split`, (label = 'Sent') => ({ parts: [{ ...parts()[0], note: label }, parts()[1]] })],
  ['joining the parts', 'DELETE', () => `transactions/${side}/split`, () => ({})],
  ['ending the transfer', 'DELETE', () => `transactions/${side}/transfer`, () => ({})],
]

/**
 * Sends the requests while this test holds the rows of the person, and lets go once each of them waits
 * for those rows. So they are all under way at the same moment. `meanwhile` changes something first.
 */
async function atTheSameMoment(requests: (() => Promise<Response>)[], meanwhile?: (query: (text: string, values: unknown[]) => Promise<unknown>) => Promise<unknown>) {
  const holder = await t.owner.connect()
  try {
    await holder.query('begin')
    await holder.query('select from ekakeibo.transactions where owner_id = $1 for update', [me.id])
    await meanwhile?.((text, values) => holder.query(text, values))
    const answers = requests.map((request) => request())
    for (let waiting = 0, tries = 0; waiting < requests.length; tries++) {
      if (tries > 200) throw new Error('The requests did not wait for the rows.')
      await sleep(20)
      const { rows: found } = await t.owner.query<{ waiting: number }>(
        `select count(*)::int as waiting from pg_stat_activity
         where datname = current_database() and wait_event_type = 'Lock'`,
      )
      waiting = found[0]!.waiting
    }
    await holder.query('commit')
    return await Promise.all(answers)
  } finally {
    await holder.query('rollback').catch(() => undefined)
    holder.release()
  }
}

describe.each(changes)('%s', (_name, method, path, body) => {
  test('is refused without a version, and nothing is written', async () => {
    const before = await rows()
    for (const version of [undefined, null, '', 5]) {
      expect(await answer(await me.request(method, path(), { ...body(), version }))).toEqual([400, { error: 'version_missing' }])
    }
    // Also with no body at all, as a DELETE may be sent.
    if (method === 'DELETE') expect((await me.request(method, path())).status).toBe(400)
    expect(await rows()).toEqual(before)
  })

  test('is refused from a state that is no more, and every row stays as it was', async () => {
    const version = await me.version(side)
    await me.make('PUT', `transactions/${fee}/part-note`, { note: 'Written meanwhile' })
    const before = await rows()
    expect(await answer(await me.request(method, path(), { ...body(), version }))).toEqual(CHANGED)
    expect(await rows()).toEqual(before)
  })

  test('is saved from the state that there is, asked for by any part', async () => {
    expect((await me.request(method, path(), { ...body(), version: await me.version(fee) })).status).toBe(204)
  })

  test('sent twice at the same moment, is done once', async () => {
    const version = await me.version(side)
    const send = (label: string) => () => me.request(method, path(), { ...body(label), version })
    const statuses = (await atTheSameMoment([send('One'), send('Two')])).map((response) => response.status).sort()
    // Once the payment is deleted, there is nothing left to compare with.
    expect(statuses).toEqual([204, method === 'DELETE' && path() === `transactions/${side}` ? 404 : 409])
  })
})

test('of two different saves at the same moment, exactly one wins', async () => {
  const version = await me.version(side)
  const note = (text: string) => () =>
    me.request('PUT', `transactions/${side}/split`, {
      version,
      parts: [{ ...parts()[0], note: text }, parts()[1]],
    })
  const answers = await atTheSameMoment([note('One'), note('Two')])
  expect(answers.map((response) => response.status).sort()).toEqual([204, 409])
  const winner = answers[0]!.status === 204 ? 'One' : 'Two'
  expect((await read(side)).parts[0]!.note).toBe(winner)
})

test('a save that waited sees a part that was added meanwhile', async () => {
  const version = await me.version(side)
  const [response] = await atTheSameMoment(
    [() => me.request('DELETE', `transactions/${side}`, { version })],
    (query) =>
      query(
        `insert into ekakeibo.transactions (owner_id, account_id, split_id, date, description, amount)
         select owner_id, account_id, split_id, date, description, -2 from ekakeibo.transactions where id = $1`,
        [side],
      ),
  )
  expect(await answer(response!)).toEqual(CHANGED)
  expect((await read(side)).parts).toHaveLength(3)
})

describe('the version', () => {
  test('is the same as long as nothing is changed, by any part, also after a save of what is there', async () => {
    const version = await me.version(side)
    expect(await me.version(side)).toBe(version)
    expect(await me.version(fee)).toBe(version)
    await me.make('PUT', `transactions/${side}/split`, { parts: parts(), version })
    await me.make('PUT', `transactions/${fee}/category`, { categoryId: food })
    await me.make('PUT', `transactions/${side}/note`, { note: 'Saturday' })
    expect(await me.version(side)).toBe(version)
  })

  const other = randomUUID()
  test.each<[string, string, () => unknown]>([
    ['the day', 'date', () => '2030-06-11'],
    ['the name', 'description', () => 'Sent'],
    ['the account', 'account_id', () => jar],
    ['the amount', 'amount', () => '-2.00'],
    ['the category', 'category_id', () => fun],
    ['the note of the payment', 'note', () => 'Sunday'],
    ['who wrote that note', 'note_author_id', () => null],
    ['the note of a part', 'part_note', () => 'Fee'],
    ['the transfer', 'transfer_id', () => other],
    ['the split', 'split_id', () => null],
  ])('changes with %s of one row, and is the old one again with the old value', async (_name, column, value) => {
    const version = await me.version(side)
    const set = (to: unknown) => t.owner.query(`update ekakeibo.transactions set ${column} = $2 where id = $1`, [fee, to])
    const { rows: before } = await t.owner.query<{ old: unknown }>(
      `select ${column}::text as old from ekakeibo.transactions where id = $1`,
      [fee],
    )
    await set(value())
    // The row that was opened is the side: the other one still belongs to it, or not any more.
    expect(await me.version(side)).not.toBe(version)
    await set(before[0]!.old)
    expect(await me.version(side)).toBe(version)
  })

  test('changes with who wrote the note of a part', async () => {
    const version = await me.version(side)
    await t.owner.query('update ekakeibo.transactions set part_note_author_id = null where id = $1', [side])
    expect(await me.version(side)).not.toBe(version)
  })

  test('comes with everything that the drawer shows, also for a payment that is not split', async () => {
    const id = await me.make('POST', 'transactions', payment({ amount: '-9.00', note: 'Kites', categoryId: fun }))
    const into = await me.make('POST', 'transactions', payment({ accountId: jar, amount: '9.00' }))
    const whole = await read(id)
    expect(whole).toMatchObject({
      version: expect.any(String) as unknown,
      description: 'To the jar',
      note: 'Kites',
      money: { amount: '-9.00', currency: 'CAD' },
      other: null,
      parts: [{ id, amount: '-9.00', categoryId: fun, note: null, isTransfer: false }],
    })
    await me.make('PUT', `transactions/${id}/transfer`, { transactionId: into })
    const paired = await read(id)
    expect(paired.other).toEqual({ date: '2030-06-10', accountName: 'Jar', money: { amount: '9.00', currency: 'CAD' } })
    expect(paired.parts[0]!.isTransfer).toBe(true)
    expect(paired.version).not.toBe(whole.version)
  })
})

describe('what was saved elsewhere stays', () => {
  test('a split made elsewhere, when a payment is split from an old view', async () => {
    const id = await me.make('POST', 'transactions', payment({ amount: '-10.00' }))
    const old = await me.version(id)
    const split = (first: string, note: string) => ({
      parts: [{ id, amount: first, categoryId: food, note }, { amount: first === '-6.00' ? '-4.00' : '-7.00', categoryId: null }],
    })
    await me.make('PUT', `transactions/${id}/split`, { ...split('-6.00', 'From the phone'), version: old })
    const before = await rows()
    for (const request of [
      () => me.request('PATCH', `transactions/${id}`, { ...payment({ amount: '-10.00', ...split('-3.00', 'From the laptop') }), version: old }),
      () => me.request('PUT', `transactions/${id}/split`, { ...split('-3.00', 'From the laptop'), version: old }),
      // As a payment that is not split.
      () => me.request('PATCH', `transactions/${id}`, { ...payment({ amount: '-10.00' }), version: old }),
    ]) {
      expect(await answer(await request())).toEqual(CHANGED)
    }
    expect(await rows()).toEqual(before)
  })

  test('a note that a member wrote, when the owner saves or joins with a changed note', async () => {
    const friend = await t.person('friend')
    const group = await me.make('POST', 'groups', { name: 'Home' })
    await join(me, group, friend)
    await me.make('PUT', `accounts/${daily}/shares/${group}/${friend.id}`)
    const version = await me.version(side)
    await friend.make('PUT', `transactions/${fee}/part-note`, { note: 'From the friend' })
    const before = await rows()
    for (const more of [
      { description: 'Sent', note: 'Sunday', parts: parts() },
      { note: 'Sunday; Rice', parts: null },
      { parts: null },
    ]) {
      expect(await answer(await me.request('PATCH', `transactions/${side}`, { ...payment(more), version }))).toEqual(CHANGED)
    }
    expect(await rows()).toEqual(before)
    expect((await read(side)).parts.map((part) => part.note)).toEqual(['Rice', 'From the friend'])
  })
})

describe('category and notes on an account of somebody else', () => {
  let member: Visitor
  let group: string
  beforeEach(async () => {
    member = await t.person('member')
    group = await me.make('POST', 'groups', { name: 'Home' })
    await join(me, group, member)
    await me.make('PUT', `accounts/${daily}/shares/${group}/${member.id}`)
  })

  const sharedOf = (id: string) => member.get<SharedPayment>(`transactions/${id}`)
  /** The request of the drawer: what is to be, and what was there when it opened. */
  const saveFrom = (seen: SharedPayment, to: { categoryId?: string | null; note?: string | null; partNote?: string | null }) => {
    const before = { categoryId: seen.categoryId, note: seen.note ?? null, partNote: seen.partNote ?? null }
    return member.request('PUT', `transactions/${seen.id}/category-and-notes`, { ...before, ...to, seen: before })
  }

  test('one payment is read as the list shows it', async () => {
    expect(await sharedOf(side)).toEqual({
      id: side,
      date: '2030-06-10',
      description: 'To the jar',
      categoryId: null,
      accountId: daily,
      accountName: 'Daily',
      money: { amount: '-100.00', currency: 'CAD' },
      isMine: false,
      isNote: false,
      splitsToAdjust: false,
      splitId: expect.any(String) as unknown,
      // Only that it is one: the jar is not shared.
      transfer: {},
      note: 'Saturday',
      noteBy: expect.stringMatching(/^me/) as unknown,
      partNote: 'Rice',
      partNoteBy: expect.stringMatching(/^me/) as unknown,
    })
  })

  test('all three are saved in one, and a note of somebody else that stays is not written', async () => {
    const before = await sharedOf(fee)
    expect(await answer(await saveFrom(before, { categoryId: fun, partNote: ' Fee ' }))).toEqual([204, ''])
    const after = await sharedOf(fee)
    expect(after).toMatchObject({ categoryId: fun, partNote: 'Fee', note: 'Saturday', noteBy: before.noteBy })
    expect(after.partNoteBy).toBeUndefined()
    // Without any change, as when saving as it opened.
    expect((await saveFrom(after, {})).status).toBe(204)
    expect(await sharedOf(fee)).toEqual(after)
  })

  test.each([
    ['the category', () => me.make('PUT', `transactions/${fee}/category`, { categoryId: fun })],
    ['the note', () => me.make('PUT', `transactions/${fee}/note`, { note: 'Sunday' })],
    ['the note of the part', () => me.make('PUT', `transactions/${fee}/part-note`, { note: 'Bank' })],
  ])('refused if %s was changed since it opened, and nothing is half saved', async (_name, change) => {
    const seen = await sharedOf(fee)
    await change()
    const before = await rows()
    for (const to of [{ categoryId: null, partNote: 'Mine' }, {}]) {
      expect(await answer(await saveFrom(seen, to))).toEqual(CHANGED)
    }
    expect(await rows()).toEqual(before)
  })

  test('a try whose answer got lost is noticed when it is sent again', async () => {
    const seen = await sharedOf(fee)
    expect((await saveFrom(seen, { partNote: 'Fee' })).status).toBe(204)
    // Typed back to what was there, and saved once more.
    expect(await answer(await saveFrom(seen, {}))).toEqual(CHANGED)
    expect((await sharedOf(fee)).partNote).toBe('Fee')
  })

  test('the rights are as for each alone, and one that is refused leaves all as it was', async () => {
    const ownCategory = await member.make('POST', 'categories', { code: 'Outflow:Own', item: 'Own', category: 'Own', kind: 'spending' })
    const seen = await sharedOf(fee)
    const before = await rows()
    for (const to of [
      // The note of the payment is the owner's.
      { categoryId: fun, partNote: 'Mine', note: 'Taken' },
      { categoryId: fun, note: null },
      // Not a category of one's own.
      { categoryId: ownCategory, partNote: 'Mine' },
    ]) {
      expect(await answer(await saveFrom(seen, to))).toEqual([404, { error: 'not_found' }])
    }
    expect(await rows()).toEqual(before)
    // Without what was seen, or without saying what the category is to be, nothing is saved.
    const path = `transactions/${fee}/category-and-notes`
    expect((await member.request('PUT', path, { categoryId: fun })).status).toBe(400)
    expect((await member.request('PUT', path, { note: 'x', seen: { categoryId: food, note: 'Saturday', partNote: null } })).status).toBe(400)
    expect(await rows()).toEqual(before)

    await me.make('DELETE', `accounts/${daily}/shares/${group}/${member.id}`)
    expect((await member.request('GET', `transactions/${fee}`)).status).toBe(404)
    expect((await saveFrom(seen, { categoryId: fun })).status).toBe(404)
    expect(await rows()).toEqual(before)
  })

  test('a note for a part of a payment that was made one again meanwhile is refused as changed', async () => {
    const seen = await sharedOf(side)
    const unnoted = { ...seen, partNote: undefined }
    await me.make('PUT', `transactions/${side}/part-note`, { note: null })
    await me.make('DELETE', `transactions/${side}/split`, { version: await me.version(side) })
    expect(await answer(await saveFrom(unnoted, { partNote: 'Mine' }))).toEqual(CHANGED)
  })

  test('a change of the owner at the same moment is not written over', async () => {
    const seen = await sharedOf(fee)
    const [response] = await atTheSameMoment(
      [() => saveFrom(seen, { categoryId: fun })],
      (query) => query('update ekakeibo.transactions set category_id = null where id = $1', [fee]),
    )
    expect(await answer(response!)).toEqual(CHANGED)
    expect((await sharedOf(fee)).categoryId).toBeNull()
  })

  test('nor the other way round', async () => {
    const version = await me.version(fee)
    const [response] = await atTheSameMoment(
      [() => me.request('PUT', `transactions/${side}/split`, { parts: parts(), version })],
      (query) => query(`update ekakeibo.transactions set part_note = 'From the member' where id = $1`, [fee]),
    )
    expect(await answer(response!)).toEqual(CHANGED)
  })
})
