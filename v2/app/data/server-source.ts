import { api, ApiError, apiFile, apiSendFile } from './api.ts'
import type { CategoryDetails } from './books-types.ts'
import { today } from './dates.ts'
import { XLSX_TYPE } from './export-file.ts'
import type { CategoryRule, ReviewedRow, RuleSuggestion, SavedImport } from './import-types.ts'
import type { Project, ProjectEntryPage } from './project-types.ts'
import type { ForecastReport, ReportFrame } from './report-types.ts'
import type { AccountDetails, Group, Invitation } from './sharing-types.ts'
import type { Split, TransferSide, TransferSuggestion } from './transfer-types.ts'
import { WHOLE_FILE_TYPE, type WholeImportCheck, type WholeImportResult } from './whole-file.ts'
import type {
  AccountSummary,
  BudgetList,
  BudgetMonths,
  CashFlow,
  CashFlowMonth,
  Category,
  DataSource,
  Favourite,
  LooseEntry,
  LooseEntryPage,
  Page,
  SharedPayment,
  TransactionPage,
} from './types.ts'

/** Makes "path?a=1&b=2&b=3". Leaves out what is empty. */
function withQuery(path: string, values: Record<string, string | string[] | boolean | undefined>) {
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
    listTransactions: ({ search, accountIds, categoryIds, currency, month, notes, cursor }) =>
      api<TransactionPage>(
        'GET',
        withQuery('transactions', { search, account: accountIds, category: categoryIds, currency, month, notes, cursor }),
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

    listCategoryDetails: () => api<CategoryDetails[]>('GET', 'categories'),
    getReport: (name, { currency, year, today: day }) =>
      api('GET', withQuery(`reports/${name}`, { currency, year: String(year), today: day })),
    listProjects: () => api<Project[]>('GET', 'projects'),
    listProjectEntries: (project, cursor) =>
      api<ProjectEntryPage>('GET', withQuery(`projects/${project}/entries`, { cursor })),
    listAccountDetails: () => api<AccountDetails[]>('GET', 'accounts'),
    listGroups: () => api<Group[]>('GET', 'groups'),
    listInvitations: () => api<Invitation[]>('GET', 'invitations'),
    reviewImport: (accountId, rows) => api<ReviewedRow[]>('POST', 'imports/review', { accountId, rows }),
    listImports: (cursor) => api<Page<SavedImport>>('GET', withQuery('imports', { cursor })),
    listCategoryRules: () => api<CategoryRule[]>('GET', 'category-rules'),
    listRuleSuggestions: () => api<RuleSuggestion[]>('GET', 'rule-suggestions'),
    listTransferCandidates: (transaction, account) =>
      api<TransferSide[]>('GET', withQuery(`transactions/${transaction}/transfer-candidates`, { account })),
    listTransferSuggestions: () => api<TransferSuggestion[]>('GET', 'transfer-suggestions'),
    getSplit: (transaction, signal) => api<Split>('GET', `transactions/${transaction}/split`, undefined, signal),
    getLooseEntry: (entry, signal) => api<LooseEntry>('GET', `loose-entries/${entry}`, undefined, signal),
    getSharedPayment: (transaction, signal) =>
      api<SharedPayment>('GET', `transactions/${transaction}`, undefined, signal),
    change: ({ method, path, body }, headers) => api(method, path, body, undefined, headers),
    signOut: (path) => api('POST', path),
    exportFile: (currency, day) => apiFile(withQuery('export', { currency, today: day }), XLSX_TYPE),
    exportWhole: (day) => apiFile(withQuery('whole-export', { today: day }), WHOLE_FILE_TYPE),
    checkWholeImport: (text) => apiSendFile<WholeImportCheck>('whole-import/check', text),
    importWhole: (text) => apiSendFile<WholeImportResult>('whole-import', text),

    // Holdings are not on the server yet.
    savesHoldings: false,
    getNetWorth: () => Promise.resolve({ holdings: [], currencies: [] }),
    saveHolding: () => Promise.reject(new Error('Not available yet')),
    deleteHolding: () => Promise.reject(new Error('Not available yet')),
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
    listCategoryDetails: fail,
    getReport: fail,
    listProjects: fail,
    listProjectEntries: fail,
    listAccountDetails: fail,
    listGroups: fail,
    listInvitations: fail,
    reviewImport: fail,
    listImports: fail,
    listCategoryRules: fail,
    listRuleSuggestions: fail,
    listTransferCandidates: fail,
    listTransferSuggestions: fail,
    getSplit: fail,
    getLooseEntry: fail,
    getSharedPayment: fail,
    change: fail,
    signOut: fail,
    exportFile: fail,
    exportWhole: fail,
    checkWholeImport: fail,
    importWhole: fail,
    savesHoldings: false,
    getNetWorth: fail,
    saveHolding: fail,
    deleteHolding: fail,
  }
}
