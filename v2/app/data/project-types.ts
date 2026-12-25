import type { Currency } from './money.ts'
import type { Page } from './types.ts'

/** Projects paid in two currencies, for example a house built abroad. */

export interface ProjectTotals {
  /** What was paid in each currency, not converted. */
  paid: string
  paidOther: string
  /** Everything, each entry converted at its own rate. */
  total: string
  totalOther: string
}

export interface Project extends ProjectTotals {
  id: string
  name: string
  currency: Currency
  otherCurrency: Currency
  /** In `currency`. */
  budget: string | null
  entries: number
}

export interface ProjectEntry {
  id: string
  date: string
  description: string
  /** What was paid, in the currency it was paid in. Below zero is money that came back. */
  amount: string
  isOther: boolean
  /** How much of the other currency one unit of the main one was, on `rateDate`. */
  rate: string
  rateDate: string
  /** The same amount in both currencies; one of the two is converted. */
  inMain: string
  inOther: string
}

export type ProjectEntryPage = Page<ProjectEntry>
