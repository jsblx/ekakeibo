/** The reports of the sample books, made as the server makes them: from sums of the transactions. */
import { isDate, monthEnd } from '../dates.ts'
import { addAmounts, decimalsOf, fromMinorUnits } from '../money.ts'
import { forecastReport, monthlyReport, ratiosReport, trendReport, yearsReport, type MonthSums } from '../reports.ts'
import type { ReportFrame, ReportName, Reports } from '../report-types.ts'
import type { Transaction } from '../types.ts'
import { ACCOUNTS, OPENING, RULES } from './records.ts'

/** The same day a year earlier. 29 February becomes the 28th. */
function yearBefore(day: string) {
  const before = `${Number(day.slice(0, 4)) - 1}${day.slice(4)}`
  return isDate(before) ? before : `${before.slice(0, 8)}28`
}

export function sampleReport<Name extends ReportName>(
  name: Name,
  { currency, year }: { currency: string; year: number },
  today: string,
  transactions: Transaction[],
): Reports[Name] & ReportFrame {
  const thisMonth = today.slice(0, 7)
  const decimals = decimalsOf(currency)
  const accounts = ACCOUNTS.filter((account) => account.currency === currency)
  const own = transactions.filter((t) => t.money.currency === currency)
  const firstMonth = own.map((t) => t.date.slice(0, 7)).sort()[0] ?? null
  // Of the year asked for, what has happened so far.
  const until = year === Number(today.slice(0, 4)) ? today : `${year}-12-31`
  const untilBefore = yearBefore(until)

  const rules = RULES.filter((rule) => accounts.some((account) => account.id === rule.accountId))
  const lines = rules.map(({ item, category, kind }) => ({
    id: `${currency}:${category}:${item}`,
    item,
    category,
    kind,
    ownerName: null,
    of: own.filter((t) => t.item === item),
  }))
  const sum = (of: Transaction[]) => addAmounts('0.00', ...of.map((t) => t.money.amount))
  /** Each line with its sum for every month that has one. */
  const byMonth = lines.map(({ of, ...line }): MonthSums => {
    const sums: Record<string, string> = {}
    for (const { date, money } of of) {
      const month = date.slice(0, 7)
      sums[month] = addAmounts(sums[month] ?? '0.00', money.amount)
    }
    return { ...line, sums }
  })
  /** Each line with its sum from one day to another, both included. */
  const between = (from: string, to: string) => (index: number) =>
    sum(lines[index]!.of.filter((t) => t.date >= from && t.date <= to))
  /** All money on the accounts at the start of this day. */
  const cashAt = (day: string) =>
    addAmounts(
      '0.00',
      ...accounts.map((account) => fromMinorUnits(OPENING[account.id] ?? 0n, 2)),
      ...own.filter((t) => t.date < day).map((t) => t.money.amount),
    )

  const reports: { [Each in ReportName]: () => Reports[Each] } = {
    monthly: () =>
      monthlyReport({ year, thisMonth, firstMonth, decimals, lines: byMonth, cashBefore: cashAt(`${year}-01-01`) }),
    forecast: () =>
      forecastReport({
        thisMonth,
        firstMonth,
        decimals,
        lines: byMonth,
        budgets: Object.fromEntries(
          rules.flatMap(({ item, category, budget }) =>
            budget
              ? [[`${currency}:${category}:${item}`, fromMinorUnits(budget.cents * (budget.period === 'monthly' ? 12n : 1n), 2)]]
              : [],
          ),
        ),
        cashNow: cashAt(monthEnd(thisMonth)),
      }),
    years: () => {
      const wholeBefore = between(`${year - 1}-01-01`, `${year - 1}-12-31`)
      const before = between(`${year - 1}-01-01`, untilBefore)
      const now = between(`${year}-01-01`, until)
      return yearsReport({
        year,
        until,
        untilBefore,
        lines: byMonth.map((line, i) => ({ ...line, wholeBefore: wholeBefore(i), before: before(i), now: now(i) })),
      })
    },
    ratios: () => {
      const amount = between(`${year}-01-01`, until)
      return ratiosReport({ year, until, lines: byMonth.map((line, i) => ({ ...line, amount: amount(i) })) })
    },
    trend: () => trendReport({ thisMonth, firstMonth, decimals, lines: byMonth }),
  }
  return { ...reports[name](), currency, firstMonth }
}
