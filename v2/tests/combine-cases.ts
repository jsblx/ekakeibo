import type { State } from '../server/combine.ts'

/**
 * Everything that can be done to a payment in one place while something else is done to it in another,
 * and which two of these cannot be combined. The list of those is written by hand, from what a person
 * would expect. The unit tests hold the rule against it, and the database tests the whole server.
 */

export interface World {
  /** Accounts: two more in the same currency, and two in another one. */
  accounts: [string, string]
  foreign: [string, string]
  /** One for each side. The payment starts with neither. */
  categories: [string, string]
  newId: () => string
}
/** 0 or 1: the two sides choose different values wherever there is a choice. */
export type Side = 0 | 1
type Row = State['rows'][number]
export interface Action {
  name: string
  /** What is wanted. Without it, the transfer of a part is made, which no drawer does with a save. */
  to?: (state: State, side: Side, world: World) => State
  /** Which row becomes a side of a transfer. */
  pairs?: number
}

const row = (at: number, change: (row: Row, side: Side, world: World) => Partial<Row>): Action['to'] =>
  (state, side, world) => ({
    ...state,
    rows: state.rows.map((one, i) => (i === at ? { ...one, ...change(one, side, world) } : one)),
  })
const minus = (amount: string) => (_row: Row, side: Side) => ({ amount: `-${Number(amount) + side}.00` })
const added = (amount: string, categoryId: string | null, world: World): Row => ({
  id: world.newId(), amount, categoryId, note: null, transfer: null,
})

const ANY: Action[] = [
  { name: 'name', to: (state, side) => ({ ...state, description: `Name ${side}` }) },
  { name: 'date', to: (state, side) => ({ ...state, date: `2030-07-0${side + 1}` }) },
  { name: 'account', to: (state, side, { accounts }) => ({ ...state, accountId: accounts[side] }) },
  { name: 'currency', to: (state, side, { foreign }) => ({ ...state, accountId: foreign[side] }) },
  { name: 'note', to: (state, side) => ({ ...state, note: `Note ${side}` }) },
  { name: 'transfer', pairs: 0 },
]

/** From a payment of 100.00 that is not split. */
export const WHOLE: Action[] = [
  ...ANY,
  { name: 'amount', to: row(0, minus('120')) },
  { name: 'category', to: row(0, (_row, side, { categories }) => ({ categoryId: categories[side] })) },
  {
    name: 'split',
    to: (state, _side, world) => ({
      ...state,
      rows: [{ ...state.rows[0]!, amount: '-60.00', note: 'Rice' }, added('-40.00', world.categories[0], world)],
    }),
  },
]

/** From a payment with parts of 60.00, 40.00 and 5.00. */
export const SPLIT: Action[] = [
  ...ANY,
  { name: 'amount', to: row(0, minus('70')) },
  { name: 'category', to: row(0, (_row, side, { categories }) => ({ categoryId: categories[side] })) },
  { name: 'part note', to: row(0, (_row, side) => ({ note: `Part note ${side}` })) },
  { name: 'note of part 2', to: row(1, (_row, side) => ({ note: `Other ${side}` })) },
  { name: 'transfer of part 2', pairs: 1 },
  { name: 'add', to: (state, _side, world) => ({ ...state, rows: [...state.rows, added('-3.00', null, world)] }) },
  { name: 'remove part 2', to: (state) => ({ ...state, rows: state.rows.filter((_row, i) => i !== 1) }) },
  {
    name: 'join',
    to: (state, side, { categories }) => ({
      ...state,
      note: `Joined ${side}`,
      rows: [{ ...state.rows[0]!, amount: '-105.00', categoryId: categories[side], note: null }],
    }),
  },
]

/** What cannot be combined with what, in either order. */
export const REFUSED: Record<'whole' | 'split', Record<string, string[]>> = {
  whole: {
    name: ['name'],
    date: ['date'],
    account: ['account', 'currency', 'transfer'],
    currency: ['currency', 'transfer', 'amount', 'split'],
    note: ['note'],
    transfer: ['transfer', 'amount', 'split'],
    amount: ['amount', 'split'],
    category: ['category', 'split'],
    split: ['split'],
  },
  split: {
    name: ['name'],
    date: ['date'],
    account: ['account', 'currency', 'transfer', 'transfer of part 2'],
    currency: ['currency', 'transfer', 'transfer of part 2', 'amount', 'add', 'remove part 2', 'join'],
    note: ['note', 'join'],
    transfer: ['transfer', 'amount', 'join'],
    amount: ['amount', 'add', 'remove part 2', 'join'],
    category: ['category', 'join'],
    'part note': ['part note', 'join'],
    'note of part 2': ['note of part 2', 'remove part 2', 'join'],
    'transfer of part 2': ['transfer of part 2', 'remove part 2', 'join'],
    add: ['add', 'remove part 2', 'join'],
    // Removing the same part twice is one change.
    'remove part 2': ['join'],
    join: ['join'],
  },
}

export const isRefused = (kind: 'whole' | 'split', one: string, other: string) =>
  Boolean(REFUSED[kind][one]?.includes(other) || REFUSED[kind][other]?.includes(one))

/** Every single thing that a state says, to see that a change is in it. */
export function facts(state: State): Map<string, string> {
  const all = new Map<string, string>([
    ['date', state.date],
    ['name', state.description],
    ['account', state.accountId],
    ['note', String(state.note)],
  ])
  for (const { id, amount, categoryId, note, transfer } of state.rows) {
    all.set(`${id} amount`, String(Number(amount)))
    all.set(`${id} category`, String(categoryId))
    all.set(`${id} note`, String(note))
    all.set(`${id} transfer`, String(transfer))
  }
  return all
}

/** What is wrong with a state that is said to have both changes in it. */
export function problems(base: State, one: State, other: State, result: State): string[] {
  const [before, a, b, after] = [facts(base), facts(one), facts(other), facts(result)]
  const wrong: string[] = []
  for (const key of new Set([...before.keys(), ...a.keys(), ...b.keys(), ...after.keys()])) {
    for (const side of [a, b]) {
      if (side.get(key) !== before.get(key) && side.get(key) !== after.get(key)) wrong.push(`${key}: a change is lost`)
    }
    if (![a.get(key), b.get(key)].includes(after.get(key))) wrong.push(`${key}: chosen by nobody`)
  }
  return wrong
}
