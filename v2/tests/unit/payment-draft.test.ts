import { describe, expect, test } from 'vitest'
import {
  combined,
  endedTransfers,
  fillIn,
  isChanged,
  isMemberChanged,
  memberRequest,
  memberStart,
  newPayment,
  partsState,
  savedEntry,
  savedFromList,
  savedSplit,
  startDraft,
  toRequest,
  update,
  type Draft,
  type DraftAction,
  type PaymentRequest,
  type Saved,
} from '../../app/components/paymentDraft.ts'
import type { Split } from '../../app/data/transfer-types.ts'
import type { Account, Category, LooseEntry, Transaction } from '../../app/data/types.ts'
import { caseTitle, FEE, SIDE, TIP, transferCases, WHOLE } from '../transfer-cases.ts'

const account = (id: string, currency = 'CAD'): Account => ({ id, name: id, currency, ownerId: 'me', isMine: true })
const mine = [account('daily'), account('jar'), account('island', 'PHP')]
const category = (id: string, kind: Category['kind']): Category => ({
  id, kind, item: id, category: 'Living', code: id, ownerId: 'me', isMine: true,
})
const categories = [category('food', 'spending'), category('fun', 'spending'), category('pay', 'income')]

const payment: Transaction = {
  id: 'one',
  date: '2030-06-10',
  description: 'Market hall',
  categoryId: 'food',
  item: 'food',
  accountId: 'daily',
  accountName: 'daily',
  money: { amount: '-10.00', currency: 'CAD' },
  balance: '0.00',
  isMine: true,
  isNote: false,
  splitsToAdjust: false,
}
const splitOf = (parts: Partial<Split['parts'][number]>[], more: Partial<Split> = {}): Split => ({
  version: 'v1',
  date: '2030-06-10',
  description: 'Market hall',
  accountId: 'daily',
  accountName: 'daily',
  money: { amount: '-10.00', currency: 'CAD' },
  note: 'Saturday',
  isNote: false,
  splitsToAdjust: false,
  parts: parts.map((part, i) => ({
    id: ['one', 'two', 'three'][i]!,
    amount: '-5.00',
    categoryId: null,
    note: null,
    isTransfer: false,
    ...part,
  })),
  ...more,
})

/** A payment that is not split, as the server reads it for the drawer. */
const savedOf = (t: Transaction): Saved =>
  savedSplit(t.id, {
    version: 'v1',
    date: t.date,
    description: t.description,
    accountId: t.accountId,
    accountName: t.accountName,
    money: t.money,
    note: t.note ?? null,
    isNote: false,
    splitsToAdjust: false,
    parts: [{ id: t.id, amount: t.money.amount, categoryId: t.categoryId, note: null, isTransfer: t.transfer !== undefined }],
  })

const after = (draft: Draft, ...actions: DraftAction[]) => actions.reduce(update, draft)
const edit = (fields: Extract<DraftAction, { type: 'edit' }>['fields']): DraftAction => ({ type: 'edit', fields })
const part = (key: number, fields: Extract<DraftAction, { type: 'edit-part' }>['fields']): DraftAction => ({
  type: 'edit-part', key, fields,
})
/** What is sent, which has to be fit to send. */
function request(saved: Saved, draft: Draft): PaymentRequest {
  const read = toRequest(saved, fillIn(saved, draft, mine, categories))
  if ('wrong' in read) throw new Error(read.wrong)
  return read
}

