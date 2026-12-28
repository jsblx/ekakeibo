import { api, ApiError } from './api.ts'
import { today } from './dates.ts'
import type { RuleSuggestion } from './import-types.ts'
import type { ForecastReport, ReportFrame } from './report-types.ts'
import type { AccountDetails } from './sharing-types.ts'
import type { TransferSuggestion } from './transfer-types.ts'
import type {
  AccountSummary,
  BudgetList,
  BudgetMonths,
  CashFlow,
  CashFlowMonth,
  Category,
  DataSource,
  Favourite,
  LooseEntryPage,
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
    getForecast: (currency) =>
      api<ForecastReport & ReportFrame>('GET', withQuery('reports/forecast', { currency, today: today() })),
    // From the same answers as the lists of them.
    countSuggestions: async () => {
      const [pairs, rules] = await Promise.all([
        api<TransferSuggestion[]>('GET', 'transfer-suggestions'),
        api<RuleSuggestion[]>('GET', 'rule-suggestions'),
      ])
      return { pairs: pairs.length, rules: rules.length }
    },
    listLooseEntries: ({ search, categoryIds, currency, month, cursor }) =>
      api<LooseEntryPage>(
        'GET',
        withQuery('loose-entries', { search, category: categoryIds, currency, month, cursor }),
      ),
    listFavourites: (list) => api<Favourite[]>('GET', `favourites/${list}`),
    saveFavourites: (list, favourites) => api('PUT', `favourites/${list}`, { favourites }),
  }
}

/** For when the server did not say who is signed in, so that no page looks merely empty. */
export function createUnavailableSource(): DataSource {
  const fail = () => Promise.reject(new ApiError(0))
  return {
    savesBooks: false,
    listAccounts: fail,
    listCategories: fail,
    listBudgets: fail,
    listBudgetMonths: fail,
    getCashFlow: fail,
    listCashFlowMonths: fail,
    listTransactions: fail,
    getAccountSummary: fail,
    getForecast: fail,
    countSuggestions: fail,
    listLooseEntries: fail,
    listFavourites: fail,
    saveFavourites: fail,
  }
}
