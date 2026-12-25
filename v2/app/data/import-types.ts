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

export interface ReviewedRow {
  /**
   * Something on the account that this row may repeat. 'same' has the same day, amount and words;
   * 'similar' the same day and amount only, as when somebody typed it in by hand.
   */
  duplicate: { kind: 'same' | 'similar'; description: string } | null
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
  rows: (BankRow & { categoryId: string | null; corrected?: boolean })[]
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