describe('whether a transfer ends', () => {
  test.each(transferCases.map((one) => [caseTitle(one), one] as const))('%s', (_title, { sideAt, change, ends }) => {
    const parts = [{ amount: FEE }, { amount: TIP }]
    parts.splice(sideAt ?? 0, 0, { amount: SIDE })
    const saved =
      sideAt === undefined
        ? savedOf({ ...payment, money: { amount: SIDE, currency: 'CAD' }, transfer: { other: null } })
        : savedSplit(
            'one',
            splitOf(
              parts.map((one, i) => ({ ...one, isTransfer: i === sideAt })),
              { money: { amount: WHOLE, currency: 'CAD' } },
            ),
          )
    const draft = change(startDraft(saved), { account: 'jar', category: 'fun' })
    const side = ['one', 'two'][sideAt ?? 0]
    expect(endedTransfers(saved, draft)).toEqual(ends ? [side] : [])
    // Also with what the drawer fills in, once the accounts are there and before.
    expect(endedTransfers(saved, fillIn(saved, draft, mine, categories))).toEqual(ends ? [side] : [])
    expect(endedTransfers(saved, fillIn(saved, draft, [], []))).toEqual(ends ? [side] : [])
  })

  test('each side of a split payment is told by itself, and without one nothing ends', () => {
    const saved = savedSplit('one', splitOf([{ isTransfer: true }, { isTransfer: true }]))
    expect(endedTransfers(saved, after(startDraft(saved), part(1, { amount: '4' })))).toEqual(['two'])
    expect(endedTransfers(saved, after(startDraft(saved), edit({ accountId: 'jar' })))).toEqual(['one', 'two'])
    const plain = savedSplit('one', splitOf([{}, {}]))
    expect(endedTransfers(plain, after(startDraft(plain), edit({ accountId: 'jar' }), { type: 'join' }))).toEqual([])
    expect(endedTransfers(newPayment(''), startDraft(newPayment('')))).toEqual([])
  })
})

describe('a placeholder until the bank\'s record arrives', () => {
  const draftOf = (saved: Saved, ...actions: DraftAction[]) => fillIn(saved, after(startDraft(saved), ...actions), mine, categories)

  test('a new one is sent with its parts, and nothing about it when it is not ticked', () => {
    const blank = newPayment('daily')
    const typed = [edit({ amount: '10', description: 'Market hall' }), { type: 'split' } as const, part(0, { amount: '6', categoryId: 'food' }), part(1, { amount: '4', categoryId: 'fun' })]
    expect(request(blank, after(startDraft(blank), ...typed)).body.isNote).toBeUndefined()
    const { method, path, body } = request(blank, after(startDraft(blank), ...typed, edit({ isNote: true, note: 'Receipt in the drawer' })))
    expect([method, path]).toEqual(['POST', 'transactions'])
    expect(body).toMatchObject({
      isNote: true,
      amount: '-10',
      note: 'Receipt in the drawer',
      parts: [{ amount: '-6', categoryId: 'food' }, { amount: '-4', categoryId: 'fun' }],
    })
  })

  test('a saved one opens ticked, and unticking it clears the tag by hand', () => {
    const saved = savedSplit('one', splitOf([{}, {}], { isNote: true }))
    expect(startDraft(saved).isNote).toBe(true)
    expect(savedFromList({ ...payment, isNote: true })!.isNote).toBe(true)
    expect(isChanged(saved, startDraft(saved))).toBe(false)
    const cleared = after(startDraft(saved), edit({ isNote: false }))
    expect(isChanged(saved, cleared)).toBe(true)
    const draft = draftOf(saved, edit({ isNote: false }))
    const { body } = combined(request(saved, cleared), saved, draft, String)
    expect(body.seen.isNote).toBe(true)
    expect(body.wanted.isNote).toBe(false)
    expect(body.wanted.rows).toHaveLength(2)
  })

  test('what leaves it alone says nothing about it, so that the server keeps it as it is saved', () => {
    const saved = savedSplit('one', splitOf([{}, {}], { isNote: true }))
    const draft = draftOf(saved, edit({ note: 'Sunday' }))
    const { body } = combined(request(saved, draft), saved, draft, String)
    expect('isNote' in body.seen).toBe(false)
    expect('isNote' in body.wanted).toBe(false)
    expect(body.wanted.note).toBe('Sunday')
  })

  test('an entry in no account is never one', () => {
    const blank = newPayment('none:CAD')
    const draft = after(startDraft(blank), edit({ amount: '10', description: 'Lent', isNote: true }))
    expect('isNote' in request(blank, draft).body).toBe(false)
  })
})

