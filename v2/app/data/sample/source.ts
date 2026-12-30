import { budgetFigures, budgetOfMonth } from '../budget-figures.ts'
import { XLSX_TYPE } from '../export-file.ts'
import { addMonths, monthEnd, monthsBetween, monthsFrom, today as todayHere } from '../dates.ts'
import { addAmounts, decimalsOf, fromMinorUnits, negate, signOf, totalsByCurrency } from '../money.ts'
import { cursorAfterNote, firstPage } from '../note-places.ts'
import { forecastReport, monthlyReport, ratiosReport, trendReport, yearsReport } from '../reports.ts'
import type { ReportFrame, ReportName, Reports } from '../report-types.ts'
import { budgetTotals, cashFlowTotals } from '../totals.ts'
import type { BudgetLine, BudgetMonth, CashFlowLine, CashFlowMonth, Category, DataSource, Favourite, Item, Kind, Page, Transaction } from '../types.ts'
import { ACCOUNTS, budgetSteps, makeRecords, OPENING, RULES, SUGGESTIONS } from './records.ts'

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

/** Income first. */
const byKind = (a: { kind: Kind }, b: { kind: Kind }) => a.kind.localeCompare(b.kind)

/** Without a filter, everything is chosen. */
const chosen = (ids: string[] | undefined, id: string | null) => !ids?.length || ids.includes(id ?? 'none')

function withBalances(newestFirst: Omit<Transaction, 'balance'>[]): Transaction[] {
  const balances = new Map(ACCOUNTS.map(({ id }) => [id, fromMinorUnits(OPENING[id] ?? 0n, 2)]))
  return newestFirst
    .toReversed()
    .map((transaction) => {
      const balance = addAmounts(balances.get(transaction.accountId)!, transaction.money.amount)
      balances.set(transaction.accountId, balance)
      return { ...transaction, balance }
    })
    .reverse()
}

/**
 * Made-up data held in memory: what is saved is gone when the page reloads. Nothing is written to
 * localStorage or IndexedDB.
 */
const noPage = { items: [], nextCursor: null, total: 0 }

