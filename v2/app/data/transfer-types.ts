/** What the server and the client say to each other about transfers and splits. */

import type { Money } from './money.ts'

/** A transaction as one side of a transfer. */
export interface TransferSide {
  id: string
  date: string
  description: string
  accountName: string
  money: Money
}

/** Two transactions on own accounts that look like one transfer. */
export interface TransferSuggestion {
  /** Both ids, which names the suggestion. */
  id: string
  out: TransferSide
  in: TransferSide
}

/** The most pairs that are suggested at once. */
export const MOST_SUGGESTED_PAIRS = 50

/** The most parts that one transaction can be split into. */
export const MOST_PARTS = 50

export interface SplitPart {
  id: string
  amount: string
  categoryId: string | null
  /** About this part alone. */
  note: string | null
  /** Whether this part is a side of a transfer. */
  isTransfer: boolean
  /** Of such a part in a split payment: what names the other side, as `counterpart` puts it together. */
  transfer?: string
}

/** What tells the other side of one transfer from that of another, also without its id. */
export const counterpart = ({ date, accountName, amount }: { date: string; accountName: string; amount: string }) =>
  `${date}|${accountName}|${amount}`

/**
 * A payment as a drawer showed it when it opened: all of it, with nothing left out. One that is not
 * split has one row. With this and what is wanted instead, a save of a payment that was changed
 * elsewhere meanwhile can be combined with that change.
 */
export interface Seen {
  date: string
  description: string
  accountId: string
  /** About the whole payment. */
  note: string | null
  /** Whether it is a placeholder for what the bank has not sent yet. Left out, it stays as it is saved. */
  isNote?: boolean
  rows: {
    id: string
    amount: string
    categoryId: string | null
    /** About this part alone. */
    note: string | null
    /** The other side of its transfer, or null if it is no side of one. */
    transfer: string | null
  }[]
}

/**
 * The payment as it is to be, as complete as what was seen. A new part has the id that the drawer made
 * up for it. What becomes of a transfer, the server works out.
 */
export interface Wanted extends Omit<Seen, 'rows'> {
  rows: Omit<Seen['rows'][number], 'transfer'>[]
}

/** One transaction of one's own with its parts. One that is not split has one. */
export interface Split {
  date: string
  description: string
  accountId: string
  accountName: string
  /** All parts together. */
  money: Money
  /** About the whole payment. */
  note: string | null
  /** A placeholder entered by hand before the bank's record arrives. */
  isNote: boolean
  /** The bank's amount was another than the placeholder's, and the parts were not saved since. */
  splitsToAdjust: boolean
  parts: SplitPart[]
  /** Names the state of the payment. Every change to it names the version it was made from. */
  version: string
  /** Of a payment that is not split and is a side of a transfer: the other side. */
  other?: Omit<TransferSide, 'id' | 'description'> | null
}
