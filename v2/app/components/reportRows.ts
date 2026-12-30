import { formatMonth, today } from '../data/dates.ts'
import { absolute, formatPercent, negate, signOf, subtract } from '../data/money.ts'
import type { ForecastReport, RatiosReport, ReportFrame, ReportLine, TrendReport, YearsReport } from '../data/report-types.ts'
import type { Tone } from './Money.tsx'

/*
 * What the lists of the reports say on a phone: one function for each report, from its figures to
 * groups of rows. Words and amounts are kept apart here; the list formats the amounts.
 */

/** An amount, in the currency of the report. */
export interface Sum {
  amount: string
  signed?: boolean
}

export type Text = (string | Sum)[]

export interface ReportRow {
  id: string
  name: string
  /** The line under the name. */
  note: Text
  /** The answer, on the right. */
  value: Sum | string
  /** A word or two after the answer. */
  unit?: string
  tone?: Tone
  /** How many percent of all it is. */
  share?: number
  /** What a tap shows: a name, and one or more lines. */
  facts: [label: string, lines: Text[]][]
}

export interface ReportGroup {
  label: string
  rows: ReportRow[]
}

export const nameOf = (line: ReportLine) => (line.ownerName ? `${line.item} (${line.ownerName})` : line.item)

const sum = (amount: string, signed = false): Sum => (signed ? { amount, signed } : { amount })

/** What is shown for an amount of a line: money going out has a minus. The figures themselves stay above zero. */
export const shownOf = ({ kind }: Pick<ReportLine, 'kind'>, amount: string) => (kind === 'spending' ? negate(amount) : amount)

export const isPast = (year: number) => year < Number(today().slice(0, 4))
export const inYear = (year: number) => (isPast(year) ? `in ${year}` : 'this year')

/** Without anything from the year before, a change would only repeat what there is now. */
export const comparesYears = ({ firstMonth, untilBefore }: YearsReport & ReportFrame) =>
  firstMonth !== null && firstMonth <= untilBefore.slice(0, 7)

/** A group without rows is left out. */
const groupsOf = (...groups: ReportGroup[]) => groups.filter((group) => group.rows.length)

/** For sorting: the larger amount first. */
const largestFirst = (a: string, b: string) => signOf(subtract(b, a))

type ForecastLine = ForecastReport['lines'][number]

function forecastRow(line: ForecastLine): ReportRow {
  const { id, kind, category, soFar, rest, forecast, budget, overBudget } = line
  const row = {
    id,
    name: nameOf(line),
    facts: [
      ['So far', [[sum(shownOf(line, soFar))]]],
      ['Still expected', [[sum(shownOf(line, rest))]]],
      ...(budget === null ? [] : [['Budget', [[sum(budget)]]]]),
      ['Category', [[category]]],
    ] as ReportRow['facts'],
  }
  if (budget === null || overBudget === null) {
    return { ...row, note: ['No budget'], value: sum(shownOf(line, forecast)), unit: 'for the year' }
  }
  const difference = signOf(overBudget)
  const income = kind === 'income'
  return {
    ...row,
    note: [sum(shownOf(line, forecast)), ' for the year'],
    value: sum(absolute(overBudget)),
    // More income than planned is no reason for a warning.
    unit: income ? (difference > 0 ? 'above plan' : 'below plan') : difference > 0 ? 'over budget' : 'below',
    tone: difference === 0 ? 'done' : !income && difference > 0 ? 'over' : undefined,
  }
}

/** Over budget first, the furthest over at the top; then the closest to it; used exactly comes last. */
function byBudget(a: ForecastLine, b: ForecastLine) {
  const place = (line: ForecastLine) => ({ 1: 0, [-1]: 1, 0: 2 })[signOf(line.overBudget!)]
  const difference = place(a) - place(b)
  if (difference) return difference
  return largestFirst(absolute(a.overBudget!), absolute(b.overBudget!)) * (signOf(a.overBudget!) > 0 ? 1 : -1)
}

export function forecastRows({ lines }: ForecastReport): ReportGroup[] {
  const spending = lines.filter((line) => line.kind === 'spending')
  const rows = (chosen: ForecastLine[]) => chosen.map(forecastRow)
  const largest = (a: ForecastLine, b: ForecastLine) => largestFirst(a.forecast, b.forecast)
  return groupsOf(
    { label: 'Against the year’s budget', rows: rows(spending.filter((line) => line.budget !== null).sort(byBudget)) },
    { label: 'Without a budget', rows: rows(spending.filter((line) => line.budget === null).sort(largest)) },
    { label: 'Income', rows: rows(lines.filter((line) => line.kind === 'income').sort(largest)) },
  )
}

type YearsLine = YearsReport['lines'][number]

