import { api, ApiError } from './api.ts'
import { today } from './dates.ts'
import type { AccountDetails } from './sharing-types.ts'
import type {
  AccountSummary,
  BudgetList,
  BudgetMonths,
  CashFlow,
  CashFlowMonth,
  Category,
  DataSource,
  Favourite,
  Note,
  Page,
  TransactionPage,
} from './types.ts'

/** Makes "path?a=1&b=2&b=3". Leaves out what is empty. */
export function withQuery(path: string, values: Record<string, string | string[] | boolean | undefined>) {
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries(values)) {
    for (const one of Array.isArray(value) ? value : [value]) if (one) query.append(name, String(one))
  }
  return query.size ? `${path}?${query.toString()}` : path
}

/** What the server has for the person who is signed in. */
export function createServerSource(): DataSource {
  return {
    savesNotes: true,
    savesBooks: true,
    listAccounts: () => api<AccountDetails[]>('GET', 'accounts'),
    listCategories: () => api<Category[]>('GET', 'categories'),
    listBudgets: ({ search, categoryIds }) =>
      api<BudgetList>('GET', withQuery('budgets', { today: today(), search, category: categoryIds })),
    listBudgetMonths: ({ from, until }) => api<BudgetMonths[]>('GET', withQuery('budgets/months', { from, until })),
    getCashFlow: ({ month, search, categoryIds, hideZero }) =>
      api<CashFlow>('GET', withQuery('cash-flow', { month, search, category: categoryIds, hideZero })),
    listCashFlowMonths: ({ from, until, categoryIds }) =>
      api<CashFlowMonth[]>('GET', withQuery('cash-flow/months', { from, until, category: categoryIds })),
    listTransactions: ({ search, accountIds, categoryIds, currency, month, cursor }) =>
      api<TransactionPage>(
        'GET',
        withQuery('transactions', { search, account: accountIds, category: categoryIds, currency, month, cursor }),
      ),
    getAccountSummary: ({ accountId, month }) =>
      api<AccountSummary>('GET', withQuery('account-summary', { account: accountId, month })),
    listNotes: ({ search, cursor }) => api<Page<Note>>('GET', withQuery('notes', { search, cursor })),
    addNote: ({ money, ...note }) => api<{ id: string }>('POST', 'notes', { ...note, ...money }),
    deleteNote: (id) => api('DELETE', `notes/${id}`),
    listFavourites: (list) => api<Favourite[]>('GET', `favourites/${list}`),
    saveFavourites: (list, favourites) => api('PUT', `favourites/${list}`, { favourites }),
  }
}

/** For when the server did not say who is signed in, so that no page looks merely empty. */
export function createUnavailableSource(): DataSource {
  const fail = () => Promise.reject(new ApiError(0))
  return {
    savesNotes: false,
    savesBooks: false,
    listAccounts: fail,
    listCategories: fail,
    listBudgets: fail,
    listBudgetMonths: fail,
    getCashFlow: fail,
    listCashFlowMonths: fail,
    listTransactions: fail,
    getAccountSummary: fail,
    listNotes: fail,
    addNote: fail,
    deleteNote: fail,
    listFavourites: fail,
    saveFavourites: fail,
  }
}
