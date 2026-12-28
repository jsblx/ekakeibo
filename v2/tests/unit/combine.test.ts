import { describe, expect, test } from 'vitest'
import { changed as changedElsewhere, combine, sameState, type State } from '../../server/combine.ts'
import { withTransfers } from '../../server/payment-state.ts'
import { isRefused, problems, SPLIT, WHOLE, type Action, type Side, type World } from '../combine-cases.ts'

type Row = State['rows'][number]
const row = (id: string, amount: string, more: Partial<Row> = {}): Row => ({
  id,
  amount,
  categoryId: null,
  note: null,
  transfer: null,
  ...more,
})
const state = (rows: Row[], more: Partial<State> = {}): State => ({
  date: '2030-06-10',
  description: 'Bulk store',
  accountId: 'cad',
  note: null,
  rows,
  ...more,
})
const whole = state([row('a', '-100.00', { categoryId: 'food' })])
const split = state([row('a', '-60.00'), row('b', '-40.00')])
const currencyOf = (account: string) => (account === 'php' ? 'PHP' : 'CAD')

/**
 * What the database makes of the transfers: one that is there stays only while the amount and the
 * account are those that it was made with. The server refuses a result that is not saved as it is.
 */
function written(result: State, ...sides: State[]): State {
  const isHeld = ({ id, amount, transfer }: Row) =>
    transfer === null ||
    sides.some(
      (side) =>
        side.accountId === result.accountId &&
        side.rows.some((one) => one.id === id && one.transfer === transfer && Number(one.amount) === Number(amount)),
    )
  if (!result.rows.every(isHeld)) throw changedElsewhere()
  return result
}
/** As the server does it: the client does not say what becomes of a transfer. */
const both = (base: State, mine: State, theirs: State) =>
  written(combine(base, withTransfers(mine, base), theirs, currencyOf), theirs)
const changed = (base: State, mine: State, theirs: State) => expect(() => both(base, mine, theirs)).toThrow('changed')
const withRows = (of: State, ...rows: Row[]) => ({ ...of, rows })

test('keeps what only one side changed', () => {
  const mine = { ...whole, description: 'Big shop' }
  const theirs = { ...whole, note: 'Sunday', date: '2030-06-11' }
  expect(both(whole, mine, theirs)).toEqual({ ...theirs, description: 'Big shop' })
})

test('the same change on both sides is no conflict', () => {
  const to = withRows({ ...whole, note: 'Sunday' }, row('a', '-90', { categoryId: 'food' }))
  expect(both(whole, to, to)).toEqual(to)
})

test.each<[string, Partial<State>, Partial<State>]>([
  ['name', { description: 'One' }, { description: 'Two' }],
  ['note', { note: 'One' }, { note: null, description: 'x' }],
  ['day', { date: '2030-06-11' }, { date: '2030-06-12' }],
])('refuses a different %s on each side', (_name, mine, theirs) => {
  changed({ ...whole, note: 'Old' }, { ...whole, ...mine }, { ...whole, ...theirs })
})

