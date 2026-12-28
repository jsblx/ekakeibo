import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import type { Seen, Split, Wanted } from '../../app/data/transfer-types.ts'
import type { SharedPayment } from '../../app/data/types.ts'
import { isRefused, problems, SPLIT, WHOLE, type Action, type Side, type World } from '../combine-cases.ts'
import { Drawer } from './drawer.ts'
import { createTestApp, join, randomAddress, type Method, type TestApp, type Visitor } from './test-app.ts'

// A payment that is saved from two places, and a change that is sent again after its answer got lost.

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(() => t?.drop())

let me: Visitor
let daily: string
let food: string
let fun: string
let id: string

beforeEach(async () => {
  me = await t.person('me')
  daily = await me.make('POST', 'accounts', { name: 'Daily', currency: 'CAD' })
  const category = (item: string) =>
    me.make('POST', 'categories', { code: `Outflow:${item}`, item, category: 'Living', kind: 'spending' })
  ;[food, fun] = [await category('Food'), await category('Fun')]
  id = await me.make('POST', 'transactions', payment())
})

const payment = (more: object = {}) => ({
  accountId: daily,
  date: '2030-06-10',
  description: 'Market',
  amount: '-10.00',
  categoryId: food,
  ...more,
})
const read = () => me.get<Split>(`transactions/${id}/split`)

/** Every row of the person as it is in the database, and every key that is kept. */
const everything = async () => [
  (await t.owner.query('select * from ekakeibo.transactions where owner_id = $1 order by seq', [me.id])).rows as unknown[],
  (await t.owner.query('select * from ekakeibo.saved_requests where person_id = $1 order by key', [me.id])).rows as unknown[],
]

/** What a drawer keeps of the payment as it opens. */
async function open(): Promise<Seen> {
  const now = await read()
  const { other } = now
  return {
    date: now.date,
    description: now.description,
    accountId: now.accountId,
    note: now.note,
    rows: now.parts.map((part) => ({
      id: part.id,
      amount: part.amount,
      categoryId: part.categoryId,
      note: part.note,
      transfer: part.transfer ?? (other ? `${other.date}|${other.accountName}|${other.money.amount}` : null),
    })),
  }
}

const send = (method: Method, path: string, body: object, key: string = randomUUID(), by = me) =>
  by.request(method, path, body, { 'Idempotency-Key': key })
const patch = (seen: Seen, more: Partial<Wanted>, key?: string, rest: object = {}) =>
  send('PATCH', `transactions/${id}`, { seen, wanted: { ...seen, ...more }, ...rest }, key)
const rowOf = (row: string, amount: string, categoryId: string | null, note: string | null = null) => ({
  id: row, amount, categoryId, note,
})
/** Splits the payment into 6 and 4, both Food, and gives the second part. */
async function cut(first: string | null = null, second: string | null = null) {
  const other = randomUUID()
  const rows = [rowOf(id, '-6.00', food, first), rowOf(other, '-4.00', food, second)]
  expect((await patch(await open(), { rows })).status).toBe(204)
  return other
}

test('changes that do not conflict are both kept, also a split made meanwhile', async () => {
  const opened = await open()
  const added = randomUUID()
  expect((await patch(await open(), { rows: [rowOf(id, '-6.00', food), rowOf(added, '-4.00', fun)] })).status).toBe(204)
  expect((await patch(opened, { description: 'Big shop', note: 'Saturday' })).status).toBe(204)
  expect(await read()).toMatchObject({
    description: 'Big shop',
    note: 'Saturday',
    parts: [
      { id, amount: '-6.00', categoryId: food },
      { id: added, amount: '-4.00', categoryId: fun },
    ],
  })
})

test('changes that conflict are refused, and nothing is written, nor is the try kept', async () => {
  const opened = await open()
  await patch(await open(), { description: 'Theirs' })
  const before = await everything()
  const key = randomUUID()
  for (let i = 0; i < 2; i++) expect((await patch(opened, { description: 'Mine', note: 'Sunday' }, key)).status).toBe(409)
  expect(await everything()).toEqual(before)
})

test('a change that is sent again is saved once, and not over what was changed since', async () => {
  const opened = await open()
  const key = randomUUID()
  const wanted = { rows: [rowOf(id, '-6.00', food), rowOf(randomUUID(), '-4.00', fun)] }
  expect((await patch(opened, wanted, key)).status).toBe(204)
  expect((await patch(opened, wanted, key)).status).toBe(204)
  expect((await read()).parts).toHaveLength(2)
  await patch(await open(), { description: 'Theirs' })
  expect((await patch(opened, wanted, key)).status).toBe(204)
  expect((await read()).description).toBe('Theirs')
})

