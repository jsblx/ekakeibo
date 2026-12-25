import type { Item, Kind } from './types.ts'

/**
 * The reports, each for one currency. Amounts are text, exact and in that currency. The database adds
 * up each category by month; app/data/reports.ts makes the reports of it, on the server.
 */

export const REPORTS = ['monthly', 'forecast', 'years', 'ratios', 'trend'] as const
export type ReportName = (typeof REPORTS)[number]

export interface ReportLine extends Item {
  id: string
  kind: Kind
  /** Whose category it is, if it is somebody else's. */
  ownerName: string | null
}

/** Amounts by month. Null is a month that is still to come. Money going out is below zero. */
export interface MonthFigures {
  months: (string | null)[]
  quarters: (string | null)[]
  yearToDate: string
  /** For a month, over the months of `averageOver`. */
  average: string
}

export interface MonthlyReport {
  year: number
  /** How many months of the year have begun and are not before the first transaction. */
  averageOver: number
  lines: (ReportLine & MonthFigures)[]
  income: MonthFigures
  spending: MonthFigures
  net: MonthFigures
  /** What transfers brought, less what they took. Not spending or income, and only there with one. */
  transfers?: MonthFigures
  /** All money on the accounts at the end of each month and quarter. */
  cash: { before: string; months: (string | null)[]; quarters: (string | null)[]; now: string }
}

/** In this and the reports below, spending is above zero: it is what something cost. */
export interface ForecastFigures {
  soFar: string
  /** Still expected this year. */
  rest: string
  forecast: string
}

export interface ForecastReport {
  year: number
  /** How many complete months the expectation is the average of. 0: there is none to go by. */
  basedOn: number
  lines: (ReportLine & ForecastFigures & {
    /** For the whole year, if there is a budget in this currency. */
    budget: string | null
    /** What the forecast is above the budget. */
    overBudget: string | null
  })[]
  income: ForecastFigures
  spending: ForecastFigures
  net: ForecastFigures
  cashNow: string
  /** What transfers are still expected to bring, less what they take. Only there with one that changes the cash. */
  transfersRest?: string
  cashAtYearEnd: string
}

export interface YearFigures {
  /** The whole year before. */
  wholeBefore: string
  /** The year before, up to the same day. */
  before: string
  now: string
  change: string
  /** With one decimal. Null if there was nothing before. */
  changePercent: string | null
}

export interface YearsReport {
  year: number
  /** The last day that counts, in this year and in the one before. */
  until: string
  untilBefore: string
  lines: (ReportLine & YearFigures)[]
  income: YearFigures
  spending: YearFigures
  net: YearFigures
}

export interface RatioFigures {
  amount: string
  /** In percent with one decimal. Null if there is nothing to compare with. */
  ofSpending: string | null
  ofIncome: string | null
}

export interface RatiosReport {
  year: number
  until: string
  /** Spending only, the largest category first. */
  lines: (ReportLine & RatioFigures)[]
  categories: Record<string, RatioFigures>
  income: string
  spending: RatioFigures
  saved: RatioFigures
}

export interface TrendFigures {
  /** The last three complete months, the oldest first. */
  months: string[]
  average: string
  /** The average of the three months before these. Null if there is no data that old. */
  averageBefore: string | null
  change: string | null
  changePercent: string | null
  /** 'steady' is a change of less than 5%. Null if there is nothing to compare with. */
  direction: 'up' | 'down' | 'steady' | null
}

export interface TrendReport {
  /** "YYYY-MM", the oldest first. */
  months: string[]
  lines: (ReportLine & TrendFigures)[]
  income: TrendFigures
  spending: TrendFigures
  net: TrendFigures
}

export interface Reports {
  monthly: MonthlyReport
  forecast: ForecastReport
  years: YearsReport
  ratios: RatiosReport
  trend: TrendReport
}

/** Goes with every report. */
export interface ReportFrame {
  currency: string
  /** Of the oldest transaction in this currency, or null without any. */
  firstMonth: string | null
}
