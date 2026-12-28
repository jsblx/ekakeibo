import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  endedTransfers,
  fillIn,
  savedSplit,
  startDraft,
  toRequest,
  update,
  type Draft,
  type Saved,
} from '../../app/components/paymentDraft.ts'
import type { Split } from '../../app/data/transfer-types.ts'
import type { Account, TransactionPage } from '../../app/data/types.ts'
import { caseTitle, FEE, SIDE, TIP, transferCases, WHOLE } from '../transfer-cases.ts'
import { createTestApp, type TestApp, type Visitor } from './test-app.ts'

// What the drawer says and sends, against what the server and the database make of it.

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(() => t?.drop())

/** A person with accounts, and the requests that the drawer makes for them. */
async function setUp() {
  const me: Visitor = await t.person('me')
  const account = async (name: string): Promise<Account> => ({
    id: await me.make('POST', 'accounts', { name, currency: 'CAD' }),
    name,
    currency: 'CAD',
    ownerId: me.id,
    isMine: true,
  })
  const [daily, jar, other] = [await account('Daily'), await account('Jar'), await account('Other')]
  const category = await me.make('POST', 'categories', { code: 'Outflow:Food', item: 'Food', category: 'Living', kind: 'spending' })
  return {
    me,
    jar,
    other,
    category,
    add: (accountId: string, amount: string, more: object = {}) =>
      me.make('POST', 'transactions', { accountId, amount, date: '2030-06-10', description: 'To the jar', ...more }),
    daily,
    list: async () => (await me.get<TransactionPage>('transactions')).items,
    split: async (id: string) => savedSplit(id, await me.get<Split>(`transactions/${id}/split`)),
    /** Sends what the drawer sends, and gives the status of the answer. */
    save: async (saved: Saved, draft: Draft) => {
      const request = toRequest(saved, fillIn(saved, draft, [daily, jar, other], []))
      if ('wrong' in request) throw new Error(request.wrong)
      return (await me.request(request.method, request.path, request.body)).status
    },
  }
}

describe('a transfer ends exactly when the drawer says so', () => {
  const saved = transferCases.filter((one) => one.saves !== false)
  test.each(saved.map((one) => [caseTitle(one), one] as const))('%s', async (_title, { sideAt, change, ends }) => {
    const { me, daily, jar, other, category, add, list, split, save } = await setUp()
    const into = await add(jar.id, '100.00')
    let side: string
    let start: Saved
    if (sideAt === undefined) {
      side = await add(daily.id, SIDE)
    } else {
      const amounts = [FEE, TIP]
      amounts.splice(sideAt, 0, SIDE)
      const id = await add(daily.id, WHOLE, { parts: amounts.map((amount) => ({ amount, categoryId: null })) })
      side = (await split(id)).parts![sideAt]!.id
    }
    await me.make('PUT', `transactions/${side}/transfer`, { transactionId: into })
    if (sideAt === undefined) start = await split(side)
    // Any part opens it, here one that is not the side.
    else start = await split((await split(side)).parts![2]!.id)
    const sides = async () => (await list()).filter(({ transfer }) => transfer).map(({ id }) => id).sort()
    expect(await sides()).toEqual([side, into].sort())

    const draft = change(startDraft(start), { account: other.id, category })
    expect(endedTransfers(start, draft)).toEqual(ends ? [side] : [])
    expect(await save(start, draft)).toBe(204)
    expect(await sides()).toEqual(ends ? [] : [side, into].sort())
  })
})

test('a member\u2019s note written while the drawer is open stays, and so does what a try with a lost answer saved', async () => {
  const { me, daily, add, split, save } = await setUp()
  const id = await add(daily.id, '-10.00', {
    note: 'Saturday',
    parts: [{ amount: '-6.00', categoryId: null, note: 'Rice' }, { amount: '-4.00', categoryId: null }],
  })
  let start = await split(id)
  const second = start.parts![1]!.id
  const notes = async () => {
    const { note, parts } = await split(id)
    return [note, ...parts!.map((part) => part.note)]
  }
  const typed = (from: Saved) =>
    update(
      update(startDraft(from), { type: 'edit', fields: { note: 'Sunday' } }),
      { type: 'edit-part', key: 0, fields: { note: 'Oil' } },
    )
  await me.make('PUT', `transactions/${second}/part-note`, { note: 'Written meanwhile' })
  expect(await save(start, typed(start))).toBe(409)
  expect(await save(start, update(typed(start), { type: 'join' }))).toBe(409)
  expect(await notes()).toEqual(['Saturday', 'Rice', 'Written meanwhile'])

  // From the newest version, it is saved.
  start = await split(id)
  expect(await save(start, typed(start))).toBe(204)
  expect(await notes()).toEqual(['Sunday', 'Oil', 'Written meanwhile'])
  // The answer got lost, and the person puts both notes back: refused, as it was made from before.
  expect(await save(start, startDraft(start))).toBe(409)
  expect(await notes()).toEqual(['Sunday', 'Oil', 'Written meanwhile'])
})