function yearsRow(line: YearsLine, year: number, compares: boolean): ReportRow {
  const { id, category, wholeBefore, before, now, change, changePercent } = line
  const row = {
    id,
    name: nameOf(line),
    facts: [
      [`${year - 1} to the same day`, [[sum(shownOf(line, before))]]],
      [`All of ${year - 1}`, [[sum(shownOf(line, wholeBefore))]]],
      ['Category', [[category]]],
    ] as ReportRow['facts'],
  }
  if (!compares) return { ...row, note: [`Nothing in ${year - 1} to compare with`], value: sum(shownOf(line, now)) }
  return {
    ...row,
    note: [sum(shownOf(line, now)), ` ${inYear(year)}`],
    value: sum(change, true),
    unit:
      signOf(change) === 0
        ? 'no change'
        : changePercent === null
          ? 'nothing before'
          : formatPercent(changePercent, { signed: true }),
  }
}

export function yearsRows(report: YearsReport & ReportFrame): ReportGroup[] {
  const compares = comparesYears(report)
  // The largest change first, up or down.
  const size = (line: YearsLine) => absolute(compares ? line.change : line.now)
  const rows = (kind: YearsLine['kind']) =>
    report.lines
      .filter((line) => line.kind === kind)
      .sort((a, b) => largestFirst(size(a), size(b)))
      .map((line) => yearsRow(line, report.year, compares))
  return groupsOf(
    { label: compares ? 'Largest changes' : 'Spending', rows: rows('spending') },
    { label: 'Income', rows: rows('income') },
  )
}

/** One row for each category, the largest first as the report has them; a tap lists its items. */
export function ratiosRows({ year, lines, categories }: RatiosReport): ReportGroup[] {
  const rows = [...new Set(lines.map((line) => line.category))].map((category): ReportRow => {
    const { amount, ofSpending, ofIncome } = categories[category]!
    return {
      id: category,
      name: category,
      note: [ofIncome === null ? 'No income' : `${formatPercent(ofIncome)} of income`],
      // Without spending there is no share of it to tell, so the cost itself is the answer.
      ...(ofSpending === null
        ? { value: sum(negate(amount)), unit: 'cost' }
        : { value: formatPercent(ofSpending), share: Math.min(100, Math.max(0, Number(ofSpending))) }),
      facts: [
        [`Cost ${inYear(year)}`, [[sum(negate(amount))]]],
        ...lines
          .filter((line) => line.category === category)
          .map((line): ReportRow['facts'][number] => [
            nameOf(line),
            [
              [sum(negate(line.amount))],
              [`${formatPercent(line.ofSpending)} of spending`],
              [`${formatPercent(line.ofIncome)} of income`],
            ],
          ]),
      ],
    }
  })
  return groupsOf({ label: 'Share of spending', rows })
}

type TrendLine = TrendReport['lines'][number]

function trendRow(line: TrendLine, months: string[]): ReportRow {
  const { id, category, average, direction, changePercent } = line
  const row = {
    id,
    name: nameOf(line),
    facts: [
      ...months.map((month, i): ReportRow['facts'][number] => [formatMonth(month), [[sum(shownOf(line, line.months[i]!))]]]),
      ['Category', [[category]]],
    ] as ReportRow['facts'],
  }
  if (direction === null) {
    return { ...row, note: ['Nothing older to compare with'], value: sum(shownOf(line, average)), unit: 'a month' }
  }
  // The arrow says which way it went, so the number needs no sign.
  const percent = changePercent === null ? null : formatPercent(changePercent.replace('-', ''))
  const value = {
    up: `↑ ${percent ?? 'up'}`,
    down: `↓ ${percent ?? 'down'}`,
    steady: '→ steady',
  }[direction]
  return { ...row, note: [sum(shownOf(line, average)), ' a month'], value }
}

/** From the largest rise over the steady ones to the largest fall. */
function byTrend(a: TrendLine, b: TrendLine) {
  const place = (line: TrendLine) => ({ up: 0, steady: 1, down: 2 })[line.direction ?? 'steady']
  const difference = place(a) - place(b)
  if (difference) return difference
  // Without a percentage it rose from nothing, or nothing is compared.
  if (a.direction === 'steady' || a.changePercent === null || b.changePercent === null) {
    return Number(a.changePercent !== null) - Number(b.changePercent !== null) || largestFirst(a.average, b.average)
  }
  return largestFirst(a.changePercent, b.changePercent)
}

export function trendRows({ months, lines }: TrendReport): ReportGroup[] {
  const rows = (kind: TrendLine['kind']) =>
    lines
      .filter((line) => line.kind === kind)
      .sort(byTrend)
      .map((line) => trendRow(line, months))
  return groupsOf({ label: 'By item', rows: rows('spending') }, { label: 'Income', rows: rows('income') })
}
