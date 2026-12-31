import { addMonths } from '../dates.ts'
import { addAmounts, subtract, type Currency, type Money } from '../money.ts'
import type { Holding, HoldingInput, HoldingKind, NetWorth } from '../types.ts'

/** Made-up holdings. The values are oldest first, each with how many months ago it was noted. */
const SEED: { name: string; kind: HoldingKind; currency: Currency; note?: string; values: [monthsAgo: number, value: string][] }[] = [
  {
    name: 'Index fund (retirement)',
    kind: 'investment',
    currency: 'CAD',
    values: [[12, '38250.00'], [9, '39840.50'], [6, '41120.75'], [3, '42010.20'], [0, '43675.40']],
  },
  {
    name: 'Education savings fund',
    kind: 'investment',
    currency: 'CAD',
    values: [[10, '8200.00'], [6, '9450.00'], [3, '10125.60'], [0, '10980.35']],
  },
  { name: 'Car', kind: 'asset', currency: 'CAD', values: [[12, '21500.00'], [6, '19800.00'], [0, '18400.00']] },
  {
    name: 'Loan to a friend',
    kind: 'asset',
    currency: 'CAD',
    note: 'Paid back a little every few months',
    values: [[8, '1500.00'], [4, '1200.00'], [0, '900.00']],
  },
  {
    name: 'Car loan',
    kind: 'loan',
    currency: 'CAD',
    values: [[12, '16400.00'], [9, '15210.00'], [6, '14020.00'], [3, '12830.00'], [0, '11640.00']],
  },
  { name: 'Condo', kind: 'asset', currency: 'PHP', values: [[12, '4200000.00'], [6, '4350000.00'], [0, '4400000.00']] },
  {
    name: 'Mortgage',
    kind: 'loan',
    currency: 'PHP',
    values: [[12, '2950000.00'], [9, '2906500.00'], [6, '2862400.00'], [3, '2817700.00'], [0, '2772400.00']],
  },
  {
    name: 'Owed to family',
    kind: 'liability',
    currency: 'PHP',
    note: 'For the condo down payment',
    values: [[11, '180000.00'], [7, '150000.00'], [3, '120000.00'], [0, '100000.00']],
  },
]

const isOwned = (kind: HoldingKind) => kind === 'investment' || kind === 'asset'

/** The holdings of the sample, held in memory: what is saved is gone when the page reloads. */
export function sampleHoldings(today: string) {
  const thisMonth = today.slice(0, 7)
  let nextId = SEED.length + 1
  let holdings = SEED.map(({ values, ...rest }, index): Holding => {
    // On the first of each month; the newest is of today.
    const history = values.map(([monthsAgo, value]) => ({
      date: monthsAgo ? `${addMonths(thisMonth, -monthsAgo)}-01` : today,
      value,
    }))
    const last = history.at(-1)!
    return { id: `holding-${index + 1}`, ...rest, value: last.value, asOf: last.date, history }
  })

  return {
    /** `accounts` is the sum of the account balances in each currency. */
    netWorth(accounts: Money[]): NetWorth {
      const currencies = [...new Set([...accounts, ...holdings].map((one) => one.currency))].sort()
      return {
        holdings: holdings.map((holding) => ({ ...holding, history: [...holding.history] })),
        currencies: currencies.map((currency) => {
          const sumOf = (owned: boolean) =>
            addAmounts(
              '0.00',
              ...holdings.filter((h) => h.currency === currency && isOwned(h.kind) === owned).map((h) => h.value),
            )
          const inAccounts = addAmounts('0.00', ...accounts.filter((a) => a.currency === currency).map((a) => a.amount))
          const owned = sumOf(true)
          const owed = sumOf(false)
          return { currency, accounts: inAccounts, owned, owed, net: subtract(addAmounts(inAccounts, owned), owed) }
        }),
      }
    },

    save({ id, name, kind, currency, value, asOf, note }: HoldingInput) {
      const entry = { date: asOf, value }
      if (!id) {
        holdings.push({ id: `holding-${nextId++}`, name, kind, currency, value, asOf, note, history: [entry] })
        return
      }
      holdings = holdings.map((holding) => {
        if (holding.id !== id) return holding
        const changed = holding.value !== value || holding.asOf !== asOf
        return { ...holding, name, note, value, asOf, history: changed ? [...holding.history, entry] : holding.history }
      })
    },

    remove(id: string) {
      holdings = holdings.filter((holding) => holding.id !== id)
    },
  }
}
