import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest'
import { MOST_ROWS, type BankRow, type CategoryRule, type ReviewedRow, type SavedImport } from '../../app/data/import-types.ts'
import type { Page, TransactionPage } from '../../app/data/types.ts'
import { createTestApp, type TestApp, type Visitor } from './test-app.ts'

// Importing with a real database. Who may do what is in access.test.ts.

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
  cad = await me.make('POST', 'accounts', { name: 'Chequing', currency: 'CAD' })
  php = await me.make('POST', 'accounts', { name: 'Peso', currency: 'PHP' })
  const category = (item: string) =>
    me.make('POST', 'categories', { code: `Outflow:${item}`, item, category: 'Living', kind: 'spending' })
  ;[food, fun] = [await category('Food'), await category('Fun')]
})

const row = (date: string, amount: string, description = 'Kite Cafe #77', categoryId: string | null = null) => ({
  date,
  amount,
  description,
  categoryId,
})
const save = (rows: object[], { accountId = cad, id = String(randomUUID()) } = {}) =>
  me.request('POST', 'imports', { id, accountId, fileName: 'march.csv', rows })
async function saved(rows: object[], options = {}) {
  const response = await save(rows, options)
  expect(response.status).toBe(201)
  return ((await response.json()) as { id: string }).id
}
async function review(rows: BankRow[], accountId = cad) {
  const response = await me.request('POST', 'imports/review', { accountId, rows })
  expect(response.status).toBe(200)
  return (await response.json()) as ReviewedRow[]
}
const list = () => me.get<TransactionPage>('transactions')
const imports = () => me.get<Page<SavedImport>>('imports')

test('an import is saved in the order of the file, listed, and undone as a whole', async () => {
  const other = await me.make('POST', 'transactions', { accountId: cad, ...row('2030-03-02', '-1.00', 'By hand') })
  const id = await saved([row('2030-03-01', '100.00', 'Pay'), row('2030-03-02', '-4.25'), row('2030-03-02', '-0.10', 'Tip', food)])
  const second = await saved([row('2030-03-05', '-7.00')])
  expect((await list()).items.map(({ description, money, balance, item }) => [description, money.amount, balance, item])).toEqual([
    ['Kite Cafe #77', '-7.00', '87.65', null],
    ['Tip', '-0.10', '94.65', 'Food'],
    ['Kite Cafe #77', '-4.25', '94.75', null],
    ['By hand', '-1.00', '99.00', null],
    ['Pay', '100.00', '100.00', null],
  ])
  expect(await imports()).toMatchObject({
    total: 2,
    nextCursor: null,
    items: [
      { id: second, transactions: 1 },
      { id, fileName: 'march.csv', accountName: 'Chequing', transactions: 3 },
    ],
  })

  await me.make('DELETE', `imports/${id}`)
  expect((await list()).items.map(({ description }) => description)).toEqual(['Kite Cafe #77', 'By hand'])
  expect((await list()).items[1]!.id).toBe(other)
  expect((await imports()).items.map((one) => one.id)).toEqual([second])
  expect((await me.request('DELETE', `imports/${id}`)).status).toBe(404)
})

test('undoing also takes what was changed or moved, but deleting the account leaves what was moved', async () => {
  const change = async (description: string) => {
    const { id } = (await list()).items.find((item) => item.description === description)!
    await me.make('PATCH', `transactions/${id}`, {
      version: await me.version(id),
      accountId: php,
      ...row('2030-04-01', '-9.00', 'Moved', fun),
    })
  }
  const id = await saved([row('2030-03-01', '-1.00', 'One'), row('2030-03-01', '-2.00', 'Two')])
  await change('One')
  await me.make('DELETE', `imports/${id}`)
  expect((await list()).total).toBe(0)

  await saved([row('2030-03-01', '-1.00', 'One'), row('2030-03-01', '-2.00', 'Two')])
  await change('One')
  await me.make('DELETE', `accounts/${cad}`)
  expect((await list()).items.map(({ description }) => description)).toEqual(['Moved'])
  expect((await imports()).total).toBe(0)
})

test('sending the same import twice saves it once', async () => {
  const id = await saved([row('2030-03-01', '-1.00')])
  const again = await save([row('2030-03-01', '-1.00')], { id })
  expect([again.status, await again.json()]).toEqual([409, { error: 'already_saved' }])
  expect((await list()).total).toBe(1)
})