describe('parts', () => {
  test('changes of different parts are both kept', () => {
    const mine = withRows(split, row('a', '-60.00', { note: 'Rice' }), row('b', '-40.00'))
    const theirs = withRows(split, row('a', '-60.00'), row('b', '-40.00', { categoryId: 'gifts' }))
    expect(both(split, mine, theirs).rows).toEqual([mine.rows[0], theirs.rows[1]])
  })

  test('a payment split elsewhere keeps its parts and gets the new name', () => {
    const theirs = withRows(whole, row('a', '-60.00', { categoryId: 'food' }), row('b', '-40.00'))
    expect(both(whole, { ...whole, description: 'Big shop' }, theirs)).toEqual({ ...theirs, description: 'Big shop' })
  })

  test('a new category of the whole is not given to one part of it', () => {
    const theirs = withRows(whole, row('a', '-60.00', { categoryId: 'food' }), row('b', '-40.00'))
    changed(whole, withRows(whole, row('a', '-100.00', { categoryId: 'gifts' })), theirs)
    changed(whole, withRows(whole, row('a', '-120.00', { categoryId: 'food' })), theirs)
  })

  test('two ways of splitting one payment conflict', () => {
    changed(
      whole,
      withRows(whole, row('a', '-60.00'), row('mine', '-40.00')),
      withRows(whole, row('a', '-60.00', { categoryId: 'food' }), row('theirs', '-40.00')),
    )
  })

  test('parts that no longer add up to one chosen amount conflict', () => {
    const base = withRows(split, row('a', '-60.00'), row('b', '-40.00'), row('c', '-10.00'))
    const mine = withRows(base, row('a', '-50.00'), row('b', '-50.00'), base.rows[2]!)
    const theirs = withRows(base, row('a', '-60.00'), row('b', '-30.00'), row('c', '-20.00'))
    changed(base, mine, theirs)
  })

  test('a part that was changed elsewhere is not removed or joined away', () => {
    const theirs = withRows(split, split.rows[0]!, row('b', '-40.00', { note: 'From a member' }))
    changed(split, withRows(split, row('a', '-100.00')), theirs)
  })

  test('a note written over the joined one does not take away a new part note', () => {
    const theirs = withRows(split, row('a', '-60.00', { note: 'From a member' }), split.rows[1]!)
    changed(split, { ...withRows(split, row('a', '-100.00')), note: 'Mine' }, theirs)
  })

  const food = withRows(split, row('a', '-60.00', { categoryId: 'food' }), row('b', '-40.00', { categoryId: 'food' }))
  const joinedAs = (categoryId: string) => withRows(split, row('a', '-100.00', { categoryId }))

  test.each<[string, Partial<Row>]>([
    ['note', { note: 'Rice' }],
    ['category', { categoryId: 'gifts' }],
  ])('a new %s of the first part is not lost, nor given to the whole, when joined elsewhere', (_name, change) => {
    changed(food, withRows(food, { ...food.rows[0]!, ...change }, food.rows[1]!), joinedAs('food'))
  })

  test('parts that were joined elsewhere stay so with a new name from here', () => {
    const mine = { ...food, description: 'Big shop' }
    expect(both(food, mine, joinedAs('food'))).toEqual({ ...joinedAs('food'), description: 'Big shop' })
  })

  test.each([0, 1])('parts are not joined here if the category of part %i was changed elsewhere', (i) => {
    const theirs = withRows(food, ...food.rows.map((one, at) => (at === i ? { ...one, categoryId: 'gifts' } : one)))
    changed(food, joinedAs('food'), theirs)
    // Also if the same one is chosen here for the whole: it was chosen for one part there.
    changed(food, joinedAs('gifts'), theirs)
  })

  test('the note of joined parts is the one that was shown, and none is put into it unseen', () => {
    const theirs = withRows(split, row('a', '-60.00', { note: 'From a member' }), split.rows[1]!)
    const mine = { ...joinedAs('food'), note: 'Oats' }
    expect(both(split, mine, split).note).toBe('Oats')
    changed(split, mine, theirs)
    changed(split, mine, { ...split, note: 'Saved' })
    // Joined already, by a try that arrived: a note that differs from it was chosen since.
    const arrived = { ...joinedAs('food'), note: 'X' }
    expect(both(arrived, mine, arrived).note).toBe('Oats')
    changed(arrived, mine, { ...arrived, note: 'From a member' })
  })

  test('a whole payment is not split here if its category was changed elsewhere', () => {
    const mine = withRows(whole, row('a', '-60.00', { categoryId: 'food' }), row('b', '-40.00', { categoryId: 'fun' }))
    changed(whole, mine, withRows(whole, row('a', '-100.00', { categoryId: 'gifts' })))
  })

  test('a part that was removed elsewhere stays removed, unless it was changed here', () => {
    const theirs = withRows(split, row('a', '-100.00'))
    expect(both(split, { ...split, description: 'Big shop' }, theirs).rows).toEqual(theirs.rows)
    changed(split, withRows(split, split.rows[0]!, row('b', '-40.00', { note: 'Mine' })), theirs)
  })
})