test('a new part whose id is taken is refused as changed, also by a payment of somebody else', async () => {
  const stranger = await t.person('stranger')
  const account = await stranger.make('POST', 'accounts', { name: 'Theirs', currency: 'CAD' })
  const taken = [
    await me.make('POST', 'transactions', payment()),
    await stranger.make('POST', 'transactions', payment({ accountId: account, categoryId: null })),
  ]
  const before = await everything()
  for (const other of taken) {
    const response = await patch(await open(), { rows: [rowOf(id, '-6.00', food), rowOf(other, '-4.00', food)] })
    expect([response.status, await response.json()]).toEqual([409, { error: 'changed' }])
  }
  expect(await everything()).toEqual(before)
})

test('a note that stays keeps its writer, and so does one that is only put together', async () => {
  const other = await cut('Rice')
  await t.owner.query('update ekakeibo.transactions set part_note_author_id = null where id = $1', [id])
  const authors = async () =>
    (await t.owner.query<{ by: string | null }>(
      'select coalesce(part_note_author_id, note_author_id) as by from ekakeibo.transactions where id = $1', [id],
    )).rows[0]!.by
  expect((await patch(await open(), { description: 'Big shop' })).status).toBe(204)
  expect(await authors()).toBeNull()
  expect((await patch(await open(), { note: 'Rice', rows: [rowOf(id, '-10.00', food)] })).status).toBe(204)
  expect(await authors()).toBeNull()
  expect((await me.request('GET', `transactions/${other}/split`)).status).toBe(404)
  expect((await patch(await open(), { note: 'Mine' })).status).toBe(204)
  expect(await authors()).toBe(me.id)
})

test('parts are not joined into a note that is too long, and nothing is written', async () => {
  await cut('Rice')
  await me.make('PUT', `transactions/${id}/note`, { note: 'x'.repeat(4999) })
  const before = await everything()
  const response = await patch(await open(), { note: `${'x'.repeat(4999)}; Rice`, rows: [rowOf(id, '-10.00', food)] })
  expect([response.status, await response.json()]).toEqual([409, { error: 'notes_too_long' }])
  expect(await everything()).toEqual(before)
})

test('the largest payment with the longest notes can be saved', async () => {
  // The most bytes that a character of a note can take.
  const note = '\u20ac'.repeat(80)
  const rows = Array.from({ length: 50 }, (_, i) => rowOf(i ? randomUUID() : id, '-0.20', food, note))
  expect((await patch(await open(), { note: '\u20ac'.repeat(5000), rows })).status).toBe(204)
  const earlier = Array.from({ length: 1000 }, () => randomUUID())
  expect((await patch(await open(), { description: 'Big shop' }, undefined, { earlier })).status).toBe(204)
  expect(await read()).toMatchObject({ description: 'Big shop', parts: { length: 50 } })
})

test('both states are checked like all input, and nothing may be left out', async () => {
  const seen = await open()
  const other = await me.make('POST', 'accounts', { name: 'Other', currency: 'CAD' })
  const stranger = await t.person('stranger')
  const theirs = await stranger.make('POST', 'accounts', { name: 'Theirs', currency: 'CAD' })
  const theirCategory = await stranger.make('POST', 'categories', { code: 'x', item: 'x', category: 'x', kind: 'spending' })
  const before = await everything()
  const [first] = seen.rows
  const two = (one: string, second: string) => [rowOf(id, one, food), rowOf(randomUUID(), second, food)]
  const status = async (body: object) => (await send('PATCH', `transactions/${id}`, body)).status
  const without = (state: object, name: string) => ({ ...state, [name]: undefined })
  for (const [body, expected] of [
    [{ seen }, 400],
    [{ seen, wanted: without(seen, 'note') }, 400],
    [{ seen: without(seen, 'note'), wanted: seen }, 400],
    [{ seen, wanted: { ...seen, rows: [without(first!, 'note')] } }, 400],
    [{ seen, wanted: { ...seen, rows: [without(first!, 'categoryId')] } }, 400],
    [{ seen: { ...seen, rows: [without(first!, 'transfer')] }, wanted: seen }, 400],
    [{ seen, wanted: { ...seen, rows: [{ ...first, note: 'On no part' }] } }, 400],
    [{ seen, wanted: { ...seen, rows: [] } }, 400],
    [{ seen, wanted: { ...seen, rows: [first, first] } }, 400],
    [{ seen, wanted: { ...seen, rows: two('-6.00', '4.00') } }, 400],
    [{ seen, wanted: { ...seen, rows: two('-10.00', '0.00') } }, 400],
    [{ seen, wanted: { ...seen, rows: two('-6.001', '-3.999') } }, 400],
    [{ seen, wanted: { ...seen, description: ' ' } }, 400],
    [{ seen, wanted: { ...seen, date: '2030-02-31' } }, 400],
    [{ seen, wanted: { ...seen, note: 'x'.repeat(5001) } }, 400],
    [{ seen, wanted: { ...seen, rows: [{ ...first, note: null, categoryId: theirCategory }] } }, 404],
    [{ seen, wanted: { ...seen, accountId: theirs } }, 404],
    [{ seen: { ...seen, accountId: theirs }, wanted: { ...seen, accountId: other } }, 409],
    [{ seen, wanted: seen, earlier: 'x' }, 400],
    [{ seen, wanted: seen, earlier: ['x'] }, 400],
    [{ seen, wanted: seen, earlier: Array.from({ length: 1001 }, () => randomUUID()) }, 400],
  ] as const) {
    expect(await status(body), JSON.stringify(body).slice(0, 300)).toBe(expected)
  }
  const key = randomUUID()
  expect((await patch(seen, { note: 'Mine' }, key, { earlier: [key] })).status).toBe(400)
  expect(await everything()).toEqual(before)
})