describe('what is said about the parts', () => {
  const state = (amount: string, ...parts: string[]) =>
    partsState({ ...startDraft(newPayment('daily')), amount, parts: parts.map((typed, key) => ({ key, amount: typed, categoryId: '', note: '' })) }, 'CAD')
  const text = (...typed: [string, ...string[]]) => {
    const { money, text } = state(...typed)
    return `${money} ${text}`.trim().replaceAll('\u00a0', ' ')
  }

  test.each<[string, [string, ...string[]], string, string, boolean, { part: number; amount: string } | null]>([
    ['no whole amount', ['', '1', '2'], 'Write the whole amount at the top, like 12.50', 'plain', false, null],
    ['a whole amount of zero', ['0.00', '1', '2'], 'Write the whole amount at the top, like 12.50', 'plain', false, null],
    ['a whole amount that is none', ['x', '1', '2'], 'Write the whole amount at the top, like 12.50', 'plain', false, null],
    ['a part that is no amount', ['10', '1', 'x'], 'Part 2: write an amount like 12.50', 'over', false, null],
    ['a part with too many decimals', ['10', '1.005', '2'], 'Part 1: write an amount like 12.50', 'over', false, null],
    ['too little', ['10', '4', '5.99'], 'C$0.01 still unassigned', 'low', false, { part: 1, amount: '6.00' }],
    ['too little, with an empty part', ['10', '', '4'], 'C$6.00 still unassigned', 'low', false, { part: 0, amount: '6.00' }],
    ['too much', ['10', '4', '6.01'], 'C$0.01 too much', 'over', false, null],
    ['an empty part beside parts that add up', ['10', '4', '6', ''], 'Part 3 has no amount yet', 'plain', false, null],
    ['parts that add up to the cent', ['10', '3,99', '6.01'], 'C$10.00 adds up', 'plain', true, null],
  ])('%s', (_name, typed, said, tone, canSave, rest) => {
    expect(text(...typed)).toBe(said)
    expect(state(...typed)).toMatchObject({ tone, canSave, rest })
  })

  test('Save is never off without a reason, and what can be put in a part makes them add up', () => {
    const typed = ['', '0', '0.00', '3', '3.33', '6,67', '10', '-1', 'x', '1.234']
    for (const all of typed) {
      for (const one of typed) {
        for (const two of typed) {
          const { canSave, text, rest } = state(all, one, two)
          if (!canSave) expect(text, `${all}: ${one}, ${two}`).not.toBe('')
          if (!rest) continue
          const filled = [one, two].map((amount, i) => (i === rest.part ? rest.amount : amount))
          const next = state(all, ...filled)
          // Unless another part is still empty, which is then said.
          expect(next.canSave || next.text.includes('has no amount yet'), `${all}: ${filled.join(', ')}`).toBe(true)
        }
      }
    }
  })

  test('a payment that is not split has nothing to add up', () => {
    expect(partsState(startDraft(savedOf(payment)), 'CAD')).toEqual({ money: '', text: '', tone: 'plain', canSave: true, rest: null })
  })
})