test('one wrong row, and nothing of the import is saved', async () => {
  const good = row('2030-03-01', '-1.00')
  for (const [rows, status, error] of [
    [[good, { ...good, amount: '1.005' }], 400, 'invalid_amount'],
    [[good, { ...good, date: '2030-02-30' }], 400, 'invalid_date'],
    [[good, { ...good, description: '' }], 400, 'invalid_description'],
    [[good, { ...good, categoryId: randomUUID() }], 404, 'not_found'],
    [[good, null], 400, 'invalid_date'],
    [[], 400, 'invalid_rows'],
    [Array.from({ length: MOST_ROWS + 1 }, () => good), 400, 'invalid_rows'],
  ] as [object[], number, string][]) {
    const response = await save(rows)
    expect([response.status, await response.json()]).toEqual([status, { error }])
  }
  expect((await list()).total).toBe(0)
  expect((await imports()).total).toBe(0)
})

test('duplicates are looked for on the same account only, exactly and closely, and in the file itself', async () => {
  await me.make('POST', 'transactions', { accountId: cad, ...row('2030-03-01', '-4.2', 'kite cafe 77') })
  await me.make('POST', 'transactions', { accountId: cad, ...row('2030-03-02', '-30', 'Dinner') })
  await me.make('POST', 'transactions', { accountId: cad, ...row('2030-02-27', '-12', 'Bus pass') })
  await me.make('POST', 'transactions', { accountId: cad, ...row('2030-03-09', '-55', 'Too late') })
  const rows = [
    row('2030-03-01', '-4.20'),
    row('2030-03-01', '-4.20'),
    row('2030-03-02', '-30.00', 'PAPER LANTERN'),
    // Three days before the first row of the file, and after its last.
    row('2030-03-02', '-12.00', 'BUS PASS'),
    row('2030-03-05', '-55.00', 'Something'),
  ]
  const exact = { date: 'exact', amount: 'exact', description: 'exact' }
  expect((await review(rows)).map(({ duplicate }) => duplicate)).toEqual([
    {
      kind: 'duplicate',
      signals: exact,
      match: { where: 'account', date: '2030-03-01', description: 'kite cafe 77', amount: '-4.20' },
      recommendation: 'skip',
    },
    {
      kind: 'duplicate',
      signals: exact,
      match: { where: 'file', index: 0, date: '2030-03-01', description: 'Kite Cafe #77', amount: '-4.20' },
      recommendation: 'skip',
    },
    {
      kind: 'possible',
      signals: { date: 'exact', amount: 'exact', description: null },
      match: { where: 'account', date: '2030-03-02', description: 'Dinner', amount: '-30.00' },
      recommendation: 'skip',
    },
    {
      kind: 'possible',
      signals: { date: 'close', amount: 'exact', description: 'exact' },
      match: { where: 'account', date: '2030-02-27', description: 'Bus pass', amount: '-12.00' },
      recommendation: 'import',
    },
    null,
  ])
  expect((await review(rows, php)).map(({ duplicate }) => duplicate?.match.where)).toEqual([
    undefined,
    'file',
    undefined,
    undefined,
    undefined,
  ])
})

const SPLIT_NOTE = { date: '2030-03-03', description: 'Paper Lantern market', amount: '-50.00' }
/** A note placeholder with two parts, as the person enters it before the bank's record arrives. */
const splitNote = () =>
  me.make('POST', 'transactions', {
    accountId: cad,
    ...SPLIT_NOTE,
    isNote: true,
    parts: [
      { amount: '-30.00', categoryId: food, note: 'vegetables' },
      { amount: '-20.00', categoryId: fun },
    ],
  })
const partsOf = async () =>
  (
    await t.owner.query<Record<string, unknown>>(
      `select date::text, description, amount::text, category_id, part_note, is_note, splits_to_adjust, import_id
       from ekakeibo.transactions where account_id = $1 order by seq`,
      [cad],
    )
  ).rows