describe('everything here with everything elsewhere', () => {
  const pairs = ([['whole', WHOLE], ['split', SPLIT]] as const).flatMap(([kind, actions]) =>
    actions
      .filter((one) => one.to)
      .map((one) => [kind, one.name, one, actions] as const),
  )
  test.each(pairs)('%s: %s here', async (kind, _name, one, actions) => {
    const account = (name: string, currency: string) => me.make('POST', 'accounts', { name, currency })
    const category = (item: string) =>
      me.make('POST', 'categories', { code: `Outflow:${item}`, item, category: 'Living', kind: 'spending' })
    const world: World = {
      accounts: [await account('One', 'CAD'), await account('Two', 'CAD')],
      foreign: [await account('Peso', 'PHP'), await account('Peso 2', 'PHP')],
      categories: [await category('Gifts'), await category('Toys')],
      newId: randomUUID,
    }
    const jar = await account('Jar', 'CAD')
    const parts = [['-60.00', 'Rice'], ['-40.00', null], ['-5.00', null]].map(([amount, note]) => ({ amount, note, categoryId: food }))
    for (const other of actions) {
      // Requests are limited for each address.
      me.address = randomAddress()
      id = await me.make('POST', 'transactions', {
        ...payment({ note: 'Saturday' }),
        ...(kind === 'split' ? { amount: '-105.00', parts } : { amount: '-100.00' }),
      })
      const base = await open()
      const after = (action: Action, side: Side) => action.to!(base, side, world)
      if (other.to) {
        expect((await patch(base, after(other, 1))).status).toBe(204)
      } else {
        const { id: side, amount } = base.rows[other.pairs!]!
        const into = await me.make('POST', 'transactions', payment({ accountId: jar, amount: amount.replace('-', '') }))
        await me.make('PUT', `transactions/${side}/transfer`, { transactionId: into })
      }
      const theirs = await open()
      const before = await everything()
      const mine = after(one, 0)
      const { status } = await patch(base, mine)
      const pair = `${one.name} here, ${other.name} elsewhere`
      if (isRefused(kind, one.name, other.name)) {
        expect(status, pair).toBe(409)
        expect(await everything(), pair).toEqual(before)
      } else {
        expect(status, pair).toBe(204)
        expect(problems(base, mine, theirs, await open()), pair).toEqual([])
      }
    }
  })
})

/** Sends what the drawer here shows, after something was changed elsewhere, and expects it to be refused. */
async function isRefusedWhole(here: Drawer) {
  const before = await everything()
  expect(await here.save()).toBe(409)
  expect(await everything()).toEqual(before)
}
/** Says that the payment is exactly what a drawer shows. */
async function isAsShown(here: Drawer) {
  const plain = ({ rows, ...payment }: Wanted) => ({
    ...payment,
    rows: rows.map(({ id: row, amount, categoryId, note }) => ({ id: row, amount: Number(amount), categoryId, note })),
  })
  expect(plain(await open())).toEqual(plain(here.shown()))
}

