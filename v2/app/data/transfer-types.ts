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
  parts: SplitPart[]
  /** Names the state of the payment. Every change to it names the version it was made from. */
  version: string
  /** Of a payment that is not split and is a side of a transfer: the other side. */
  other?: Omit<TransferSide, 'id' | 'description'> | null
}
