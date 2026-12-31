/**
 * Made-up data for trying the app. The repository is public: nothing here may come from a real
 * person or account. The same day always gives the same records.
 */
import { addMonths } from '../dates.ts'
import { addAmounts, fromMinorUnits, negate } from '../money.ts'
import type { Account, Item, Kind, LooseEntry, Transaction } from '../types.ts'

const mine = { ownerId: 'me', isMine: true }

export const ACCOUNTS: Account[] = [
  { ...mine, id: 'chequing', name: 'Everyday Chequing', currency: 'CAD' },
  { ...mine, id: 'savings', name: 'Rainy Day Savings', currency: 'CAD' },
  { ...mine, id: 'peso', name: 'Peso Savings', currency: 'PHP' },
  { ...mine, id: 'wallet', name: 'Pocket Wallet', currency: 'PHP' },
  { ...mine, id: 'travel', name: 'Travel Card', currency: 'USD' },
  // Of the other member of the household, who shares it with the sample person.
  { id: 'joint', name: 'Joint Household', currency: 'CAD', ownerId: 'robin', ownerName: 'Robin Sample', isMine: false },
]

/** The one account that belongs to somebody else. */
export const JOINT = 'joint'

export interface Rule extends Item {
  accountId: string
  kind: Kind
  /** How often in a month. */
  times: number
  /** Smallest and largest amount, in cents. */
  range: [number, number]
  descriptions: string[]
  /** The budget in cents, for a month or a year. */
  budget?: { cents: bigint; period: 'monthly' | 'yearly' }
}

const monthly = (cents: bigint) => ({ cents, period: 'monthly' }) as const
const yearly = (cents: bigint) => ({ cents, period: 'yearly' }) as const

const rule = (
  accountId: string,
  category: string,
  item: string,
  times: number,
  range: [number, number],
  descriptions: string[],
  budget?: Rule['budget'],
): Rule => ({ accountId, category, item, kind: category === 'Income' ? 'income' : 'spending', times, range, descriptions, budget })

export const RULES: Rule[] = [
  rule('chequing', 'Income', 'Salary', 2, [210_000, 225_000], ['Pay deposit'], monthly(430_000n)),
  rule('chequing', 'Income', 'Side work', 1, [15_000, 60_000], ['Weekend project', 'Tutoring'], monthly(30_000n)),
  rule('savings', 'Income', 'Interest', 1, [900, 2_400], ['Monthly interest']),
  rule('chequing', 'Housing', 'Rent', 1, [165_000, 165_000], ['Apartment rent'], monthly(165_000n)),
  rule('chequing', 'Housing', 'Utilities', 2, [4_000, 9_500], ['Power bill', 'Water bill'], monthly(16_000n)),
  rule('chequing', 'Housing', 'Internet', 1, [7_500, 7_500], ['Home internet'], monthly(7_500n)),
  rule('chequing', 'Food', 'Groceries', 9, [2_500, 11_000], ['Corner grocery', 'Farm market', 'Bulk store'], monthly(60_000n)),
  rule('chequing', 'Food', 'Dining out', 7, [1_500, 7_500], ['Noodle bar', 'Pizza night', 'Brunch'], monthly(25_000n)),
  rule('chequing', 'Food', 'Coffee', 12, [350, 900], ['Coffee stand', 'Bakery coffee'], monthly(7_000n)),
  rule('chequing', 'Transport', 'Transit', 9, [325, 1_100], ['Bus fare', 'Train fare'], monthly(9_000n)),
  rule('chequing', 'Transport', 'Fuel', 3, [3_500, 7_000], ['Fuel stop'], monthly(18_000n)),
  rule('chequing', 'Health', 'Pharmacy', 2, [800, 4_500], ['Pharmacy'], yearly(60_000n)),
  rule('chequing', 'Health', 'Fitness', 1, [4_500, 4_500], ['Gym membership'], monthly(4_500n)),
  rule('chequing', 'Leisure', 'Streaming', 2, [900, 1_900], ['Film service', 'Music service'], monthly(3_000n)),
  rule('chequing', 'Leisure', 'Hobbies', 3, [1_200, 8_000], ['Art supplies', 'Book shop', 'Garden centre'], yearly(180_000n)),
  rule('chequing', 'Leisure', 'Gifts', 1, [2_000, 9_000], ['Birthday present', 'Flowers'], yearly(70_000n)),
  rule('peso', 'Income', 'Rental income', 1, [1_800_000, 1_800_000], ['Room rental'], monthly(1_800_000n)),
  rule('peso', 'Family', 'Family support', 2, [400_000, 600_000], ['Family transfer'], monthly(1_100_000n)),
  rule('peso', 'Housing', 'Utilities', 2, [90_000, 250_000], ['Power bill', 'Water bill'], monthly(400_000n)),
  rule('wallet', 'Food', 'Groceries', 8, [45_000, 220_000], ['Wet market', 'Supermarket'], monthly(1_000_000n)),
  rule('wallet', 'Food', 'Dining out', 7, [15_000, 90_000], ['Food stall', 'Family lunch'], monthly(350_000n)),
  rule('wallet', 'Transport', 'Transit', 10, [1_500, 18_000], ['Jeepney fare', 'Tricycle fare'], monthly(100_000n)),
  rule('travel', 'Income', 'Freelance', 1, [20_000, 90_000], ['Design invoice'], monthly(50_000n)),
  rule('travel', 'Travel', 'Lodging', 1, [9_000, 26_000], ['Guest house', 'City hostel'], yearly(240_000n)),
  rule('travel', 'Travel', 'Meals away', 3, [900, 4_500], ['Airport meal', 'Diner'], yearly(120_000n)),
  rule('travel', 'Leisure', 'Software', 2, [500, 2_200], ['Photo storage', 'Editing app'], monthly(3_500n)),
]