describe('what was found before, as the drawer sends it', () => {
  /** 100.00 under Food, with parts of 60.00 and 40.00 if it is split. */
  const start = async (more: object = {}) => {
    id = await me.make('POST', 'transactions', payment({ amount: '-100.00', ...more }))
    return Drawer.open(me, id)
  }
  const parts = (first: string | null = null) => ({
    parts: [
      { amount: '-60.00', categoryId: food, note: first },
      { amount: '-40.00', categoryId: food },
    ],
  })
  const elsewhere = async (change: (there: Drawer) => Drawer) =>
    expect(await change(await Drawer.open(me, id)).save()).toBe(204)

  test('a note or a category for part 1, once the parts are joined elsewhere, is refused', async () => {
    for (const fields of [{ note: 'Rice' }, { categoryId: fun }]) {
      const here = await start(parts())
      await elsewhere((there) => there.join())
      await isRefusedWhole(here.part(0, fields))
    }
  })

  test('parts of 60 and 40, both Food: part 1 becomes Gifts elsewhere, and joining here is refused', async () => {
    const here = await start(parts())
    await elsewhere((there) => there.part(0, { categoryId: fun }))
    here.join()
    expect(here.shown().rows).toMatchObject([{ amount: '-100.00', categoryId: food }])
    await isRefusedWhole(here)
  })

  test('joined with the note "X", which arrived; put back to the joined text, that is what is saved', async () => {
    const here = (await start(parts('Rice'))).join()
    expect(here.draft.note).toBe('Rice')
    expect(await here.edit({ note: 'X' }).save('answer lost')).toBe(204)
    expect((await read()).note).toBe('X')
    expect(await here.edit({ note: 'Rice' }).save()).toBe(204)
    await isAsShown(here)
    expect((await read()).note).toBe('Rice')
  })

  test.each([
    ['part note', (here: Drawer) => here.part(0, { note: 'Rice2' }), (here: Drawer) => here.part(0, { note: 'Rice' })],
    ['note', (here: Drawer) => here.edit({ note: 'Sunday' }), (here: Drawer) => here.edit({ note: 'Saturday' })],
  ])('a changed %s that arrived, typed back and then joined, gives "Saturday; Rice"', async (_name, change, back) => {
    const here = await start({ note: 'Saturday', ...parts('Rice') })
    expect(await change(here).save('answer lost')).toBe(204)
    back(here).join()
    expect(here.draft.note).toBe('Saturday; Rice')
    expect(await here.save()).toBe(204)
    await isAsShown(here)
  })

  test('100 under Food is split into 60 Food and 40 Fun, but became Gifts elsewhere: refused', async () => {
    const here = await start()
    const gifts = await me.make('POST', 'categories', { code: 'Outflow:Gifts', item: 'Gifts', category: 'Living', kind: 'spending' })
    await elsewhere((there) => there.edit({ categoryId: gifts }))
    here.split().part(0, { amount: '60.00' }).part(1, { amount: '40.00', categoryId: fun })
    await isRefusedWhole(here)
  })
})

