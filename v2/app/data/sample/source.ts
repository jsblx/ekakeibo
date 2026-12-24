import { isDate, today as todayHere } from '../dates.ts'
import { addAmounts, CURRENCIES, decimalsOf, fromMinorUnits, isAmount, negate, totalsByCurrency } from '../money.ts'
import type { BudgetLine, BudgetTotal, CashFlowLine, DataSource, Item, Page } from '../types.ts'
import { ACCOUNTS, makeRecords, RULES } from './records.ts'

export const PAGE_SIZE = 100

const matches = (text: string, search = '') => text.toLowerCase().includes(search.trim().toLowerCase())

interface Dated {
  id: string
  date: string
}

/** Newest first; the id decides between records of the same day. */
const newestFirst = (a: Dated, b: Dated) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)

/**
 * The page after the cursor. The cursor names the last record seen rather than a position, so that
 * adding or deleting one does not repeat or skip another.
 */
function pageOf<T extends Dated>(sorted: T[], cursor?: string): Page<T> {
  const [date = '', id = ''] = cursor?.split('|') ?? []
  const start = cursor ? sorted.findIndex((record) => newestFirst(record, { date, id }) > 0) : 0
  const items = start < 0 ? [] : sorted.slice(start, start + PAGE_SIZE)
  const last = items.at(-1)
  const more = start >= 0 && start + PAGE_SIZE < sorted.length
  return { items, total: sorted.length, nextCursor: more && last ? `${last.date}|${last.id}` : null }
}

const byCategory = <T extends Item>(a: T & { id: string }, b: T & { id: string }) =>
  a.category.localeCompare(b.category) || a.item.localeCompare(b.item) || a.id.localeCompare(b.id)

function groupByCategory<T extends Item>(lines: T[]): [string, T[]][] {
  const groups = new Map<string, T[]>()
  for (const line of lines) groups.set(line.category, [...(groups.get(line.category) ?? []), line])
  return [...groups]
}

function budgetTotals(lines: BudgetLine[]): BudgetTotal[] {
  const totals = new Map<string, BudgetTotal>()
  for (const { kind, currency, used, budgetToDate } of lines) {
    const key = `${kind} ${currency}`
    const sum = totals.get(key) ?? { kind, currency, used: '0', budgetToDate: '0' }
    totals.set(key, {
      ...sum,
      used: addAmounts(sum.used, used),
      budgetToDate: addAmounts(sum.budgetToDate, budgetToDate),
    })
  }
  return [...totals.values()].sort((a, b) => a.kind.localeCompare(b.kind) * -1 || a.currency.localeCompare(b.currency))
}

/**
 * Made-up data held in memory: what is saved is gone when the page reloads. Nothing is written to
 * localStorage or IndexedDB.
 */
