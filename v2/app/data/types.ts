import type { Currency, Money } from './money.ts'

/** Dates are "YYYY-MM-DD" and months "YYYY-MM": they sort as text and have no time zone. */

export type Kind = 'spending' | 'income'

export interface Account {
  id: string
  name: string
  currency: Currency
}

/** What a transaction or note is for, and the category it belongs to. */
export interface Item {
  item: string
  category: string
}

export interface Transaction {
  id: string
  date: string
  description: string
  item: string
  category: string
  accountId: string
  accountName: string
  /** Below zero is money going out. The currency is the account's. */
  money: Money
}

export interface BudgetLine extends Item {
  id: string
  kind: Kind
  period: 'monthly' | 'yearly'
  currency: Currency
  /** The part of the budget up to now. */
  budgetToDate: string
  /** Spent, or for income received. */
  used: string
}

export interface BudgetTotal {
  kind: Kind
  currency: Currency
  used: string
  budgetToDate: string
}

export interface BudgetList {
  /** Sorted by category. */
  lines: BudgetLine[]
  categoryTotals: Record<string, BudgetTotal[]>
  totals: BudgetTotal[]
}

export interface CashFlowLine extends Item {
  id: string
  kind: Kind
  money: Money
}

export interface CashFlowTotal {
  currency: Currency
  income: string
  spending: string
  net: string
}

export interface CashFlow {
  /** Sorted by category. */
  lines: CashFlowLine[]
  categoryTotals: Record<string, Money[]>
  totals: CashFlowTotal[]
  /** The oldest month with data. */
  firstMonth: string
}

export interface Note {
  id: string
  date: string
  description: string
  item: string
  money: Money
}

export interface NewNote {
  date: string
  description: string
  item: string
  money: Money
}

export interface Page<T> {
  items: T[]
  /** Give it back to get the next page; null after the last. */
  nextCursor: string | null
  /** How many match, on all pages. */
  total: number
}

export interface TransactionFilter {
  search?: string
  accountId?: string
  item?: string
}

export interface TransactionPage extends Page<Transaction> {
  /** Sum of all that match, on all pages, for each currency. */
  totals: Money[]
}

/**
 * Every read and save of the app goes through this. The pages do not know where the data is kept.
 * Filtering, sorting, paging and summing happen behind it, as a database will do them.
 */
export interface DataSource {
  /** False while there is nowhere to save notes. The page then does not offer to add one. */
  savesNotes: boolean
  listAccounts(): Promise<Account[]>
  listItems(): Promise<Item[]>
  listBudgets(query: { search?: string }): Promise<BudgetList>
  getCashFlow(query: { month: string; search?: string }): Promise<CashFlow>
  /** Newest first. */
  listTransactions(query: TransactionFilter & { cursor?: string }): Promise<TransactionPage>
  /** Newest first. */
  listNotes(query: { search?: string; cursor?: string }): Promise<Page<Note>>
  addNote(note: NewNote): Promise<Note>
  deleteNote(id: string): Promise<void>
}