describe('after a lost answer', () => {
  const start = async () => {
    id = await me.make('POST', 'transactions', payment({
      note: 'Saturday',
      parts: [{ amount: '-6.00', categoryId: food, note: 'Rice' }, { amount: '-4.00', categoryId: fun }],
    }))
    return Drawer.open(me, id)
  }
  const elsewhere = async (change: (there: Drawer) => Drawer) =>
    expect(await change(await Drawer.open(me, id)).save()).toBe(204)
  const wanteds = async () =>
    (await t.owner.query<{ wanted: unknown }>('select wanted from ekakeibo.saved_requests where person_id = $1', [me.id])).rows

  test.each(['answer lost', 'on its way'] as const)('the same change again is saved once: %s', async (fate) => {
    const here = (await start()).edit({ description: 'Big shop' }).type({ type: 'add-part' }).part(2, { amount: '2' }).edit({ amount: '12' })
    await here.save(fate)
    expect(await here.save()).toBe(204)
    await isAsShown(here)
    const before = await everything()
    expect((await here.arrive()).status).toBe(204)
    expect(await everything()).toEqual(before)
  })

  // Each is something else than what the first try asked for.
  const later: [string, (here: Drawer) => Drawer][] = [
    ['another name', (here) => here.edit({ description: 'Second' })],
    ['all of it taken back', (here) => here.edit({ description: 'Market', note: 'Saturday' }).part(0, { note: 'Rice' })],
    ['joined', (here) => here.join()],
    ['joined and split again', (here) => here.join().split().part(1, { note: 'Oats' })],
    ['a part more', (here) => here.type({ type: 'add-part' }).part(2, { amount: '1' }).edit({ amount: '11' })],
  ]
  test.each(later.flatMap(([name, change]) => (['answer lost', 'on its way'] as const).map((fate) => [name, fate, change] as const)))(
    '%s, when the first try was: %s',
    async (_name, fate, change) => {
      const here = (await start()).edit({ description: 'First', note: 'Sunday' }).part(0, { note: 'Oil' })
      await here.save(fate)
      const late = here.arrive
      expect(await change(here).save()).toBe(204)
      await isAsShown(here)
      // The first one comes at last, or once more: it writes nothing.
      const before = await everything()
      expect((await late()).status).toBe(204)
      expect(await everything()).toEqual(before)
    },
  )

  test('joined, which arrived, and then split again: the parts are there as they were', async () => {
    const here = await start()
    const { rows } = here.shown()
    expect(await here.join().save('answer lost')).toBe(204)
    expect((await read()).parts).toHaveLength(1)
    expect(await here.split().save()).toBe(204)
    await isAsShown(here)
    expect((await open()).rows).toMatchObject(rows)
  })

  test('split, which arrived, and then joined again: one payment as it was', async () => {
    const here = (await Drawer.open(me, id)).split().part(0, { amount: '6' }).part(1, { amount: '4', note: 'Oats' })
    expect(await here.save('answer lost')).toBe(204)
    expect(await here.join().save()).toBe(204)
    await isAsShown(here)
    expect(await read()).toMatchObject({ note: 'Oats', parts: [{ id, amount: '-10.00', categoryId: null }] })
  })

  test('without its first part, which arrived, and then joined, split and changed again', async () => {
    id = await me.make('POST', 'transactions', payment({
      parts: [{ amount: '-5.00', categoryId: food }, { amount: '-3.00', categoryId: fun, note: 'Kite' }, { amount: '-2.00', categoryId: null }],
    }))
    const here = (await Drawer.open(me, id)).type({ type: 'remove-part', key: 0 }).edit({ amount: '5' })
    expect(await here.save('answer lost')).toBe(204)
    // The part that was opened is gone, and joining brings it back as the whole payment.
    expect(await here.join().save('answer lost')).toBe(204)
    await isAsShown(here)
    expect(await here.split().part(1, { note: 'Kites' }).save('answer lost')).toBe(204)
    id = here.shown().rows[0]!.id
    await isAsShown(here)
    expect((await read()).parts).toHaveLength(2)
    expect(await here.edit({ description: 'Big shop' }).save()).toBe(204)
    await isAsShown(here)
  })

  test('a whole payment whose own row went with the split that arrived is still found', async () => {
    const here = (await Drawer.open(me, id)).split().type({ type: 'add-part' }, { type: 'remove-part', key: 0 })
    here.part(1, { amount: '6' }).part(2, { amount: '4' })
    expect(await here.save('answer lost')).toBe(204)
    expect(await here.edit({ note: 'Second' }).save()).toBe(204)
    id = here.shown().rows[0]!.id
    await isAsShown(here)
  })

  test.each<[string, ['answer lost' | 'on its way', 'answer lost' | 'on its way']]>([
    ['neither arrived', ['on its way', 'on its way']],
    ['the first arrived', ['answer lost', 'on its way']],
    ['the second arrived', ['on its way', 'answer lost']],
    ['both arrived', ['answer lost', 'answer lost']],
  ])('two lost tries, of which %s', async (_name, [first, second]) => {
    const here = (await start()).edit({ note: 'One' })
    await here.save(first)
    const late = [here.arrive]
    await here.edit({ note: 'Two', description: 'Two' }).save(second)
    late.push(here.arrive)
    expect(await here.edit({ note: 'Saturday', description: 'Three' }).save()).toBe(204)
    await isAsShown(here)
    const before = await everything()
    for (const arrive of late) expect((await arrive()).status).toBe(204)
    expect(await everything()).toEqual(before)
  })

  test('what a third person changed in between stays, or the save is refused', async () => {
    const here = (await start()).edit({ description: 'First' })
    expect(await here.save('answer lost')).toBe(204)
    await elsewhere((there) => there.edit({ note: 'From elsewhere' }))
    expect(await here.part(1, { note: 'Kite' }).save('answer lost')).toBe(204)
    expect(await read()).toMatchObject({ description: 'First', note: 'From elsewhere', parts: [{}, { note: 'Kite' }] })
    // Put back elsewhere to what it was at the start: that is a change since, too.
    await elsewhere((there) => there.edit({ description: 'Market' }))
    expect(await here.part(1, { note: 'Kites' }).save('answer lost')).toBe(204)
    expect(await read()).toMatchObject({ description: 'Market', note: 'From elsewhere', parts: [{}, { note: 'Kites' }] })
    await isRefusedWhole(here.edit({ description: 'Second' }))
  })

  test('a change that ended a transfer cannot be taken back, as that does not make it again', async () => {
    const jar = await me.make('POST', 'accounts', { name: 'Jar', currency: 'CAD' })
    const into = await me.make('POST', 'transactions', payment({ accountId: jar, amount: '10.00' }))
    await me.make('PUT', `transactions/${id}/transfer`, { transactionId: into })
    const here = await Drawer.open(me, id)
    expect(await here.edit({ amount: '12' }).save('answer lost')).toBe(204)
    expect((await read()).parts[0]!.isTransfer).toBe(false)
    await isRefusedWhole(here.edit({ amount: '10.00' }))
  })

  test('two tries at the same moment are saved one after the other', async () => {
    const here = (await start()).edit({ description: 'First' })
    await here.save('on its way')
    const first = here.arrive
    here.edit({ description: 'Second' })
    const [late, second] = await Promise.all([first(), here.save()])
    expect([late.status, second]).toEqual([204, 204])
    await isAsShown(here)
  })

  test('the state that a try asked for is kept with its key for 7 days, and no route returns it', async () => {
    const here = (await start()).edit({ note: 'Only in the state' })
    expect(await here.save('answer lost')).toBe(204)
    expect(await wanteds()).toEqual([{ wanted: expect.objectContaining({ note: 'Only in the state' }) as unknown }])
    await elsewhere((there) => there.edit({ note: 'Other' }))
    await t.owner.query('delete from ekakeibo.saved_requests where wanted is null')
    for (const path of ['transactions', `transactions/${id}`, `transactions/${id}/split`]) {
      expect(await (await me.request('GET', path)).text()).not.toContain('Only in the state')
    }
    await t.owner.query(`update ekakeibo.saved_requests set saved_at = now() - interval '8 days' where person_id = $1`, [me.id])
    await elsewhere((there) => there.edit({ note: 'Another' }))
    expect(await wanteds()).toHaveLength(1)
  })

  test('opened from a filtered list without a connection, it is saved once there is one', async () => {
    await start()
    await elsewhere((there) => there.part(1, { note: 'Candles' }))
    const { items } = await me.get<{ items: Parameters<typeof Drawer.openListed>[1][] }>(`transactions?category=${fun}`)
    expect(items).toHaveLength(1)
    const here = await Drawer.openListed(me, items[0]!)
    expect(here.shown()).toEqual((await Drawer.open(me, id)).shown())
    expect(await here.part(0, { note: 'Oil' }).save()).toBe(204)
    await isAsShown(here)
  })
})