/**
 * What is paid from the joint account, in the categories of its owner. Each has the same name, and so
 * the same code, as one of the sample person's own, whose budget counts it too.
 */
export const JOINT_RULES: Rule[] = [
  rule(JOINT, 'Food', 'Groceries', 3, [3_000, 9_000], ['Household groceries', 'Market stall']),
  rule(JOINT, 'Food', 'Dining out', 1, [2_500, 6_000], ['Dinner for two']),
  rule(JOINT, 'Housing', 'Utilities', 1, [3_000, 6_500], ['Heating bill']),
]

/** The id of a category of the owner of the joint account; those of the sample person have their name as id. */
export const jointCategory = (item: string) => `robin:${item}`

/** So many months ago, budgets went up to this many percent of what they are now. */
const RAISES = [
  { monthsAgo: 8, percent: 94n },
  { monthsAgo: 5, percent: 100n },
]

/** What the budget of a rule was: each amount in cents counts from its month on. The first one is from `firstMonth`. */
export function budgetSteps({ budget, range }: Rule, today: string, firstMonth: string): { from: string; cents: bigint }[] {
  if (!budget) return []
  // What costs the same every month was always planned at that.
  if (range[0] === range[1]) return [{ from: firstMonth, cents: budget.cents }]
  return [
    { from: firstMonth, cents: (budget.cents * 88n) / 100n },
    ...RAISES.map(({ monthsAgo, percent }) => ({
      from: addMonths(today.slice(0, 7), -monthsAgo),
      cents: (budget.cents * percent) / 100n,
    })),
  ]
}

const LOOSE_TEXTS = [
  'Split the dinner bill',
  'Lent cash for the bus',
  'Deposit for the bike repair',
  'Paid ahead for the workshop',
  'Refund still to come',
  'Shared market run',
]

/** How many months of transactions there are, the current one included. */
const MONTHS = 24

/**
 * How many pairs that look like transfers and suggested category rules Home names, which are as many as
 * Transfers and Category rules list.
 */
export const SUGGESTIONS = { pairs: 1, rules: 1 }

/** What was on each account before the first transaction, in cents. */
export const OPENING: Record<string, bigint> = {
  chequing: 180_000n,
  savings: 950_000n,
  peso: 4_500_000n,
  wallet: 60_000_000n,
  travel: 120_000n,
  joint: 900_000n,
}

/** A small repeatable random number generator (mulberry32), from 0 up to 1. */
function randomNumbers(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Without the balance, which needs all of them in order. */
export type SampleTransaction = Omit<Transaction, 'balance'>

const idAt = (place: number) => `t${String(place).padStart(6, '0')}`

/**
 * The rows of one payment as the list has them: one, or one for each part of a split, which all carry
 * the placeholder tag. `place` is how many rows there are before it, which makes the ids.
 */
export function paymentRows(
  place: number,
  payment: { account: Account; date: string; description: string; isNote: boolean; note?: string; addedBy?: string },
  parts: { amount: string; categoryId: string | null; item: string | null; note?: string | null }[],
): SampleTransaction[] {
  const { account, date, description, isNote, note, addedBy } = payment
  const isSplit = parts.length > 1
  const whole = addAmounts('0.00', ...parts.map((part) => part.amount))
  const allParts = parts.map((part, at) => ({
    id: idAt(place + at),
    amount: part.amount,
    categoryId: part.categoryId,
    note: part.note ?? null,
    isTransfer: false,
  }))
  return parts.map((part, at) => ({
    id: idAt(place + at),
    date,
    description,
    categoryId: part.categoryId,
    item: part.item,
    isMine: account.isMine,
    isNote,
    splitsToAdjust: false,
    accountId: account.id,
    accountName: account.name,
    money: { amount: part.amount, currency: account.currency },
    ...(note && { note }),
    ...(addedBy && { addedBy }),
    ...(isSplit && {
      splitId: `split-${idAt(place)}`,
      // The balance after all of it is filled in with the balances.
      split: { amount: whole, parts: parts.length, balance: '' },
      allParts,
      ...(part.note && { partNote: part.note }),
    }),
  }))
}

const dayBefore = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)

/**
 * Placeholders entered by hand, which the bank's record has not replaced yet. They count like any other
 * payment. The two on the account of every day have words and amounts that nothing else there has.
 */