describe('what is sent', () => {
  const plain = savedOf({ ...payment, note: 'Saturday' })
  const split = savedSplit('one', splitOf([{ note: 'Rice' }, {}]))
  const notes = ({ body }: PaymentRequest) => ({
    ...('note' in body && body.note !== undefined ? { note: body.note } : {}),
    parts: body.parts && body.parts.map((one) => one.note),
  })
  const join: DraftAction = { type: 'join' }

  test('everything but the notes that stayed as they were', () => {
    expect(JSON.parse(JSON.stringify(request(plain, startDraft(plain))))).toEqual({
      method: 'PATCH',
      path: 'transactions/one',
      body: {
        version: 'v1',
        accountId: 'daily', date: '2030-06-10', description: 'Market hall', amount: '-10.00', categoryId: 'food',
      },
    })
    expect(JSON.parse(JSON.stringify(request(split, startDraft(split)).body))).toEqual({
      version: 'v1',
      accountId: 'daily', date: '2030-06-10', description: 'Market hall', amount: '-10.00', categoryId: null,
      parts: [{ id: 'one', amount: '-5.00', categoryId: null }, { id: 'two', amount: '-5.00', categoryId: null }],
    })
    // Spaces around it are no change.
    expect(notes(request(plain, after(startDraft(plain), edit({ note: ' Saturday ' }))))).toEqual({})
  })

  test('notes that were changed or cleared', () => {
    const change = after(startDraft(split), edit({ note: '' }), part(0, { note: 'Oil' }), part(1, { note: ' Kites ' }))
    expect(notes(request(split, change))).toEqual({ note: null, parts: ['Oil', 'Kites'] })
    expect(notes(request(split, after(change, part(0, { note: '' }))))).toEqual({ note: null, parts: [null, 'Kites'] })
  })

  // The server refuses a save from an old state, so nothing is sent for what an earlier try may have saved.
  test('a note that is put back is no change, and every save names the version that it was made from', () => {
    expect(notes(request(split, startDraft(split)))).toEqual({ parts: [undefined, undefined] })
    expect(request(split, startDraft(split)).body.version).toBe('v1')
    const changed = after(startDraft(split), edit({ note: 'Sunday' }), part(0, { note: 'Oil' }))
    expect(request(split, changed).body.version).toBe('v1')
    const back = after(changed, edit({ note: 'Saturday' }), part(0, { note: 'Rice' }))
    expect(notes(request(split, back))).toEqual({ parts: [undefined, undefined] })
    expect(notes(request(plain, startDraft(plain)))).toEqual({})
    // A new payment has none.
    const start = newPayment('')
    expect(request(start, after(startDraft(start), edit({ amount: '1', description: 'x' }))).body).not.toHaveProperty('version')
  })

  test('joined parts: the server puts their notes together, unless something else is written', () => {
    const joined = after(startDraft(split), join)
    expect(joined.note).toBe('Saturday; Rice')
    expect(notes(request(split, joined))).toEqual({ parts: null })
    expect(notes(request(split, after(joined, edit({ note: 'Both' }))))).toEqual({ note: 'Both', parts: null })
    expect(notes(request(split, after(joined, edit({ note: '' }))))).toEqual({ note: null, parts: null })
    // A note of a part that was changed first is not what the server has.
    expect(notes(request(split, after(startDraft(split), part(0, { note: 'Oil' }), join)))).toEqual({ note: 'Saturday; Oil', parts: null })
  })

  test('a new payment, whole and split, with the direction that its category has', () => {
    const start = newPayment('')
    const typed = after(startDraft(start), edit({ amount: '12,50', description: 'Tutoring', categoryId: 'pay', note: ' cash ' }))
    expect(request(start, typed)).toMatchObject({
      method: 'POST', path: 'transactions', body: { accountId: 'daily', amount: '12.50', categoryId: 'pay', note: 'cash' },
    })
    expect(request(start, after(typed, edit({ direction: 'out' }))).body.amount).toBe('-12.50')
    const parts = after(typed, { type: 'split' }, part(0, { amount: '2.5', note: 'Tip' }), { type: 'put-rest', currency: 'CAD' })
    expect(request(start, parts).body.parts).toEqual([
      { id: undefined, amount: '2.5', categoryId: 'pay', note: 'Tip' },
      { id: undefined, amount: '10.00', categoryId: null, note: 'Tutoring 2' },
    ])
  })

  test('the parts of a new split start with the title and a number as their note, which can be changed', () => {
    const start = newPayment('')
    const titled = after(startDraft(start), edit({ amount: '10', description: 'Hardware and garden haul', note: 'cash' }), { type: 'split' })
    expect(titled.parts!.map(({ note }) => note)).toEqual(['Hardware and garden haul 1', 'Hardware and garden haul 2'])
    expect(after(titled, { type: 'add-part' }).parts![2]!.note).toBe('Hardware and garden haul 3')
    expect(after(titled, part(0, { note: 'Nails' })).parts!.map(({ note }) => note)).toEqual(['Nails', 'Hardware and garden haul 2'])
    // Joining again carries only a note that was typed.
    expect(after(titled, { type: 'join' }).note).toBe('cash')
    expect(after(titled, part(0, { note: 'Nails' }), { type: 'join' }).note).toBe('cash; Nails')
    expect(after(startDraft(start), { type: 'split' }).parts!.map(({ note }) => note)).toEqual(['', ''])
    // A note that nobody has typed follows the title, also one typed after the split.
    const late = after(startDraft(start), { type: 'split' }, edit({ description: 'Market hall' }))
    expect(late.parts!.map(({ note }) => note)).toEqual(['Market hall 1', 'Market hall 2'])
    const renamed = after(titled, part(0, { note: 'Nails' }), edit({ description: 'Garden haul' }))
    expect(renamed.parts!.map(({ note }) => note)).toEqual(['Nails', 'Garden haul 2'])
  })

  test('what is wrong is said with its field, and nothing is sent', () => {
    const wrong = (saved: Saved, draft: Draft, accounts = mine) => {
      const read = toRequest(saved, fillIn(saved, draft, accounts, categories))
      return 'wrong' in read ? read.field : 'sent'
    }
    const with_ = (fields: Parameters<typeof edit>[0]) => wrong(plain, after(startDraft(plain), edit(fields)))
    expect(with_({ amount: 'x' })).toBe('amount')
    expect(with_({ amount: '0' })).toBe('amount')
    expect(with_({ description: ' ' })).toBe('description')
    expect(with_({ date: '' })).toBe('date')
    expect(with_({ note: 'x'.repeat(5001) })).toBe('note')
    expect(wrong(plain, startDraft(plain), [])).toBe('')
    // It is not moved to another account because its own is not in the list.
    expect(wrong(plain, startDraft(plain), [account('jar')])).toBe('')
    expect(wrong(plain, after(startDraft(plain), edit({ accountId: 'jar' })), [account('jar')])).toBe('sent')
    expect(wrong(split, after(startDraft(split), part(0, { amount: '1' })))).toBe('amount')
    // One that was saved with nothing can still be renamed.
    const zero = savedOf({ ...payment, money: { amount: '0.00', currency: 'CAD' } })
    expect(wrong(zero, after(startDraft(zero), edit({ description: 'Free' })))).toBe('sent')
  })
})

