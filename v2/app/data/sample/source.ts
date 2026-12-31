import { budgetFigures, budgetOfMonth } from '../budget-figures.ts'
import { XLSX_TYPE } from '../export-file.ts'
import { addMonths, monthEnd, monthsBetween, monthsFrom, today as todayHere } from '../dates.ts'
import { addAmounts, decimalsOf, fromMinorUnits, negate, signOf, subtract, totalsByCurrency } from '../money.ts'
import { forecastReport } from '../reports.ts'
import { budgetTotals, cashFlowTotals } from '../totals.ts'
import type { BankRow, NewImport, SavedImport } from '../import-types.ts'
import type { BudgetLine, BudgetMonth, CashFlowLine, CashFlowMonth, Category, DataSource, Favourite, Item, Kind, Page, Transaction } from '../types.ts'
import { categoryDetails } from './books-extra.ts'
import { sampleHoldings } from './holdings.ts'
import { categoryRules, earlierImports, reviewRows, ruleSuggestions, SAMPLE_FILE_ACCOUNT, sampleBankFile } from './imports.ts'
import { sampleProjects } from './projects.ts'
import { ApiError } from '../api.ts'
import { ACCOUNTS, budgetSteps, jointCategory, JOINT_RULES, makeRecords, OPENING, paymentRows, RULES, SUGGESTIONS } from './records.ts'
import { sampleReport } from './reports.ts'
import { SAMPLE_PERSON, sampleSharing } from './sharing.ts'
import { sampleTransfers } from './transfers.ts'
import { readWhole, sampleWholeFile } from './whole.ts'
import { WHOLE_FILE_TYPE } from '../whole-file.ts'

export const PAGE_SIZE = 100

/** What POST /api/transactions takes. */
interface NewPayment {
  accountId: string
  date: string
  description: string
  amount: string
  categoryId: string | null
  note?: string
  isNote?: boolean
  parts?: { amount: string; categoryId: string | null; note?: string | null }[] | null
}

/** What `work` gives, or why it failed, as an answer that is waited for. */
function attempt<T>(work: () => T): Promise<T> {
  try {
    return Promise.resolve(work())
  } catch (error) {
    return Promise.reject(error as Error)
  }
}

/** Whose the joint account is. */
const JOINT_OWNER = { ownerId: 'robin', ownerName: 'Robin Sample' }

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
  const all = newestFirst
    .toReversed()
    .map((transaction): Transaction => {
      const balance = addAmounts(balances.get(transaction.accountId)!, transaction.money.amount)
      balances.set(transaction.accountId, balance)
      return { ...transaction, balance }
    })
    .reverse()
  // A split is one line of the bank: after all of it, the account had what it had after its newest part.
  const after = new Map<string, string>()
  return all.map((t) => {
    if (!t.splitId || !t.split) return t
    if (!after.has(t.splitId)) after.set(t.splitId, t.balance)
    return { ...t, split: { ...t.split, balance: after.get(t.splitId)! } }
  })
}

/**
 * Made-up data held in memory: what is saved is gone when the page reloads. Nothing is written to
 * localStorage or IndexedDB.
 */