export function createSampleSource({ today = todayHere() } = {}): DataSource {
  const records = makeRecords(today)
  const transactions = records.transactions.sort(newestFirst)
  let notes = records.notes.sort(newestFirst)
  let noteNumber = notes.length
  const currencyOf = new Map(ACCOUNTS.map((account) => [account.id, account.currency]))
  const items = [...new Map(RULES.map(({ item, category }) => [item, { item, category }])).values()].sort(
    (a, b) => a.category.localeCompare(b.category) || a.item.localeCompare(b.item),
  )

  /** The sum for each item and currency, of the transactions in the months that start with `period`. */
  function sumsFor(period: string) {
    const sums = new Map<string, string>()
    for (const { date, item, category, money } of transactions) {
      if (!date.startsWith(period)) continue
      const key = `${money.currency}:${category}:${item}`
      sums.set(key, addAmounts(sums.get(key) ?? '0.00', money.amount))
    }
    return sums
  }

  return {
    savesNotes: true,

    listAccounts: () => Promise.resolve(ACCOUNTS),

    listItems: () => Promise.resolve(items),

    listBudgets({ search }) {
      const thisMonth = sumsFor(today.slice(0, 7))
      const thisYear = sumsFor(today.slice(0, 4))
      const monthNumber = BigInt(today.slice(5, 7))
      const lines = RULES.flatMap(({ accountId, item, category, kind, budget }): BudgetLine[] => {
        if (!budget || !matches(item, search)) return []
        const currency = currencyOf.get(accountId)!
        const id = `${currency}:${category}:${item}`
        const sum = (budget.period === 'monthly' ? thisMonth : thisYear).get(id) ?? '0.00'
        const cents = budget.period === 'monthly' ? budget.cents : (budget.cents * monthNumber) / 12n
        const used = kind === 'spending' ? negate(sum) : sum
        return [{ id, item, category, kind, currency, period: budget.period, budgetToDate: fromMinorUnits(cents, 2), used }]
      }).sort(byCategory)
      const categoryTotals = Object.fromEntries(
        groupByCategory(lines).map(([category, group]) => [category, budgetTotals(group)]),
      )
      return Promise.resolve({ lines, categoryTotals, totals: budgetTotals(lines) })
    },

    getCashFlow({ month, search }) {
      const sums = sumsFor(month)
      const lines = RULES.flatMap(({ accountId, item, category, kind }): CashFlowLine[] => {
        const currency = currencyOf.get(accountId)!
        const id = `${currency}:${category}:${item}`
        const amount = sums.get(id)
        // Without a transaction there is no currency to show a zero in, so the line is left out.
        if (amount === undefined || !matches(item, search)) return []
        return [{ id, item, category, kind, money: { amount, currency } }]
      }).sort(byCategory)
      const categoryTotals = Object.fromEntries(
        groupByCategory(lines).map(([category, group]) => [category, totalsByCurrency(group.map((line) => line.money))]),
      )
      const totals = totalsByCurrency(lines.map((line) => line.money)).map(({ currency, amount: net }) => {
        const sumOf = (kind: CashFlowLine['kind']) =>
          addAmounts(
            '0.00',
            ...lines.filter((l) => l.kind === kind && l.money.currency === currency).map((l) => l.money.amount),
          )
        return { currency, income: sumOf('income'), spending: sumOf('spending'), net }
      })
      const firstMonth = (transactions.at(-1)?.date ?? today).slice(0, 7)
      return Promise.resolve({ lines, categoryTotals, totals, firstMonth })
    },

    listTransactions({ search, accountId, item, cursor }) {
      const found = transactions.filter(
        (t) => matches(t.description, search) && (!accountId || t.accountId === accountId) && (!item || t.item === item),
      )
      const totals = totalsByCurrency(found.map((t) => t.money))
      return Promise.resolve({ ...pageOf(found, cursor), totals })
    },

    listNotes({ search, cursor }) {
      return Promise.resolve(
        pageOf(
          notes.filter((note) => matches(note.description, search)),
          cursor,
        ),
      )
    },

    // Checked here as a server has to check it, whatever the form allowed.
    addNote({ date, description, item, money: { amount, currency } }) {
      const text = description.trim()
      const problem =
        (!isDate(date) && 'Choose a date.') ||
        (!text && 'Write a description.') ||
        (text.length > 200 && 'Use at most 200 characters for the description.') ||
        (!items.some((known) => known.item === item) && 'Choose a category.') ||
        (!CURRENCIES.includes(currency) && 'Choose a currency.') ||
        ((!isAmount(amount) || (amount.split('.')[1]?.length ?? 0) > decimalsOf(currency)) &&
          'Write the amount as a number, like 12.50.')
      if (problem) return Promise.reject(new Error(problem))
      const id = `n${String(noteNumber++).padStart(6, '0')}`
      const note = { id, date, description: text, item, money: { amount, currency } }
      notes = [...notes, note].sort(newestFirst)
      return Promise.resolve(note)
    },

    deleteNote(id) {
      if (!notes.some((note) => note.id === id)) return Promise.reject(new Error('This note no longer exists.'))
      notes = notes.filter((note) => note.id !== id)
      return Promise.resolve()
    },
  }
}
