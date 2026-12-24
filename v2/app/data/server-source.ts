import { api, ApiError } from './api.ts'
import { today } from './dates.ts'
import type { AccountDetails } from './sharing-types.ts'
import type { DataSource } from './types.ts'

const emptyPage = { items: [], nextCursor: null, total: 0 }
const nowhere = () => Promise.reject(new Error('Notes cannot be saved yet.'))

/**
 * What the server has for the person who is signed in. So far these are the accounts. Transactions,
 * budgets and notes have no tables yet, so there are none.
 */
export function createServerSource(): DataSource {
  return {
    savesNotes: false,
    listAccounts: () => api<AccountDetails[]>('GET', 'accounts'),
    listItems: () => Promise.resolve([]),
    listBudgets: () => Promise.resolve({ lines: [], categoryTotals: {}, totals: [] }),
    getCashFlow: () =>
      Promise.resolve({ lines: [], categoryTotals: {}, totals: [], firstMonth: today().slice(0, 7) }),
    listTransactions: () => Promise.resolve({ ...emptyPage, totals: [] }),
    listNotes: () => Promise.resolve(emptyPage),
    addNote: nowhere,
    deleteNote: nowhere,
  }
}

/** For when the server did not say who is signed in, so that no page looks merely empty. */
export function createUnavailableSource(): DataSource {
  const fail = () => Promise.reject(new ApiError(0))
  return {
    savesNotes: false,
    listAccounts: fail,
    listItems: fail,
    listBudgets: fail,
    getCashFlow: fail,
    listTransactions: fail,
    listNotes: fail,
    addNote: fail,
    deleteNote: fail,
  }
}