test('an amount is not moved into another currency', () => {
  const amount = withRows(whole, row('a', '-120.00', { categoryId: 'food' }))
  const account = { ...whole, accountId: 'php' }
  changed(whole, amount, account)
  changed(whole, account, amount)
  expect(both(whole, amount, { ...whole, accountId: 'other-cad' })).toEqual({ ...amount, accountId: 'other-cad' })
})

describe('transfers', () => {
  const paired = withRows(whole, row('a', '-100.00', { transfer: 'jar' }))
  const amount = (of: State, to: string) => withRows(of, { ...of.rows[0]!, amount: to })

  test('one made elsewhere, or with another side, is not ended unseen', () => {
    const made = withRows(whole, { ...whole.rows[0]!, transfer: 'jar' })
    changed(whole, amount(whole, '-90'), made)
    changed(whole, { ...whole, accountId: 'other-cad' }, made)
    changed(paired, amount(paired, '-90'), withRows(paired, { ...paired.rows[0]!, transfer: 'bank' }))
  })

  test('one that was seen ends, and one made elsewhere stays with a new name', () => {
    expect(both(paired, amount(paired, '-90'), { ...paired, note: 'x' }).rows[0]!.amount).toBe('-90')
    const made = withRows(whole, { ...whole.rows[0]!, transfer: 'jar' })
    expect(both(whole, { ...whole, description: 'Big shop' }, made).rows).toEqual(made.rows)
  })
})

describe('everything here with everything elsewhere', () => {
  const world: World = {
    accounts: ['cad 0', 'cad 1'],
    foreign: ['php', 'php 1'],
    categories: ['gifts', 'fun'],
    newId: () => `new ${++count}`,
  }
  let count = 0
  const inCurrency = (account: string) => (account.startsWith('php') ? 'PHP' : 'CAD')
  const starts = {
    whole: { ...whole, note: 'Saturday' },
    split: {
      ...withRows(
        split,
        row('a', '-60.00', { categoryId: 'food', note: 'Rice' }),
        row('b', '-40.00', { categoryId: 'food' }),
        row('c', '-5.00'),
      ),
      note: 'Saturday',
    },
  }
  const after = (action: Action, base: State, side: Side): State =>
    action.to
      ? action.to(base, side, world)
      : { ...base, rows: base.rows.map((one, i) => (i === action.pairs ? { ...one, transfer: `jar ${side}` } : one)) }
  /** Null if it is refused. Both sides alike, so that they can be swapped. */
  const outcome = (base: State, mine: State, theirs: State) => {
    try {
      return written(combine(base, mine, theirs, inCurrency), mine, theirs)
    } catch (error) {
      expect((error as Error).message).toBe('changed')
      return null
    }
  }

  const pairs = ([['whole', WHOLE], ['split', SPLIT]] as const).flatMap(([kind, actions]) =>
    actions.flatMap((one) => actions.map((other) => [kind, one.name, other.name, one, other] as const)),
  )
  test.each(pairs)('%s: %s here, %s elsewhere', (kind, _one, _other, one, other) => {
    const base = starts[kind]
    const [mine, theirs] = [after(one, base, 0), after(other, base, 1)]
    const result = outcome(base, mine, theirs)
    const swapped = outcome(base, theirs, mine)
    expect(result === null).toBe(isRefused(kind, one.name, other.name))
    if (!result || !swapped) return expect(swapped).toBe(result)
    expect(sameState(result, swapped)).toBe(true)
    expect(problems(base, mine, theirs, result)).toEqual([])
    // Nothing changed on one side leaves the other as it is, and the same on both is one change.
    expect(sameState(outcome(base, mine, mine)!, mine)).toBe(true)
    expect(sameState(outcome(base, mine, base)!, mine)).toBe(true)
    expect(sameState(outcome(base, base, mine)!, mine)).toBe(true)
  })
})