test.each<[string, Method, () => string]>([
  ['the deletion', 'DELETE', () => `transactions/${id}`],
  ['ending a transfer', 'DELETE', () => `transactions/${id}/transfer`],
])('%s is not refused when it is sent again', async (_name, method, path) => {
  const jar = await me.make('POST', 'accounts', { name: 'Jar', currency: 'CAD' })
  const into = await me.make('POST', 'transactions', payment({ accountId: jar, amount: '10.00' }))
  const pair = randomUUID()
  for (let i = 0; i < 2; i++) {
    expect((await send('PUT', `transactions/${id}/transfer`, { transactionId: into }, pair)).status).toBe(204)
  }
  const { version } = await read()
  const key = randomUUID()
  for (let i = 0; i < 2; i++) expect((await send(method, path(), { version }, key)).status).toBe(204)
})

test('changing or deleting an entry in no account is not refused when it is sent again', async () => {
  const entry = { date: '2030-06-10', description: 'Lent', amount: '-5.00', currency: 'CAD', categoryId: null }
  const lent = await me.make('POST', 'loose-entries', entry)
  const version = async () => (await me.get<{ version: string }>(`loose-entries/${lent}`)).version
  const old = await version()
  const key = randomUUID()
  const change = { ...entry, description: 'Lent to Sam', version: old }
  for (let i = 0; i < 2; i++) expect((await send('PATCH', `loose-entries/${lent}`, change, key)).status).toBe(204)
  // Another change from the old state is refused as before.
  expect((await send('PATCH', `loose-entries/${lent}`, change)).status).toBe(409)
  const [deletion, now] = [randomUUID(), await version()]
  for (let i = 0; i < 2; i++) expect((await send('DELETE', `loose-entries/${lent}`, { version: now }, deletion)).status).toBe(204)
  expect((await me.request('GET', `loose-entries/${lent}`)).status).toBe(404)
})

test('giving an entry in no account an account is not refused when it is sent again, and saves one payment', async () => {
  const entry = { date: '2030-06-10', description: 'Lent', amount: '-5.00', currency: 'CAD', categoryId: null }
  const lend = async () => {
    const lent = await me.make('POST', 'loose-entries', entry)
    const { version } = await me.get<{ version: string }>(`loose-entries/${lent}`)
    return { path: `loose-entries/${lent}/move`, body: { ...entry, currency: undefined, accountId: daily, version } }
  }
  const { path, body } = await lend()
  const key = randomUUID()
  expect((await send('POST', path, body, key)).status).toBe(201)
  const before = await everything()
  expect(before[0]).toHaveLength(2)
  expect((await send('POST', path, body, key)).status).toBe(204)
  expect(await everything()).toEqual(before)
  // Another change, or the same without its key, finds no entry any more and saves nothing.
  expect((await send('POST', path, { ...body, description: 'Lent to Sam' })).status).toBe(404)
  expect((await me.request('POST', path, body)).status).toBe(404)
  expect(await everything()).toEqual(before)

  // The first try is still being saved when the second comes.
  const again = await lend()
  const both = randomUUID()
  const twice = await Promise.all([1, 2].map(() => send('POST', again.path, again.body, both)))
  expect(twice.map((one) => one.status).sort()).toEqual([201, 204])
  expect((await everything())[0]).toHaveLength(3)

  // One that is refused keeps no key, so it can still be done.
  const third = await lend()
  const refused = randomUUID()
  expect((await send('POST', third.path, { ...third.body, version: 'old' }, refused)).status).toBe(409)
  expect((await send('POST', third.path, third.body, refused)).status).toBe(201)
  expect((await everything())[0]).toHaveLength(4)
})

