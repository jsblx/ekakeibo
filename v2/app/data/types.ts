import type { WholeImportCheck, WholeImportResult } from './whole-file.ts'
import type { CategoryDetails } from './books-types.ts'
import type { BankRow, CategoryRule, ReviewedRow, RuleSuggestion, SavedImport } from './import-types.ts'
import type { Currency, Money } from './money.ts'
import type { Project, ProjectEntryPage } from './project-types.ts'
import type { ForecastReport, ReportFrame, ReportName, Reports } from './report-types.ts'
import type { AccountDetails, Group, Invitation } from './sharing-types.ts'
import type { Split, SplitPart, TransferSide, TransferSuggestion } from './transfer-types.ts'

/** Dates are "YYYY-MM-DD" and months "YYYY-MM": they sort as text and have no time zone. */

export type Kind = 'spending' | 'income'

export interface Account {
  id: string
  name: string
  currency: Currency
  ownerId: string
  isMine: boolean
  /** Who it belongs to. Always there for an account of somebody else. */
  ownerName?: string
}

/** What a transaction or note is for, and the category it belongs to. */
export interface Item {
  item: string
  category: string
}

export interface Category extends Item {
  id: string
  /** Each person has their own. Those of others are here if an account of theirs is shared. */
  ownerId: string
  isMine: boolean
  /** As in the sheet of V1, like "Outflow:Rent". */
  code: string
  kind: Kind
}

export interface Transaction {
  id: string
  date: string
  description: string
  /** Null, and then without an item, if it has no category. */
  categoryId: string | null
  item: string | null
  accountId: string
  accountName: string
  /** Below zero is money going out. The currency is the account's. */
  money: Money
  /** What was on the account after this transaction, whatever the list is filtered by. */
  balance: string
  /** Whether everything about it may be changed. On an account of somebody else only the category may. */
  isMine: boolean
  /** A placeholder entered by hand before the bank's record arrives. It counts like any other. */
  isNote: boolean
  /** The bank's amount was another than the placeholder's, and the parts were not saved since. */
  splitsToAdjust: boolean
  /** Only on the parts of a split transaction, which all have the same. */
  splitId?: string
  /**
   * With `splitId`: the payment as the one line of the bank statement, with all of its parts, also
   * those that a filter leaves out. `balance` is what was on the account after all of it.
   */
  split?: { amount: string; parts: number; balance: string }
  /**
   * With `splitId`, and only where `isMine`: every part of the payment in its order, also those that a
   * filter leaves out. So it can be opened from any of them without asking the server.
   */
  allParts?: SplitPart[]
  /** About the whole payment, so the same on all parts of a split. Only there with one, as all below. */
  note?: string
  /**
   * Who wrote it, if it was somebody else. Where the account is not one's own, a note with this cannot
   * be changed.
   */
  noteBy?: string
  /** About this part of a split alone. */
  partNote?: string
  partNoteBy?: string
  /** Who added it, if not the owner of the account: somebody it is shared with. */
  addedBy?: string
  /**
   * Only on a side of a transfer between accounts, which counts neither as spending nor as income.
   * `other` is null if the account of the other side is not shared with the person.
   */
  transfer?: { other: { date: string; accountName: string; money: Money } | null }
}

/** One payment read by itself, with what is shown where only its category and notes can be changed. */
export type SharedPayment = Pick<
  Transaction,
  | 'id'
  | 'date'
  | 'description'
  | 'categoryId'
  | 'accountId'
  | 'accountName'
  | 'money'
  | 'isMine'
  | 'splitId'
  | 'note'
  | 'noteBy'
  | 'partNote'
  | 'partNoteBy'
  | 'addedBy'
  | 'isNote'
  | 'splitsToAdjust'
> & {
  /** There if it is a side of a transfer. */
  transfer?: object
}

export type Period = 'monthly' | 'yearly'

export interface BudgetFigures {
  /** The part of the budget that has built up day by day, up to today. */
  accrued: string
  /** The budget up to the end of this month: one month, or for a yearly budget the months so far. */
  budgetToDate: string
  /** Spent, or for income received, in the same time. */
  used: string
  /** Of the budget to date. Below zero is more than planned. */
  remaining: string
}

export interface BudgetLine extends Item, BudgetFigures {
  id: string
  categoryId: string
  kind: Kind
  period: Period
  currency: Currency
  /** As it was set, for one month or one year. */
  budget: string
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
  totals: BudgetTotal[]
}

/** All that was spent in one month against all that was planned for it, in one currency. */
export interface BudgetMonth {
  month: string
  /** Everything spent from one's own accounts, also without a budget. Below zero if more came back. */
  spent: string
  /**
   * All budgets for spending, as they were in that month; a yearly one counts with a twelfth. Null for
   * the months before the first budget that was kept: what was planned then is not known.
   */
  budget: string | null
}

export interface BudgetMonths {
  currency: Currency
  /** Every month that was asked for, oldest first. */
  months: BudgetMonth[]
}