export function createSampleSource({ today = todayHere() } = {}): DataSource {
  const records = makeRecords(today)
  const transactions = withBalances(records.transactions.sort(newestFirst))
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
    // Those of the owner of the joint account, with the same codes as one's own of the same name.
    ...JOINT_RULES.map(({ item, category, kind }): Category => ({
      id: jointCategory(item),
      ownerId: JOINT_OWNER.ownerId,
      isMine: false,
      code: `Outflow:${item}`,
      item,
      category,
      kind,
    })),
  ].sort((a, b) => Number(b.isMine) - Number(a.isMine) || a.category.localeCompare(b.category) || a.item.localeCompare(b.item))
  /** What Cash Flow has a line for: one's own items, and those of the joint account under its owner's name. */
  const flowRules = [
    ...RULES.map((rule) => ({ ...rule, categoryId: rule.item, ownerName: null as string | null, mark: '' })),
    ...JOINT_RULES.map((rule) => ({
      ...rule,
      categoryId: jointCategory(rule.item),
      ownerName: JOINT_OWNER.ownerName,
      mark: 'robin:',
    })),
  ]
  const favourites = new Map<string, Favourite[]>()
  const projects = sampleProjects(transactions, today)
  const sharing = sampleSharing(transactions)
  const transfers = sampleTransfers(transactions, looseEntries)
  const holdings = sampleHoldings(today)
  /** Every entry of a project, page after page. */
  function allEntries(id: string) {
    const all = []
    let cursor: string | undefined
    do {
      const page = projects.entries(id, cursor)
      all.push(...page.items)
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    return all
  }
  /** The imports saved in this session, newest first. */
  const savedImports: SavedImport[] = []

  /** Puts new rows among the transactions, in place: other parts hold the same list. */
  function put(added: Omit<Transaction, 'balance'>[]) {
    const all = withBalances([...transactions, ...added].sort(newestFirst))
    transactions.length = 0
    for (const transaction of all) transactions.push(transaction)
  }

  /**
   * Adds one payment, as the server does: on the joint account only a plain one, in a category of its
   * owner or none, with the sample person as the one who added it. A split has a row for each part.
   */
  function addPayment({ accountId, date, description, amount, categoryId, note, isNote = false, parts }: NewPayment) {
    const account = ACCOUNTS.find((one) => one.id === accountId)
    if (!account) return
    const categoryOf = (id: string | null) => categories.find((one) => one.id === id && one.ownerId === account.ownerId)
    if (!account.isMine && (parts || (categoryId && !categoryOf(categoryId)))) throw new ApiError(403)
    put(
      paymentRows(
        transactions.length,
        { account, date, description, isNote, note, ...(!account.isMine && { addedBy: SAMPLE_PERSON.name }) },
        (parts ?? [{ amount, categoryId }]).map((part) => {
          const category = categoryOf(part.categoryId)
          return { amount: part.amount, categoryId: category?.id ?? null, item: category?.item ?? null, note: part.note }
        }),
      ),
    )
  }

  /** Sets or clears the placeholder tag of a payment, on all of its parts. */
  function setIsNote(id: string, isNote: boolean) {
    const one = transactions.find((t) => t.id === id)
    for (const [at, t] of transactions.entries()) {
      if (one && (t.id === id || (t.splitId !== undefined && t.splitId === one.splitId))) transactions[at] = { ...t, isNote }
    }
  }

  /**
   * Merges what the bank says into a note placeholder, as the server does: the day and the description
   * are the bank's and the tag is gone. One that is not split takes the bank's amount. The parts of a
   * split stay; if they do not add up to the bank's amount, the difference is one more part without a
   * category, with the id given, and the payment is marked as one whose splits are to be adjusted.
   */
  function mergeIntoNote(accountId: string, noteId: string, bank: BankRow, partId: string): Omit<Transaction, 'balance'>[] | null {
    const first = transactions.find((t) => t.id === noteId && t.accountId === accountId && t.isMine && t.isNote)
    if (!first) return null
    const { date, description } = bank
    if (!first.splitId || !first.split || !first.allParts) {
      transactions[transactions.indexOf(first)] = { ...first, date, description, isNote: false, money: { ...first.money, amount: bank.amount } }
      return []
    }
    const rest = subtract(bank.amount, first.split.amount)
    const differs = signOf(rest) !== 0
    const allParts = differs
      ? [...first.allParts, { id: partId, amount: rest, categoryId: null, note: null, isTransfer: false }]
      : first.allParts
    const whole = { date, description, isNote: false, splitsToAdjust: differs, split: { ...first.split, amount: bank.amount, parts: allParts.length }, allParts }
    for (const [at, t] of transactions.entries()) if (t.splitId === first.splitId) transactions[at] = { ...t, ...whole }
    if (!differs) return []
    // The last part, with what all parts have in common.
    return [
      {
        ...first,
        ...whole,
        id: partId,
        categoryId: null,
        item: null,
        partNote: undefined,
        partNoteBy: undefined,
        money: { ...first.money, amount: rest },
      },
    ]
  }

  function saveImport({ id, accountId, fileName, rows }: NewImport) {
    const account = ACCOUNTS.find((one) => one.id === accountId && one.isMine)
    // The same import is never saved twice.
    if (!account || savedImports.some((saved) => saved.id === id)) return
    const idAt = (index: number) => `t${String(transactions.length + index).padStart(6, '0')}`
    let merged = 0
    const added = rows.flatMap((row, index): Omit<Transaction, 'balance'>[] => {
      // Merged into a note placeholder, it adds no transaction, and the import is not put on the note.
      // If the note is no longer there, the row is added as any other.
      const parts = row.mergeInto ? mergeIntoNote(accountId, row.mergeInto, row, idAt(index)) : null
      if (parts) {
        merged++
        return parts
      }
      return [
        {
          id: idAt(index),
          date: row.date,
          description: row.description,
          categoryId: row.categoryId,
          item: row.categoryId,
          isMine: true,
          isNote: false,
          splitsToAdjust: false,
          accountId,
          accountName: account.name,
          money: { amount: row.amount, currency: account.currency },
        },
      ]
    })
    put(added)
    savedImports.unshift({
      id,
      fileName,
      accountName: account.name,
      savedAt: new Date().toISOString(),
      transactions: rows.length - merged,
    })
  }

  /**
   * The sum for each category and currency, of the transactions in the months that start with `period`.
   * One's own categories have their item as id.
   */
  function sumsFor(period: string) {
    const sums = new Map<string, string>()
    for (const { date, categoryId, money } of transactions) {
      if (!date.startsWith(period)) continue
      const key = `${money.currency}:${categoryId}`
      sums.set(key, addAmounts(sums.get(key) ?? '0.00', money.amount))
    }
    return sums
  }

  /** What a budget counts: one's own item, and the item with the same code on the account that is shared. */
  const withShared = (sums: Map<string, string>, currency: string, item: string) =>
    addAmounts(sums.get(`${currency}:${item}`) ?? '0.00', sums.get(`${currency}:${jointCategory(item)}`) ?? '0.00')

  const source: DataSource = {
    savesBooks: false,
    addsPayments: true,

    listAccounts: () => Promise.resolve(ACCOUNTS),

    listCategories: () => Promise.resolve(categories),

    listBudgets({ search, categoryIds }) {
      const sums = { monthly: sumsFor(today.slice(0, 7)), yearly: sumsFor(today.slice(0, 4)) }
      const lines = RULES.flatMap(({ accountId, item, category, kind, budget: plan }): BudgetLine[] => {
        if (!plan || !matches(item, search) || !chosen(categoryIds, item)) return []
        const currency = currencyOf.get(accountId)!
        const sum = withShared(sums[plan.period], currency, item)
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
                spent: negate(addAmounts('0.00', ...rules.map(({ item }) => withShared(sums, currency, item)))),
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
      for (const { date, categoryId, money } of transactions) {
        const key = `${money.currency}:${categoryId}`
        if (date.startsWith(month)) counts.set(key, (counts.get(key) ?? 0) + 1)
      }
      const lines = flowRules.flatMap(({ accountId, item, category, kind, categoryId, ownerName, mark }): CashFlowLine[] => {
        const currency = currencyOf.get(accountId)!
        const amount = sums.get(`${currency}:${categoryId}`) ?? '0.00'
        if (!matches(item, search) || !chosen(categoryIds, categoryId) || (hideZero && signOf(amount) === 0)) return []
        const id = `${mark}${currency}:${category}:${item}`
        const count = counts.get(`${currency}:${categoryId}`) ?? 0
        return [{ id, categoryId, item, category, ownerName, kind, money: { amount, currency }, count }]
      }).sort((a, b) => byKind(a, b) || byCategory(a, b))
      const firstMonth = (transactions.at(-1)?.date ?? today).slice(0, 7)
      return Promise.resolve({ lines, totals: cashFlowTotals(lines), firstMonth })
    },

    listCashFlowMonths({ from, until, categoryIds }) {
      const months = monthsFrom(from, monthsBetween(from, until) + 1).flatMap((month): CashFlowMonth[] => {
        const sums = sumsFor(month)
        // As the lines of Cash Flow: what there is a rule for, in its currency.
        const lines = flowRules.flatMap(({ accountId, item, category, kind, categoryId, ownerName, mark }): CashFlowLine[] => {
          const currency = currencyOf.get(accountId)!
          const amount = sums.get(`${currency}:${categoryId}`)
          if (amount === undefined || !chosen(categoryIds, categoryId)) return []
          const id = `${mark}${currency}:${category}:${item}`
          const money = { amount, currency }
          return [{ id, categoryId, item, category, ownerName, kind, money, count: 0 }]
        })
        return cashFlowTotals(lines).map((total) => ({ month, ...total }))
      })
      return Promise.resolve(months)
    },

    listTransactions({ search, accountIds, categoryIds, currency, month, notes, cursor }) {
      const found = transactions.filter(
        (t) =>
          matches(t.description, search) &&
          (!accountIds?.length || accountIds.includes(t.accountId)) &&
          chosen(categoryIds, t.categoryId) &&
          (!currency || t.money.currency === currency) &&
          (!month || t.date.startsWith(month)) &&
          (notes !== 'open' || t.isNote),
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
      const [date = '', id = ''] = cursor?.split('|') ?? []
      const rest = found.filter((t) => !cursor || newestFirst(t, { date, id }) > 0)
      // A few more where the page would end between the parts of a split.
      let end = Math.min(PAGE_SIZE, rest.length)
      while (end < rest.length && rest[end]!.splitId && rest[end]!.splitId === rest[end - 1]!.splitId) end++
      const last = end < rest.length ? rest[end - 1] : undefined
      const page = {
        items: rest.slice(0, end),
        total: found.length,
        nextCursor: last ? `${last.date}|${last.id}` : null,
      }
      // Nothing here is a transfer, so a day is the sum of what is on the chosen accounts.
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
      const payments = new Set(found.map((t) => t.splitId ?? t.id)).size
      return Promise.resolve({ ...page, totals, flows, payments, days })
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
      // As the forecast among the reports: what is paid from the joint account is in the line of its item.
      const rules = RULES.filter((rule) => currencyOf.get(rule.accountId) === currency)
      const lines = rules.map(({ item, category, kind }) => ({
        id: `${currency}:${category}:${item}`,
        item,
        category,
        kind,
        ownerName: null,
        sums: Object.fromEntries(sums.map(([month, of]) => [month, withShared(of, currency, item)])),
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

    // What the pages behind More ask for.
    listCategoryDetails: () => Promise.resolve(categoryDetails(categories, transactions)),

    getReport: (name, asked) => Promise.resolve(sampleReport(name, asked, today, transactions)),

    listProjects: () => Promise.resolve(projects.list),
    listProjectEntries: (id, cursor) => Promise.resolve(projects.entries(id, cursor)),

    listAccountDetails: () => Promise.resolve(sharing.accounts),
    listGroups: () => Promise.resolve(sharing.groups),
    listInvitations: () => Promise.resolve(sharing.invitations),
    reviewImport: (accountId, rows) =>
      Promise.resolve(
        reviewRows(
          rows,
          transactions
            // A split is on the statement as one, with all its parts together.
            .filter((t) => t.accountId === accountId && (!t.allParts || t.allParts[0]!.id === t.id))
            .map((t) => ({
              date: t.date,
              description: t.description,
              amount: t.split?.amount ?? t.money.amount,
              // A note placeholder is named, so that the row can be merged into it.
              ...(t.isNote && t.isMine && { note: { id: t.id } }),
            })),
        ),
      ),
    listImports: () => Promise.resolve(earlierImports(today, transactions, savedImports)),
    listCategoryRules: () => Promise.resolve(categoryRules()),
    listRuleSuggestions: () =>
      Promise.resolve(ruleSuggestions(transactions.filter((t) => t.description === 'Pizza night').length)),
    listTransferCandidates: (id, account) => Promise.resolve(transfers.candidates(id, account)),
    listTransferSuggestions: () => Promise.resolve(transfers.suggestions),
    getSplit: (id) => Promise.resolve(transfers.split(id)),
    getLooseEntry: (id) => Promise.resolve(transfers.looseEntry(id)),
    getSharedPayment: (id) => Promise.resolve(transfers.sharedPayment(id)),

    // An import, a new payment and the placeholder tag are kept for the session. Nothing else is: the page goes on as if it were saved.
    change({ method, path, body }) {
      if (method === 'POST' && path === 'imports') saveImport(body as NewImport)
      try {
        if (method === 'POST' && path === 'transactions') addPayment(body as NewPayment)
        // On the account of somebody else, a payment is neither changed, split nor deleted.
        const id = /^transactions\/([^/]+)$/.exec(path)?.[1]
        if (id && transactions.find((t) => t.id === id)?.isMine === false) throw new ApiError(403)
        // Of a change to a payment, the placeholder tag is kept.
        const { isNote } = (body as { wanted?: { isNote?: boolean } } | undefined)?.wanted ?? {}
        if (method === 'PATCH' && id && isNote !== undefined) setIsNote(id, isNote)
      } catch (error) {
        return Promise.reject(error as Error)
      }
      return Promise.resolve()
    },
    signOut: () => Promise.resolve(),
    exportFile: () => Promise.resolve(new Blob([], { type: XLSX_TYPE })),
    // The sample books in the format of the real file. Holdings stay out, as in the real app.
    exportWhole: () => {
      const file = sampleWholeFile({
        today,
        transactions,
        looseEntries,
        categories,
        favourites,
        projects: projects.list.map((project) => ({ project, entries: allEntries(project.id) })),
        sharing,
        imports: earlierImports(today, transactions, savedImports).items,
        rules: categoryRules(),
      })
      return Promise.resolve(new Blob([JSON.stringify(file)], { type: WHOLE_FILE_TYPE }))
    },
    // A rehearsal: read and checked as the server does it, with the books taken as blank. Nothing is kept.
    rehearsesWholeImport: true,
    checkWholeImport: (text) =>
      attempt(() => {
        const { summary, unplaced } = readWhole(text)
        return {
          summary: { ...summary, people: summary.people.map((named, index) => ({ ...named, exists: index === 0 })) },
          blank: true,
          cannotPlace: unplaced,
        }
      }),
    importWhole: (text) =>
      attempt(() => {
        const { summary, unplaced } = readWhole(text)
        if (unplaced.length) throw new Error('Some of this file cannot be placed, so nothing was imported.')
        const figures = { counts: summary.counts, accountTotals: summary.accountTotals }
        return { file: figures, database: figures }
      }),

    savesHoldings: true,
    sampleBankFile: () => {
      const { fileName, text } = sampleBankFile(today)
      return { accountId: SAMPLE_FILE_ACCOUNT, fileName, text }
    },
    async getNetWorth() {
      // The balances of all accounts, as the account summary has them.
      const { currencies } = await source.getAccountSummary({ month: today.slice(0, 7) })
      return holdings.netWorth(currencies.map(({ currency, balance }) => ({ currency, amount: balance })))
    },
    saveHolding(input) {
      holdings.save(input)
      return Promise.resolve()
    },
    deleteHolding(id) {
      holdings.remove(id)
      return Promise.resolve()
    },
  }
  return source
}