test('the key of one person does nothing for another, who gets nothing of the payment', async () => {
  const key = randomUUID()
  const opened = await open()
  await patch(opened, { description: 'Mine' }, key)
  const stranger = await t.person('stranger')
  const own = await stranger.make('POST', 'accounts', { name: 'Own', currency: 'CAD' })
  const { version } = await read()
  const body = { seen: opened, wanted: opened }
  expect((await send('PATCH', `transactions/${id}`, body, key, stranger)).status).toBe(404)
  // Not even with states on an account of their own, and with the key of the try that arrived.
  const moved = { seen: { ...opened, accountId: own }, wanted: { ...opened, accountId: own }, earlier: [key] }
  moved.seen.rows = moved.wanted.rows = opened.rows.map((row) => ({ ...row, categoryId: null }))
  expect((await send('PATCH', `transactions/${id}`, moved, randomUUID(), stranger)).status).toBe(404)
  expect((await send('DELETE', `transactions/${id}`, { version }, randomUUID(), stranger)).status).toBe(404)
  stranger.cookie = ''
  expect((await send('PATCH', `transactions/${id}`, body, key, stranger)).status).toBe(401)
  expect((await read()).description).toBe('Mine')
})

describe('category and notes on a shared account', () => {
  let member: Visitor
  beforeEach(async () => {
    member = await t.person('member')
    const group = await me.make('POST', 'groups', { name: 'Home' })
    await join(me, group, member)
    await me.make('PUT', `accounts/${daily}/shares/${group}/${member.id}`)
  })
  const path = () => `transactions/${id}/category-and-notes`
  const seen = () => ({ categoryId: food, note: null, partNote: null })
  const save = (to: object, key?: string, more: object = {}) =>
    send('PUT', path(), { ...seen(), ...to, seen: { ...seen(), splitId: null }, combine: true, ...more }, key, member)

  test('are combined, sent again, and refused only where both changed one', async () => {
    await me.make('PUT', `transactions/${id}/category`, { categoryId: fun })
    const key = randomUUID()
    expect((await save({ note: 'Mine' }, key)).status).toBe(204)
    expect((await save({ note: 'Mine' }, key)).status).toBe(204)
    expect(await read()).toMatchObject({ note: 'Mine', parts: [{ categoryId: fun }] })
    expect((await save({ categoryId: null })).status).toBe(409)
    // The try that arrived is what was seen since.
    expect((await save({ note: 'Mine, still' }, randomUUID(), { earlier: [key] })).status).toBe(204)
    expect((await read()).note).toBe('Mine, still')
    // Without an earlier try, it was changed elsewhere.
    expect((await save({ note: 'Mine, at last' })).status).toBe(409)
  })

  test('an earlier try that did not arrive writes nothing any more, and one taken back is taken back', async () => {
    const [first, second] = [randomUUID(), randomUUID()]
    expect((await save({ note: 'Second' }, second, { earlier: [first] })).status).toBe(204)
    expect((await save({ note: 'First', categoryId: null }, first)).status).toBe(204)
    expect(await read()).toMatchObject({ note: 'Second', parts: [{ categoryId: food }] })
    expect((await save({}, randomUUID(), { earlier: [first, second] })).status).toBe(204)
    expect((await read()).note).toBeNull()
  })

  const shared = () => member.get<SharedPayment>(`transactions/${id}`)
  /** As the drawer of a member sends it, from what it opened with. */
  const saveFrom = (from: SharedPayment, to: object, key?: string, more: object = {}) => {
    const before = { categoryId: from.categoryId, note: from.note ?? null, partNote: from.partNote ?? null }
    const body = { ...before, ...to, combine: true, seen: { ...before, splitId: from.splitId ?? null }, ...more }
    return send('PUT', path(), body, key, member)
  }

  test('a choice for a part never reaches the whole payment, nor the other way round', async () => {
    const asWhole = await shared()
    await cut('Rice')
    const asPart = await shared()
    expect(asPart).toMatchObject({ partNote: 'Rice', splitId: expect.any(String) as unknown })
    const refused = async (from: SharedPayment, ...changes: object[]) => {
      const before = await everything()
      for (const to of changes) expect((await saveFrom(from, to)).status, JSON.stringify(to)).toBe(409)
      expect(await everything()).toEqual(before)
    }
    await refused(asWhole, { categoryId: fun }, { categoryId: fun, note: 'Mine' }, { partNote: 'Mine' })
    // The parts of 6 and 4, both Food, are joined, and "Rice" becomes the note of the payment.
    expect(await (await Drawer.open(me, id)).join().save()).toBe(204)
    const ofPart = [{ categoryId: fun }, { note: 'Mine' }, { categoryId: fun, partNote: null }, { partNote: 'Oil' }]
    await refused(asPart, ...ofPart)
    // Split once more, it is another split, and what was seen of the first one was joined.
    await cut('Rice')
    await refused(asPart, ...ofPart)
    // Another part changed elsewhere is no reason to refuse.
    const other = await cut()
    const again = await shared()
    await me.make('PUT', `transactions/${other}/part-note`, { note: 'Oats' })
    expect((await saveFrom(again, { categoryId: fun })).status).toBe(204)
    expect((await read()).parts).toMatchObject([{ categoryId: fun }, { categoryId: food, note: 'Oats' }])
  })

  test('a note for the whole payment is saved, also if the payment was split meanwhile', async () => {
    // 100 under Food is open, and meanwhile the owner splits it into 60 Food and 40 Fun.
    const start = async () => {
      id = await me.make('POST', 'transactions', payment({ amount: '-100.00' }))
      const opened = await shared()
      const there = (await Drawer.open(me, id)).split().part(0, { amount: '60.00' }).part(1, { amount: '40.00', categoryId: fun })
      return { opened, split: async () => expect(await there.save()).toBe(204) }
    }
    const parts = () => [
      { id, amount: '-60.00', categoryId: food, note: null },
      { amount: '-40.00', categoryId: fun, note: null },
    ]
    const first = await start()
    await first.split()
    expect((await saveFrom(first.opened, { note: 'Saturday' })).status).toBe(204)
    expect(await read()).toMatchObject({ note: 'Saturday', parts: parts() })
    // If both wrote one, it is a conflict as always.
    const before = await everything()
    expect((await saveFrom(first.opened, { note: 'Sunday' })).status).toBe(409)
    expect(await everything()).toEqual(before)

    // The category went to the whole payment with a try whose answer got lost, and is not changed since.
    const second = await start()
    const key = randomUUID()
    expect((await saveFrom(second.opened, { categoryId: null }, key)).status).toBe(204)
    const there = (await Drawer.open(me, id)).split()
    there.part(0, { amount: '60.00', categoryId: food }).part(1, { amount: '40.00', categoryId: fun })
    expect(await there.save()).toBe(204)
    const more = { earlier: [key] }
    expect((await saveFrom(second.opened, { categoryId: null, note: 'Saturday' }, undefined, more)).status).toBe(204)
    expect(await read()).toMatchObject({ note: 'Saturday', parts: parts() })
    // Taken back, it is changed here, and would go to part 1.
    expect((await saveFrom(second.opened, { note: 'Saturday' }, undefined, more)).status).toBe(409)
    // A try that never arrived chose nothing yet, so its category is still to be saved: refused.
    const third = await start()
    await third.split()
    const lost = { earlier: [randomUUID()] }
    expect((await saveFrom(third.opened, { categoryId: null, note: 'Mine' }, undefined, lost)).status).toBe(409)
    expect(await read()).toMatchObject({ note: null, parts: [{ categoryId: food }, { categoryId: fun }] })
  })

  test('has to say all that was seen, and all that is wanted', async () => {
    for (const more of [{ seen: seen() }, { note: undefined }, { partNote: undefined }, { earlier: ['x'] }]) {
      expect((await save({ categoryId: fun }, undefined, more)).status).toBe(400)
    }
    expect((await read()).parts[0]!.categoryId).toBe(food)
  })

  test('the same try twice at the same moment, and two after each other, are not refused', async () => {
    for (let i = 0; i < 5; i++) {
      const key = randomUUID()
      const now = (await member.get<SharedPayment>(`transactions/${id}`)).note ?? null
      const from = { seen: { ...seen(), note: now, splitId: null } }
      const twice = await Promise.all([save({ note: `Try ${i}` }, key, from), save({ note: `Try ${i}` }, key, from)])
      expect(twice.map((one) => one.status)).toEqual([204, 204])
      const next = randomUUID()
      const both = await Promise.all([
        save({ note: `First ${i}` }, next, { seen: { ...from.seen, note: `Try ${i}` } }),
        save({ note: `Second ${i}` }, randomUUID(), { seen: { ...from.seen, note: `Try ${i}` }, earlier: [next] }),
      ])
      expect(both.map((one) => one.status)).toEqual([204, 204])
      expect((await read()).note).toBe(`Second ${i}`)
    }
  })
})