export function createSampleSource({ today = todayHere() } = {}): DataSource {
  const records = makeRecords(today)
  const transactions = withBalances(records.transactions.sort(newestFirst))
  const { notes } = records
  const looseEntries = records.looseEntries.sort(newestFirst)
  const currencyOf = new Map(ACCOUNTS.map((account) => [account.id, account.currency]))
  // The name of the item is also its id here.
  const categories = [
    ...new Map(
      RULES.map(({ item, category, kind }): [string, Category] => [
        item,
        { id: item, ownerId: 'me', isMine: true, code: `${kind === 'income' ? 'Inflow' : 'Outflow'}:${item}`, item, category, kind },
      ]),
    ).values(),
  ].sort((a, b) => a.category.localeCompare(b.category) || a.item.localeCompare(b.item))
  const favourites = new Map<string, Favourite[]>()

  /** The sum for each item and currency, of the transactions in the months that start with `period`. */
  function sumsFor(period: string) {
    const sums = new Map<string, string>()
    for (const { date, item, money } of transactions) {
      if (!date.startsWith(period)) continue
      const key = `${money.currency}:${item}`
      sums.set(key, addAmounts(sums.get(key) ?? '0.00', money.amount))
    }
    return sums
  }

  return {
    savesBooks: false,

    listAccounts: () => Promise.resolve(ACCOUNTS),

    listCategories: () => Promise.resolve(categories),

    listBudgets({ search, categoryIds }) {
      const sums = { monthly: sumsFor(today.slice(0, 7)), yearly: sumsFor(today.slice(0, 4)) }
      const lines = RULES.flatMap(({ accountId, item, category, kind, budget: plan }): BudgetLine[] => {
        if (!plan || !matches(item, search) || !chosen(categoryIds, item)) return []
        const currency = currencyOf.get(accountId)!
        const sum = sums[plan.period].get(`${currency}:${item}`) ?? '0.00'
        const budget = { budget: fromMinorUnits(plan.cents, 2), period: plan.period, currency }
        return [
          {
            id: `${currency}:${category}:${item}`,
            categoryId: item,
            item,
            category,
            kind,
            ...budget,
            ...budgetFigures(budget, kind === 'spending' ? negate(sum) : sum, today),
          },
        ]
      }).sort(byCategory)
      return Promise.resolve({ lines, totals: budgetTotals(lines) })
    },

    listBudgetMonths({ from, until }) {
      const firstMonth = transactions.at(-1)!.date.slice(0, 7)
      const spending = RULES.filter((rule) => rule.kind === 'spending').map((rule) => ({
        ...rule,
        currency: currencyOf.get(rule.accountId)!,
        steps: budgetSteps(rule, today, firstMonth),
      }))
      const months = monthsFrom(from, monthsBetween(from, until) + 1)
      return Promise.resolve(
        [...new Set(spending.map((rule) => rule.currency))].sort().map((currency) => {
          const rules = spending.filter((rule) => rule.currency === currency)
          return {
            currency,
            months: months.map((month): BudgetMonth => {
              const sums = sumsFor(month)
              const planned = (period: 'monthly' | 'yearly') =>
                addAmounts(
                  '0',
                  ...rules
                    .filter((rule) => rule.budget?.period === period)
                    .map((rule) => fromMinorUnits(rule.steps.findLast((step) => step.from <= month)?.cents ?? 0n, 2)),
                )
              return {
                month,
                spent: negate(addAmounts('0.00', ...rules.map(({ item }) => sums.get(`${currency}:${item}`) ?? '0.00'))),
                budget:
                  month < firstMonth
                    ? null
                    : budgetOfMonth({ monthly: planned('monthly'), yearly: planned('yearly') }, currency),
              }
            }),
          }
        }),
      )
    },

    getCashFlow({ month, search, categoryIds, hideZero }) {
      const sums = sumsFor(month)
      const counts = new Map<string, number>()
      for (const { date, item, money } of transactions) {
        const key = `${money.currency}:${item}`
        if (date.startsWith(month)) counts.set(key, (counts.get(key) ?? 0) + 1)
      }
      const lines = RULES.flatMap(({ accountId, item, category, kind }): CashFlowLine[] => {
        const currency = currencyOf.get(accountId)!
        const amount = sums.get(`${currency}:${item}`) ?? '0.00'
        if (!matches(item, search) || !chosen(categoryIds, item) || (hideZero && signOf(amount) === 0)) return []
        const id = `${currency}:${category}:${item}`
        const count = counts.get(`${currency}:${item}`) ?? 0
        return [{ id, categoryId: item, item, category, ownerName: null, kind, money: { amount, currency }, count }]
      }).sort((a, b) => byKind(a, b) || byCategory(a, b))
      const firstMonth = (transactions.at(-1)?.date ?? today).slice(0, 7)
      return Promise.resolve({ lines, totals: cashFlowTotals(lines), firstMonth })
    },

    listCashFlowMonths({ from, until, categoryIds }) {
      const months = monthsFrom(from, monthsBetween(from, until) + 1).flatMap((month): CashFlowMonth[] => {
        const sums = sumsFor(month)
        // As the lines of Cash Flow: what there is a rule for, in its currency.
        const lines = RULES.flatMap(({ accountId, item, category, kind }): CashFlowLine[] => {
          const currency = currencyOf.get(accountId)!
          const amount = sums.get(`${currency}:${item}`)
          if (amount === undefined || !chosen(categoryIds, item)) return []
          const id = `${currency}:${category}:${item}`
          const money = { amount, currency }
          return [{ id, categoryId: item, item, category, ownerName: null, kind, money, count: 0 }]
        })
        return cashFlowTotals(lines).map((total) => ({ month, ...total }))
      })
      return Promise.resolve(months)
    },

    listTransactions({ search, accountIds, categoryIds, currency, month, cursor }) {
      const found = transactions.filter(
        (t) =>
          matches(t.description, search) &&
          (!accountIds?.length || accountIds.includes(t.accountId)) &&
          chosen(categoryIds, t.categoryId) &&
          (!currency || t.money.currency === currency) &&
          (!month || t.date.startsWith(month)),
      )
      const totals = totalsByCurrency(found.map((t) => t.money))
      const flows = totals.map((total) => {
        const sumOf = (sign: number) =>
          addAmounts(
            '0.00',
            ...found
              .filter((t) => t.money.currency === total.currency && signOf(t.money.amount) === sign)
              .map((t) => t.money.amount),
          )
        return { currency: total.currency, in: sumOf(1), out: sumOf(-1) }
      })
      const foundNotes = notes.filter(
        (note) =>
          matches(note.description, search) &&
          (!accountIds?.length || accountIds.includes(note.accountId)) &&
          chosen(categoryIds, note.item) &&
          (!currency || note.money.currency === currency) &&
          (!month || note.date.startsWith(month)),
      )
      const [date = '', ...place] = cursor?.split('|') ?? []
      const id = place.at(-1) ?? ''
      const afterNote = place.length > 1
      const { rows, notes: shownNotes, last } = firstPage(
        found.filter((t) => !cursor || (afterNote ? t.date < date : newestFirst(t, { date, id }) > 0)),
        foundNotes.filter((note) => !cursor || (afterNote ? newestFirst(note, { date, id }) > 0 : note.date <= date)),
        PAGE_SIZE,
      )
      const page = {
        items: rows,
        notes: shownNotes,
        total: found.length,
        noteCount: foundNotes.length,
        nextCursor:
          last && ('row' in last ? `${last.row.date}|${last.row.id}` : cursorAfterNote(last.note.date, last.note.id)),
      }
      // Nothing here is split or a transfer, so a day is the sum of what is on the chosen accounts.
      const days = [...new Set(page.items.map((t) => t.date))].map((date) => ({
        date,
        totals: totalsByCurrency(
          transactions
            .filter(
              (t) =>
                t.date === date &&
                (!accountIds?.length || accountIds.includes(t.accountId)) &&
                (!currency || t.money.currency === currency),
            )
            .map((t) => t.money),
        ),
      }))
      return Promise.resolve({ ...page, totals, flows, payments: found.length, days })
    },

    getAccountSummary({ accountId, month }) {
      const balances = ACCOUNTS.map(({ id, currency }) => ({
        accountId: id,
        currency,
        balance: addAmounts(
          fromMinorUnits(OPENING[id] ?? 0n, 2),
          ...transactions.filter((t) => t.accountId === id).map((t) => t.money.amount),
        ),
      }))
      const chosen = balances.filter((one) => !accountId || one.accountId === accountId)
      const currencies = [...new Set(chosen.map((one) => one.currency))].sort().map((currency) => {
        const own = transactions.filter(
          (t) => t.money.currency === currency && (!accountId || t.accountId === accountId),
        )
        const sumOf = (period: string, sign?: 1 | -1) =>
          addAmounts(
            '0.00',
            ...own
              .filter((t) => t.date.startsWith(period) && (!sign || signOf(t.money.amount) === sign))
              .map((t) => t.money.amount),
          )
        const year = monthsFrom(`${month.slice(0, 4)}-01`, Number(month.slice(5)))
        const before = addAmounts(
          '0.00',
          ...chosen
            .filter((one) => one.currency === currency)
            .map((one) => fromMinorUnits(OPENING[one.accountId] ?? 0n, 2)),
          ...own.filter((t) => t.date < year[0]!).map((t) => t.money.amount),
        )
        let running = before
        return {
          currency,
          balance: addAmounts('0.00', ...chosen.filter((one) => one.currency === currency).map((one) => one.balance)),
          in: sumOf(month, 1),
          out: negate(sumOf(month, -1)),
          months: year.map((one) => sumOf(one)),
          cash: { before, months: year.map((one) => (running = addAmounts(running, sumOf(one)))) },
        }
      })
      return Promise.resolve({
        balances: balances.map(({ accountId: id, balance }) => ({ accountId: id, balance })),
        currencies,
      })
    },

    getForecast(currency) {
      const thisMonth = today.slice(0, 7)
      const own = transactions.filter((t) => t.money.currency === currency)
      const firstMonth = own.at(-1)?.date.slice(0, 7) ?? null
      // As many as the server reads: the twelve months before this one, and this one.
      const months = monthsFrom(addMonths(thisMonth, -12), 13)
      const sums = months.map((month) => [month, sumsFor(month)] as const)
      const rules = RULES.filter((rule) => currencyOf.get(rule.accountId) === currency)
      const lines = rules.map(({ item, category, kind }) => ({
        id: `${currency}:${category}:${item}`,
        item,
        category,
        kind,
        ownerName: null,
        sums: Object.fromEntries(sums.map(([month, of]) => [month, of.get(`${currency}:${item}`) ?? '0.00'])),
      }))
      const cashNow = addAmounts(
        '0.00',
        ...ACCOUNTS.filter((account) => account.currency === currency).map((account) =>
          fromMinorUnits(OPENING[account.id] ?? 0n, 2),
        ),
        ...own.filter((t) => t.date < monthEnd(thisMonth)).map((t) => t.money.amount),
      )
      // Without the budgets, which Home does not show and which do not change where the money ends up.
      const report = forecastReport({ thisMonth, firstMonth, decimals: decimalsOf(currency), lines, budgets: {}, cashNow })
      return Promise.resolve({ currency, firstMonth, ...report })
    },

    countSuggestions: () => Promise.resolve(SUGGESTIONS),

    listLooseEntries({ search, categoryIds, currency, month, cursor }) {
      const found = looseEntries.filter(
        (entry) =>
          (matches(entry.description, search) || matches(entry.note ?? '', search)) &&
          chosen(categoryIds, entry.categoryId) &&
          (!currency || entry.money.currency === currency) &&
          (!month || entry.date.startsWith(month)),
      )
      return Promise.resolve({ ...pageOf(found, cursor), totals: totalsByCurrency(found.map((entry) => entry.money)) })
    },

    listFavourites: (list) => Promise.resolve(favourites.get(list) ?? []),

    saveFavourites(list, order) {
      favourites.set(list, order)
      return Promise.resolve()
    },

    // What the pages behind More ask for. Nothing is made up for them yet: every answer is empty,
    // but for the two that share their place in the cache with the lists above.
    listCategoryDetails: () => Promise.resolve(categories.map((category) => ({ ...category, uses: 0 }))),

    getReport<Name extends ReportName>(name: Name, { currency, year }: { currency: string; year: number }) {
      const thisMonth = today.slice(0, 7)
      const none = { firstMonth: null, decimals: 2, lines: [] }
      const reports: Reports = {
        monthly: monthlyReport({ ...none, year, thisMonth, cashBefore: '0.00' }),
        forecast: forecastReport({ ...none, thisMonth, budgets: {}, cashNow: '0.00' }),
        years: yearsReport({ year, until: today, untilBefore: today, lines: [] }),
        ratios: ratiosReport({ year, until: today, lines: [] }),
        trend: trendReport({ ...none, thisMonth }),
      }
      return Promise.resolve<Reports[Name] & ReportFrame>({ ...reports[name], currency, firstMonth: null })
    },

    listProjects: () => Promise.resolve([]),
    listProjectEntries: () => Promise.resolve(noPage),

    listAccountDetails: () =>
      Promise.resolve(
        ACCOUNTS.map((account) => {
          const openingBalance = fromMinorUnits(OPENING[account.id] ?? 0n, 2)
          const balance = transactions.find((t) => t.accountId === account.id)?.balance ?? openingBalance
          return { ...account, ownerName: '', openingBalance, balance, shares: [] }
        }),
      ),

    listGroups: () => Promise.resolve([]),
    listInvitations: () => Promise.resolve([]),
    reviewImport: () => Promise.resolve([]),
    listImports: () => Promise.resolve(noPage),
    listCategoryRules: () => Promise.resolve([]),
    listRuleSuggestions: () => Promise.resolve([]),
    listTransferCandidates: () => Promise.resolve([]),
    listTransferSuggestions: () => Promise.resolve([]),

    getSplit: () =>
      Promise.resolve({
        date: today,
        description: '',
        accountId: ACCOUNTS[0]!.id,
        accountName: ACCOUNTS[0]!.name,
        money: { amount: '0.00', currency: ACCOUNTS[0]!.currency },
        note: null,
        parts: [],
        version: '',
      }),

    getLooseEntry: (id) =>
      Promise.resolve({
        id,
        date: today,
        description: '',
        categoryId: null,
        item: null,
        money: { amount: '0.00', currency: ACCOUNTS[0]!.currency },
        note: null,
        version: '',
      }),

    getSharedPayment: (id) =>
      Promise.resolve({
        id,
        date: today,
        description: '',
        categoryId: null,
        accountId: ACCOUNTS[0]!.id,
        accountName: ACCOUNTS[0]!.name,
        money: { amount: '0.00', currency: ACCOUNTS[0]!.currency },
        isMine: false,
      }),

    // Nothing lasts: the page goes on as if it were saved.
    change: () => Promise.resolve(),
    signOut: () => Promise.resolve(),
    exportFile: () => Promise.resolve(new Blob([], { type: XLSX_TYPE })),
  }
}
