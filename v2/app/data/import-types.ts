/** What the server and the client say to each other about importing bank files. */

/** The most rows in one import. The server refuses more. */
export const MOST_ROWS = 10_000

/** One row of a bank file, in the same form whatever the bank. */
export interface BankRow {
  date: string
  description: string
  /** Below zero is money going out, in the currency of the account. */
  amount: string
}

/** How well each of the three signals matches: exactly, closely (a few days apart, most words shared) or not. */
export interface DuplicateSignals {
  date: 'exact' | 'close' | null
  /** An amount matches only when it is equal. */
  amount: 'exact' | null
  description: 'exact' | 'close' | null
}

/** What the detection says about a staged row that repeats something. See import-detect.ts. */
export interface DuplicateFlag {
  /**
   * 'duplicate' when day, amount and words are all the same; 'possible' when at least two signals match;
   * 'note' when what it matches is a note placeholder, which the row is to be merged into.
   */
  kind: 'duplicate' | 'possible' | 'note'
  signals: DuplicateSignals
  /**
   * What the row resembles: a transaction on the account (with its id when it is a note placeholder),
   * or an earlier row of the same file by its index.
   */
  match: BankRow & ({ where: 'account'; id?: string } | { where: 'file'; index: number })
  /** The person can decide otherwise. 'merge' is for a note placeholder: the row updates that transaction. */
  recommendation: 'skip' | 'import' | 'merge'
}

/**
 * A transaction on the account, as the detection is given it. `note` marks a note placeholder (entered
 * by hand before the bank's record arrives) and names that transaction.
 */
export type ExistingRow = BankRow & { note?: { id: string } }

export interface ReviewedRow {
  /** Set when the row may repeat something on the account or earlier in the file. */
  duplicate: DuplicateFlag | null
  /** What the row would be saved with. */
  categoryId: string | null
  /** Where the category comes from: a rule, or the last time with this merchant. */
  because: 'rule' | 'merchant' | null
  /** Rows of one merchant have the same. Empty if the description has no letters. */
  merchant: string
}

export interface NewImport {
  /** Made by the client, so that the same import is never saved twice. */
  id: string
  accountId: string
  fileName: string
  /** `corrected` if the person chose another category than the one offered. */
  /** `mergeInto` is the id of the note placeholder that the row is merged into, in place of a new transaction. */
  rows: (BankRow & { categoryId: string | null; corrected?: boolean; mergeInto?: string })[]
}

export interface SavedImport {
  id: string
  fileName: string
  accountName: string
  /** With the time, in UTC. */
  savedAt: string
  /** How many of its transactions are still there. */
  transactions: number
}

export interface CategoryRule {
  id: string
  words: string
  categoryId: string
  item: string
  category: string
}

/** A rule that the person may want, from categories they corrected again and again. */
export interface RuleSuggestion {
  words: string
  categoryId: string
  item: string
  category: string
  /** How many corrections of the same merchant it is made from. */
  count: number
  /** The rule for the same words that it would change, if there is one. */
  ruleId: string | null
}