describe('changing what is typed', () => {
  test('nothing that is changed is left out, and what is undone is no change', () => {
    const saved = savedSplit('one', splitOf([{ categoryId: 'food', note: 'Rice' }, { categoryId: 'food' }]))
    const start = startDraft(saved)
    expect(isChanged(saved, start)).toBe(false)
    for (const action of [
      edit({ date: '2030-06-11' }), edit({ description: 'x' }), edit({ accountId: 'jar' }), edit({ amount: '1' }),
      edit({ direction: 'in' }), edit({ note: 'x' }), part(1, { amount: '1' }), part(1, { categoryId: 'fun' }),
      part(1, { note: 'x' }), { type: 'add-part' }, { type: 'join' },
    ] as DraftAction[]) {
      expect(isChanged(saved, update(start, action)), JSON.stringify(action)).toBe(true)
    }
    expect(isChanged(saved, after(start, { type: 'join' }, { type: 'split' }))).toBe(false)
    expect(isChanged(saved, after(start, { type: 'add-part' }, { type: 'remove-part', key: 2 }))).toBe(false)
  })

  test('joining keeps a category only if all parts have it', () => {
    const joined = (...ids: (string | null)[]) => {
      const saved = savedSplit('one', splitOf(ids.map((categoryId) => ({ categoryId }))))
      return update(startDraft(saved), { type: 'join' }).categoryId
    }
    expect(joined('food', 'food')).toBe('food')
    expect(joined('food', 'fun')).toBe('')
    expect(joined('food', null)).toBe('')
  })

  test('a transfer does not open split, and a split that was joined meanwhile opens as one', () => {
    expect(startDraft(savedOf({ ...payment, transfer: { other: null } }), { split: true }).parts).toBeNull()
    expect(startDraft(savedOf(payment), { split: true }).parts).toMatchObject([{ id: 'one', categoryId: 'food' }, { categoryId: '' }])
    expect(savedSplit('one', splitOf([{ categoryId: 'food', isTransfer: true }]))).toMatchObject({ parts: null, categoryId: 'food', isTransfer: true })
  })
})