test('a bank row that matches a note placeholder is reviewed as one to merge, and merging keeps the parts', async () => {
  const note = await splitNote()
  const bank = row('2030-03-04', '-50.00', 'PAPER LANTERN MARKET 0042')
  const [{ duplicate }] = (await review([bank])) as [ReviewedRow]
  expect(duplicate).toMatchObject({
    kind: 'note',
    recommendation: 'merge',
    match: { where: 'account', ...SPLIT_NOTE },
  })
  const target = (duplicate!.match as { id: string }).id
  expect((await me.get<{ parts: { id: string }[] }>(`transactions/${note}/split`)).parts.map((part) => part.id)).toContain(target)

  const before = await me.version(note)
  const id = await saved([{ ...bank, mergeInto: target }])
  const merged = { date: '2030-03-04', description: 'PAPER LANTERN MARKET 0042', is_note: false, splits_to_adjust: false, import_id: null }
  expect(await partsOf()).toEqual([
    { ...merged, amount: '-30.00', category_id: food, part_note: 'vegetables' },
    { ...merged, amount: '-20.00', category_id: fun, part_note: null },
  ])
  expect(await me.version(note)).not.toBe(before)
  expect((await imports()).items).toMatchObject([{ id, transactions: 0 }])

  // Undoing the import leaves what the person entered.
  await me.make('DELETE', `imports/${id}`)
  expect(await partsOf()).toHaveLength(2)
  // It is no note any more, so nothing can be merged into it again.
  const again = await save([{ ...bank, mergeInto: target }])
  expect([again.status, await again.json()]).toEqual([409, { error: 'not_a_note' }])
})

test('a row that matches a note placeholder can be imported separately, and the note stays', async () => {
  await splitNote()
  const bank = row('2030-03-04', '-50.00', 'PAPER LANTERN MARKET 0042')
  expect((await review([bank]))[0]!.duplicate?.kind).toBe('note')
  const id = await saved([bank])
  expect((await partsOf()).map((part) => [part.description, part.amount, part.is_note, part.import_id])).toEqual([
    ['Paper Lantern market', '-30.00', true, null],
    ['Paper Lantern market', '-20.00', true, null],
    ['PAPER LANTERN MARKET 0042', '-50.00', false, id],
  ])
})

test('another amount at the bank keeps the parts, adds the rest as a part and marks the splits', async () => {
  const note = await splitNote()
  const plain = await me.make('POST', 'transactions', { accountId: cad, ...row('2030-03-10', '-9.00', 'Bus pass', food), isNote: true })
  const rows = [row('2030-03-03', '-53.25', 'Paper Lantern market'), row('2030-03-10', '-9.50', 'Bus pass')]
  const reviewed = await review(rows)
  expect(reviewed.map(({ duplicate }) => [duplicate?.kind, duplicate?.recommendation])).toEqual([
    ['note', 'merge'],
    ['note', 'merge'],
  ])
  expect((reviewed[1]!.duplicate!.match as { id: string }).id).toBe(plain)
  await saved([
    { ...rows[0]!, mergeInto: note },
    { ...rows[1]!, mergeInto: plain },
  ])
  const split = { date: '2030-03-03', description: 'Paper Lantern market', is_note: false, splits_to_adjust: true, import_id: null }
  expect(await partsOf()).toEqual([
    { ...split, amount: '-30.00', category_id: food, part_note: 'vegetables' },
    { ...split, amount: '-20.00', category_id: fun, part_note: null },
    // One that is not split just takes the bank's amount, and keeps its category.
    { date: '2030-03-10', description: 'Bus pass', amount: '-9.50', category_id: food, part_note: null, is_note: false, splits_to_adjust: false, import_id: null },
    { ...split, amount: '-3.25', category_id: null, part_note: null },
  ])
  expect(await me.get(`transactions/${note}/split`)).toMatchObject({
    money: { amount: '-53.25' },
    isNote: false,
    splitsToAdjust: true,
  })
})

test('merging into what is no note, or into what is somebody else\'s, is refused and saves nothing', async () => {
  const paid = await me.make('POST', 'transactions', { accountId: cad, ...row('2030-03-03', '-50.00') })
  const elsewhere = await me.make('POST', 'transactions', { accountId: php, ...row('2030-03-03', '-50.00'), isNote: true })
  const other = await t.person('other')
  const theirAccount = await other.make('POST', 'accounts', { name: 'Theirs', currency: 'CAD' })
  const theirs = await other.make('POST', 'transactions', { accountId: theirAccount, ...row('2030-03-03', '-50.00'), isNote: true })
  for (const [mergeInto, status, error] of [
    [paid, 409, 'not_a_note'],
    [elsewhere, 404, 'not_found'],
    [theirs, 404, 'not_found'],
  ] as const) {
    const response = await save([row('2030-03-01', '-1.00', 'Tip'), { ...row('2030-03-03', '-50.00'), mergeInto }])
    expect([response.status, await response.json()]).toEqual([status, { error }])
  }
  expect((await list()).total).toBe(2)
  expect((await imports()).total).toBe(0)
  const { rows } = await t.owner.query('select is_note, description from ekakeibo.transactions where id = $1', [theirs])
  expect(rows).toEqual([{ is_note: true, description: 'Kite Cafe #77' }])
})