/** Months as "YYYY-MM", both included. */
export interface MonthRange {
  from: string
  until: string
}

export interface CashFlowLine extends Item {
  id: string
  /** Null for transactions without a category. */
  categoryId: string | null
  /** Whose category it is, if it is somebody else's. */
  ownerName: string | null
  kind: Kind
  money: Money
  /** How many transactions of the month make up the amount. */
  count: number
}

export interface CashFlowTotal {
  currency: Currency
  income: string
  spending: string
  net: string
}

export interface CashFlow {
  /** All income, then all spending; each sorted by category. */
  lines: CashFlowLine[]
  totals: CashFlowTotal[]
  /** The oldest month with data. */
  firstMonth: string
}

/** What came in and went out in one month, in one currency. */
export interface CashFlowMonth extends CashFlowTotal {
  month: string
}

/** The lists with lines that can be kept at the top. */
export type FavouriteList = 'budgets' | 'cash-flow'

/** A category can have a line in each currency, so both name the line. */
export interface Favourite {
  categoryId: string
  currency: Currency
}

/** The longest note on a payment or an entry, and on one part of a split. */
export const MOST_NOTE = 5000
export const MOST_PART_NOTE = 80

/** Money that is not in an account: lent, owed or paid ahead. Only its owner sees it, and nothing counts it. */
export interface LooseEntry {
  id: string
  date: string
  description: string
  categoryId: string | null
  item: string | null
  /** Below zero is money that went out. */
  money: Money
  note: string | null
  /** What the server calls this state of it. A change has to name it. */
  version: string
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
  /** Empty means all, here and below. */
  accountIds?: string[]
  categoryIds?: string[]
  currency?: Currency
  /** "YYYY-MM". */
  month?: string
  /** Only the placeholders that the bank's record has not replaced yet. */
  notes?: 'open'
}

/** Money in and money out, for one currency. */
export interface Flow {
  currency: Currency
  in: string
  out: string
  /** What transfers brought, less what they took. Not in `in` or `out`, and only there with one. */
  moved?: string
}

/** The sum of one day, for each currency apart. */
export interface DayTotals {
  date: string
  totals: Money[]
}

export interface TransactionPage extends Page<Transaction> {
  /** Sum of all that match, on all pages, for each currency. */
  totals: Money[]
  flows: Flow[]
  /** How many payments match, on all pages: the parts of a split are one. */
  payments: number
  /**
   * For the days on this page: all that happened on them on the accounts and in the currency asked
   * for, whatever else the list is filtered by. With one account that is everything that changed its
   * balance; with more, what only moved between accounts is left out.
   */
  days: DayTotals[]
}

export interface CurrencySummary {
  currency: Currency
  /** What is on the accounts now. */
  balance: string
  /** Money in and money out in the month that was asked for. Both as positive amounts. */
  in: string
  out: string
  /** By how much the accounts changed in each month, from January to the month that was asked for. */
  months: string[]
  /**
   * What was on the accounts when that year began, and at the end of each of its months up to the one
   * asked for, with everything dated by then, transfers included. So it is the cash of Reports.
   */
  cash: { before: string; months: string[] }
}

export interface AccountSummary {
  /** Every account that the person sees, with what is on it now. */
  balances: { accountId: string; balance: string }[]
  /**
   * Of the account that was asked for, or of all of them. For all of them, what only moved between
   * accounts is in the balance, but not in `in`, `out` and `months`.
   */
  currencies: CurrencySummary[]
}

/** How many pairs look like transfers, and how many category rules are suggested. */
export interface SuggestionCounts {
  pairs: number
  rules: number
}

export interface LooseEntryPage extends Page<LooseEntry> {
  /** Sum of all that match, on all pages, for each currency. */
  totals: Money[]
}

export interface LooseEntryFilter {
  search?: string
  categoryIds?: string[]
  currency?: Currency
  /** "YYYY-MM". */
  month?: string
}

export interface LineFilter {
  search?: string
  categoryIds?: string[]
}

/** One change to save, as the server takes it. */
export interface Change {
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  path: string
  body?: object
}

/** Investments and assets are owned; loans and liabilities are owed. */
export type HoldingKind = 'investment' | 'asset' | 'loan' | 'liability'

/** Something a person owns or owes that is no account with transactions. */
export interface Holding {
  id: string
  name: string
  kind: HoldingKind
  currency: Currency
  /** Always positive. Of a loan or liability, what is still owed. */
  value: string
  /** The day of that value, as YYYY-MM-DD. */
  asOf: string
  note?: string
  /** Oldest first. The last entry is `value` on `asOf`. */
  history: { date: string; value: string }[]
}

export interface HoldingInput {
  id?: string
  name: string
  kind: HoldingKind
  currency: Currency
  value: string
  asOf: string
  note?: string
}

export interface NetWorth {
  holdings: Holding[]
  /** One for each currency; different currencies are never added together. `net` is accounts + owned - owed. */
  currencies: { currency: Currency; accounts: string; owned: string; owed: string; net: string }[]
}