const NOTES: { accountId: string; daysAgo: number; description: string; parts: [item: string, amount: string][] }[] = [
  { accountId: 'chequing', daysAgo: 0, description: 'Hardware and garden haul', parts: [['Hobbies', '-72.18'], ['Gifts', '-46.25']] },
  {
    accountId: 'chequing',
    daysAgo: 1,
    description: 'Warehouse club trip',
    parts: [['Groceries', '-98.12'], ['Pharmacy', '-22.40'], ['Hobbies', '-22.75']],
  },
  { accountId: 'wallet', daysAgo: 3, description: 'Fiesta supplies', parts: [['Groceries', '-1860.55']] },
]

export function makeRecords(today: string, monthCount = MONTHS): {
  transactions: SampleTransaction[]
  looseEntries: LooseEntry[]
} {
  const random = randomNumbers(20)
  const upTo = (count: number) => Math.floor(random() * count)
  const accounts = new Map(ACCOUNTS.map((account) => [account.id, account]))
  const transactions: SampleTransaction[] = []
  const looseEntries: LooseEntry[] = []

  for (let back = monthCount - 1; back >= 0; back--) {
    const month = addMonths(today.slice(0, 7), -back)
    // In the current month nothing lies after today.
    const lastDay = back === 0 ? Number(today.slice(8)) : 28
    const day = () => `${month}-${String(1 + upTo(lastDay)).padStart(2, '0')}`

    for (const { accountId, item, kind, times, range, descriptions } of RULES) {
      const account = accounts.get(accountId)!
      for (let i = 0; i < times; i++) {
        const [low, high] = range
        const amount = fromMinorUnits(BigInt(low + upTo(high - low + 1)), 2)
        transactions.push({
          id: `t${String(transactions.length).padStart(6, '0')}`,
          date: day(),
          description: descriptions[upTo(descriptions.length)]!,
          categoryId: item,
          item,
          isMine: true,
          isNote: false,
          splitsToAdjust: false,
          accountId,
          accountName: account.name,
          money: { amount: kind === 'income' ? amount : negate(amount), currency: account.currency },
        })
      }
    }

    for (let i = 0; i < 6; i++) {
      const rule = RULES[upTo(RULES.length)]!
      looseEntries.push({
        id: `n${String(looseEntries.length).padStart(6, '0')}`,
        date: day(),
        description: LOOSE_TEXTS[upTo(LOOSE_TEXTS.length)]!,
        categoryId: rule.item,
        item: rule.item,
        money: {
          amount: negate(fromMinorUnits(BigInt(500 + upTo(20_000)), 2)),
          currency: accounts.get(rule.accountId)!.currency,
        },
        note: i === 0 ? 'Settle this by the end of the month' : null,
        version: 'sample',
      })
    }
  }
  // Two payments of this month that have no category yet, for Home and Transactions to name. One takes
  // back the other, so that every sum by category still agrees with what is in the accounts. Made after
  // all the others, so that those stay as they are.
  const chequing = accounts.get('chequing')!
  for (const [description, amount] of [
    ['Card payment', '-31.75'],
    ['Card payment taken back', '31.75'],
  ] as const) {
    transactions.push({
      id: `t${String(transactions.length).padStart(6, '0')}`,
      date: `${today.slice(0, 7)}-01`,
      description,
      categoryId: null,
      item: null,
      isMine: true,
      isNote: false,
      splitsToAdjust: false,
      accountId: chequing.id,
      accountName: chequing.name,
      money: { amount, currency: chequing.currency },
    })
  }
  // The joint account, with numbers of its own and made after all the others, so that those stay as they are.
  const jointRandom = randomNumbers(21)
  const jointUpTo = (count: number) => Math.floor(jointRandom() * count)
  const joint = accounts.get(JOINT)!
  for (let back = monthCount - 1; back >= 0; back--) {
    const month = addMonths(today.slice(0, 7), -back)
    const lastDay = back === 0 ? Number(today.slice(8)) : 28
    for (const { item, times, range, descriptions } of JOINT_RULES) {
      for (let i = 0; i < times; i++) {
        const [low, high] = range
        transactions.push({
          id: `t${String(transactions.length).padStart(6, '0')}`,
          date: `${month}-${String(1 + jointUpTo(lastDay)).padStart(2, '0')}`,
          description: descriptions[jointUpTo(descriptions.length)]!,
          categoryId: jointCategory(item),
          item,
          isMine: false,
          isNote: false,
          splitsToAdjust: false,
          accountId: joint.id,
          accountName: joint.name,
          money: { amount: negate(fromMinorUnits(BigInt(low + jointUpTo(high - low + 1)), 2)), currency: joint.currency },
        })
      }
    }
  }
  // The placeholders, made last of all, so that everything else stays as it is.
  for (const { accountId, daysAgo, description, parts } of NOTES) {
    transactions.push(
      ...paymentRows(
        transactions.length,
        { account: accounts.get(accountId)!, date: dayBefore(today, daysAgo), description, isNote: true },
        parts.map(([item, amount]) => ({ amount, categoryId: item, item })),
      ),
    )
  }
  return { transactions, looseEntries }
}