test('a merchant keeps its last category, and correcting or undoing corrects that too', async () => {
  const next = [row('2030-05-01', '-5.00', 'KITE CAFE 0912'), row('2030-05-01', '-5.00', 'Kite Shop'), row('2030-05-01', '-5.00', '12-34')]
  const suggested = async () => (await review(next)).map(({ categoryId, because }) => [categoryId, because])
  const nothing = [null, null]
  expect(await suggested()).toEqual([nothing, nothing, nothing])

  await saved([row('2030-03-01', '-1.00', 'Kite Cafe #77', food), row('2030-03-01', '-1.00', '56/78', food)])
  // On another account too.
  expect((await review(next, php))[0]).toMatchObject({ categoryId: food, because: 'merchant', merchant: 'kite cafe' })
  // What has no letters is no merchant.
  expect(await suggested()).toEqual([[food, 'merchant'], nothing, nothing])

  const later = await saved([row('2030-04-01', '-1.00', 'KITE CAFE 5', fun), row('2030-04-02', '-1.00', 'KITE CAFE 5')])
  expect((await suggested())[0]).toEqual([fun, 'merchant'])
  await me.make('DELETE', `imports/${later}`)
  expect((await suggested())[0]).toEqual([food, 'merchant'])

  const { id } = (await list()).items.find(({ description }) => description.startsWith('Kite'))!
  await me.make('PUT', `transactions/${id}/category`, { categoryId: fun })
  expect((await suggested())[0]).toEqual([fun, 'merchant'])
  await me.make('DELETE', `categories/${fun}`)
  expect((await suggested())[0]).toEqual(nothing)
})

test('a rule comes before the memory, and can be changed and deleted', async () => {
  await saved([row('2030-03-01', '-1.00', 'Kite Cafe #77', food)])
  const rule = await me.make('POST', 'category-rules', { words: ' cafe   KITE ', categoryId: fun })
  expect(await me.get<CategoryRule[]>('category-rules')).toEqual([
    { id: rule, words: 'cafe KITE', categoryId: fun, item: 'Fun', category: 'Living' },
  ])
  const first = async () => (await review([row('2030-05-01', '-5.00')]))[0]
  expect(await first()).toMatchObject({ categoryId: fun, because: 'rule' })

  const same = await me.request('POST', 'category-rules', { words: 'Cafe kite', categoryId: food })
  expect([same.status, await same.json()]).toEqual([409, { error: 'rule_exists' }])
  for (const words of ['', '#*!', 'x'.repeat(81)]) {
    expect((await me.request('POST', 'category-rules', { words, categoryId: food })).status, words).toBe(400)
  }
  await me.make('PATCH', `category-rules/${rule}`, { words: 'cafe bus', categoryId: fun })
  expect(await first()).toMatchObject({ categoryId: food, because: 'merchant' })
  await me.make('DELETE', `category-rules/${rule}`)
  await me.make('POST', 'category-rules', { words: 'cafe', categoryId: fun })
  // A rule goes with its category.
  await me.make('DELETE', `categories/${fun}`)
  expect(await me.get('category-rules')).toEqual([])
})

test('the largest import is looked through and saved, and other requests stay small', async () => {
  const rows = Array.from({ length: MOST_ROWS }, (_, i) =>
    row(`2030-${String((i % 12) + 1).padStart(2, '0')}-10`, `-${i}.25`, `Shop ${'x'.repeat(i % 180)}`, food),
  )
  const start = Date.now()
  await saved(rows)
  const reviewed = await review(rows)
  console.log(`${MOST_ROWS} rows saved and looked through in ${Date.now() - start} ms`)
  expect(reviewed.every(({ duplicate, categoryId }) => duplicate?.kind === 'duplicate' && duplicate.match.where === 'account' && categoryId === food)).toBe(true)
  expect((await list()).total).toBe(MOST_ROWS)

  const large = 'x'.repeat(70 * 1024)
  expect((await me.request('POST', 'categories', { item: large })).status).toBe(413)
  expect((await me.request('POST', 'imports', { fileName: large.repeat(70) })).status).toBe(413)
})