/**
 * The reads and saves of the screens that also work with sample data. The pages do not know where
 * the data is kept. Filtering, sorting, paging and summing happen behind it, as a database does them.
 */
export interface DataSource {
  /** Whether transactions, budgets and categories can be added and changed. */
  savesBooks: boolean
  /** In the sample books: a payment can be added all the same, and is kept until the page is read again. */
  addsPayments?: boolean
  listAccounts(): Promise<Account[]>
  listCategories(): Promise<Category[]>
  listBudgets(query: LineFilter): Promise<BudgetList>
  /** For each currency with spending or a budget in these months, or a budget before them. */
  listBudgetMonths(range: MonthRange): Promise<BudgetMonths[]>
  /** Without `hideZero`, also the categories in which nothing happened that month. */
  getCashFlow(query: LineFilter & { month: string; hideZero?: boolean }): Promise<CashFlow>
  /** The sums of Cash Flow month by month. Only the months and currencies with transactions, oldest first. */
  listCashFlowMonths(query: MonthRange & { categoryIds?: string[] }): Promise<CashFlowMonth[]>
  /**
   * Newest first, with the old notes on the same accounts. The parts of a split stand together, and a
   * page never ends between them.
   */
  listTransactions(query: TransactionFilter & { cursor?: string }): Promise<TransactionPage>
  /** Without `accountId`, of all accounts. */
  getAccountSummary(query: { accountId?: string; month: string }): Promise<AccountSummary>
  /** Where this year is going in one currency, as the report of that name has it. */
  getForecast(currency: Currency): Promise<ForecastReport & ReportFrame>
  countSuggestions(): Promise<SuggestionCounts>
  /** What is in no account, newest first. */
  listLooseEntries(query: LooseEntryFilter & { cursor?: string }): Promise<LooseEntryPage>
  /** In the order of the person. */
  listFavourites(list: FavouriteList): Promise<Favourite[]>
  /** Replaces all of them. */
  saveFavourites(list: FavouriteList, favourites: Favourite[]): Promise<void>

  // What the pages behind More ask for.
  /** The categories, each with how often it is used. */
  listCategoryDetails(): Promise<CategoryDetails[]>
  /** `today` is the day where the person is. */
  getReport<Name extends ReportName>(
    name: Name,
    query: { currency: string; year: number; today: string },
  ): Promise<Reports[Name] & ReportFrame>
  listProjects(): Promise<Project[]>
  listProjectEntries(project: string, cursor?: string): Promise<ProjectEntryPage>
  /** The accounts, each with its balances and who it is shared with. */
  listAccountDetails(): Promise<AccountDetails[]>
  listGroups(): Promise<Group[]>
  listInvitations(): Promise<Invitation[]>
  /** What the server knows about the rows of a bank file. */
  reviewImport(accountId: string, rows: BankRow[]): Promise<ReviewedRow[]>
  listImports(cursor?: string): Promise<Page<SavedImport>>
  listCategoryRules(): Promise<CategoryRule[]>
  listRuleSuggestions(): Promise<RuleSuggestion[]>
  /** `account` empty means any. */
  listTransferCandidates(transaction: string, account: string): Promise<TransferSide[]>
  listTransferSuggestions(): Promise<TransferSuggestion[]>
  getSplit(transaction: string, signal?: AbortSignal): Promise<Split>
  getLooseEntry(entry: string, signal?: AbortSignal): Promise<LooseEntry>
  getSharedPayment(transaction: string, signal?: AbortSignal): Promise<SharedPayment>
  /** Saves one change. The headers name the try: see useChange. */
  change(change: Change, headers: Record<string, string>): Promise<void>
  /** Ends this session, or all of them. */
  signOut(path: 'sign-out' | 'sign-out-everywhere'): Promise<void>
  /** The books in one currency, as an xlsx file. */
  exportFile(currency: Currency, today: string): Promise<Blob>

  /** All books of the person as one file (whole-file.ts). */
  exportWhole(today: string): Promise<Blob>
  /** What such a file holds and whether it can be loaded here. Writes nothing. Fails in plain words on a file that cannot be read. */
  checkWholeImport(text: string): Promise<WholeImportCheck>
  /** Loads the file into blank books, and answers with the figures of the file and of the books after it. */
  importWhole(text: string): Promise<WholeImportResult>
  /** Only with the sample data: an import is checked and compared as in the real app, and nothing of it is kept. */
  rehearsesWholeImport?: boolean

  /** Whether holdings can be added and changed. */
  savesHoldings: boolean
  /** Only with the sample data: a made-up bank file for one of its accounts, to try the import with. */
  sampleBankFile?: () => { accountId: string; fileName: string; text: string }
  getNetWorth(): Promise<NetWorth>
  /** Without an id it adds one. With one it updates the name and note, and a new value or day is added to the history. */
  saveHolding(input: HoldingInput): Promise<void>
  deleteHolding(id: string): Promise<void>
}