test('member: one request with all three, and with what was there when the drawer opened', () => {
  const shared = { ...payment, isMine: false, note: 'Mine' }
  const start = memberStart(shared)
  const seen = { categoryId: 'food', note: 'Mine', partNote: null }
  // Also without a change: an earlier try may have saved one, and then the server refuses this.
  expect(memberRequest(shared, start)).toEqual({
    method: 'PUT',
    path: 'transactions/one/category-and-notes',
    body: { categoryId: 'food', note: 'Mine', partNote: null, seen },
  })
  expect(memberRequest(shared, { categoryId: '', note: ' ', partNote: ' Rice ' }).body).toEqual({
    categoryId: null,
    note: null,
    partNote: 'Rice',
    seen,
  })
  expect(isMemberChanged(shared, start)).toBe(false)
  expect(isMemberChanged(shared, { ...start, note: ' Mine ' })).toBe(false)
  for (const fields of [{ categoryId: '' }, { note: '' }, { partNote: 'Rice' }]) {
    expect(isMemberChanged(shared, { ...start, ...fields })).toBe(true)
  }
})

describe('what is in no account', () => {
  const lent: LooseEntry = {
    id: 'lent',
    version: 'v7',
    date: '2030-06-10',
    description: 'Lent for the bus',
    categoryId: 'food',
    item: 'food',
    money: { amount: '-12.00', currency: 'CAD' },
    note: 'Back on Monday',
  }
  const requestFor = (saved: Saved, change: (draft: Draft) => Draft) =>
    toRequest(saved, fillIn(saved, change(startDraft(saved)), mine, categories))
  const edit = (fields: object) => (draft: Draft) => update(draft, { type: 'edit', fields })

  test('a new one is added with its currency and without an account, also by somebody who has none', () => {
    const blank = newPayment('none:PHP')
    const typed = edit({ amount: '850', description: 'Market run', date: '2030-06-07' })(startDraft(blank))
    const draft = fillIn(blank, typed, [], categories)
    expect(draft).toMatchObject({ isLoose: true, hasAccount: true, currency: 'PHP' })
    expect(toRequest(blank, draft)).toEqual({
      method: 'POST',
      path: 'loose-entries',
      body: { date: '2030-06-07', description: 'Market run', amount: '-850', currency: 'PHP', categoryId: null, note: undefined },
    })
  })

  test('a change names the version, and says nothing about a note that stays', () => {
    expect(requestFor(savedEntry(lent), edit({ amount: '15.50' }))).toEqual({
      method: 'PATCH',
      path: 'loose-entries/lent',
      body: {
        date: '2030-06-10', description: 'Lent for the bus', amount: '-15.50', currency: 'CAD', categoryId: 'food',
        note: undefined, version: 'v7',
      },
    })
    expect(requestFor(savedEntry(lent), edit({ note: '' }))).toMatchObject({ body: { note: null } })
  })

  test('with an account it becomes a payment, whole or split, and its note comes along', () => {
    expect(requestFor(savedEntry(lent), edit({ accountId: 'jar' }))).toMatchObject({
      method: 'POST',
      path: 'loose-entries/lent/move',
      body: { accountId: 'jar', amount: '-12.00', categoryId: 'food', note: undefined, version: 'v7' },
    })
    const split = requestFor(savedEntry(lent), (start) => {
      let draft = update(edit({ accountId: 'jar' })(start), { type: 'split' })
      draft = update(draft, { type: 'edit-part', key: 0, fields: { amount: '7' } })
      return update(draft, { type: 'put-rest', currency: 'CAD' })
    })
    // No part is a payment that is there already.
    expect(split).toMatchObject({
      path: 'loose-entries/lent/move',
      body: { parts: [{ id: undefined, amount: '-7' }, { id: undefined, amount: '-5.00' }] },
    })
  })
})
