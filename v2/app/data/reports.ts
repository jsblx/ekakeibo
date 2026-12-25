import { addMonths, monthsBetween, monthsFrom } from './dates.ts'
import { absolute, addAmounts, compareToPercent, larger, negate, percentText, scaleAmount, signOf, subtract } from './money.ts'
import type {
  ForecastFigures,
  ForecastReport,
  MonthFigures,
  MonthlyReport,
  RatioFigures,
  RatiosReport,
  ReportLine,
  TrendFigures,
  TrendReport,
  YearFigures,
  YearsReport,
} from './report-types.ts'
import type { Kind } from './types.ts'

/** Makes the reports from sums that the database has made. Nothing here reads data or the clock. */

/** The sum of one category for each month that has one. Money going out is below zero. */
export type MonthSums = ReportLine & { sums: Record<string, string> }

const add = (amounts: string[]) => addAmounts('0', ...amounts)

/** Without the figures: only what names the line. */
const lineOf = ({ id, item, category, kind, ownerName }: ReportLine): ReportLine => ({
  id,
  item,
  category,
  kind,
  ownerName,
})

/** Income first; within that by category and name. */
const inOrder = <T extends ReportLine>(lines: T[]) =>
  lines.sort(
    (a, b) =>
      a.kind.localeCompare(b.kind) ||
      a.category.localeCompare(b.category) ||
      a.item.localeCompare(b.item) ||
      a.id.localeCompare(b.id),
  )

/** For reports in which spending is a cost, above zero. */
const asCost = (kind: Kind, amount: string) => (kind === 'spending' ? negate(amount) : amount)

export function monthlyReport(input: {
  year: number
  /** The month of today. Later ones are still to come. */
  thisMonth: string
  firstMonth: string | null
  decimals: number
  lines: MonthSums[]
  /** All money on the accounts when the year began. */
  cashBefore: string
  /** By month, what transfers brought less what they took. */
  transfers?: Record<string, string>
}): MonthlyReport {
  const { year, thisMonth, firstMonth, decimals, cashBefore } = input
  const months = monthsFrom(`${year}-01`, 12)
  const begun = months.filter((month) => month <= thisMonth)
  const averageOver = begun.filter((month) => firstMonth !== null && month >= firstMonth).length

  function figures(sumOf: (month: string) => string): MonthFigures {
    const values = months.map((month) => (month <= thisMonth ? sumOf(month) : null))
    const present = values.filter((value) => value !== null)
    const yearToDate = add(present)
    return {
      months: values,
      quarters: [0, 3, 6, 9].map((start) => {
        const quarter = values.slice(start, start + 3).filter((value) => value !== null)
        return quarter.length ? add(quarter) : null
      }),
      yearToDate,
      average: averageOver ? scaleAmount(yearToDate, 1, averageOver, decimals) : '0',
    }
  }

  const lines = inOrder(input.lines.map((line) => ({ ...lineOf(line), ...figures((month) => line.sums[month] ?? '0') })))
  const totalOf = (kind?: Kind) => {
    const counted = input.lines.filter((line) => !kind || line.kind === kind)
    return figures((month) => add(counted.map((line) => line.sums[month] ?? '0')))
  }
  const net = totalOf()
  const moved = input.transfers ?? {}
  const transfers = Object.keys(moved).length ? figures((month) => moved[month] ?? '0') : undefined
  let running = cashBefore
  // Transfers are no spending, but they do change what is on the accounts.
  const cash = net.months.map((value, i) =>
    value === null ? null : (running = addAmounts(running, value, transfers?.months[i] ?? '0')),
  )
  return {
    year,
    averageOver,
    lines,
    income: totalOf('income'),
    spending: totalOf('spending'),
    net,
    ...(transfers ? { transfers } : {}),
    cash: {
      before: cashBefore,
      months: cash,
      // Where the quarter ended, or stands now.
      quarters: [0, 3, 6, 9].map((start) => cash.slice(start, start + 3).findLast((value) => value !== null) ?? null),
      now: running,
    },
  }
}

/**
 * What the year will come to if the rest of it goes like the last complete months, at most twelve, so
 * that what comes once a year counts too. This month counts with what has happened, or with the
 * average if that is more: the rest of it is still to come.
 */
export function forecastReport(input: {
  thisMonth: string
  firstMonth: string | null
  decimals: number
  lines: MonthSums[]
  /** For the whole year, by the id of the line. */
  budgets: Record<string, string>
  cashNow: string
  /** By month, what transfers brought less what they took. Without those between two of the accounts. */
  transfers?: Record<string, string>
}): ForecastReport {
  const { thisMonth, firstMonth, decimals, budgets, cashNow } = input
  const year = Number(thisMonth.slice(0, 4))
  const monthsLeft = 12 - Number(thisMonth.slice(5, 7))
  const basedOn = firstMonth === null ? 0 : Math.min(12, Math.max(0, monthsBetween(firstMonth, thisMonth)))
  const basis = monthsFrom(addMonths(thisMonth, -basedOn), basedOn)
  const yearSoFar = monthsFrom(`${year}-01`, 12 - monthsLeft)

  const lines = inOrder(
    input.lines.map((line) => {
      const sum = (months: string[]) => asCost(line.kind, add(months.map((month) => line.sums[month] ?? '0')))
      const soFar = sum(yearSoFar)
      const basisSum = sum(basis)
      let rest = '0'
      if (basedOn) {
        const average = scaleAmount(basisSum, 1, basedOn, decimals)
        const stillThisMonth = larger(subtract(average, sum([thisMonth])), '0')
        rest = addAmounts(stillThisMonth, scaleAmount(basisSum, monthsLeft, basedOn, decimals))
      }
      const forecast = addAmounts(soFar, rest)
      const budget = budgets[line.id] ?? null
      return {
        ...lineOf(line),
        soFar,
        rest,
        forecast,
        budget,
        overBudget: budget === null ? null : subtract(forecast, budget),
      }
    }),
  )

  const totalOf = (kind: Kind): ForecastFigures => {
    const counted = lines.filter((line) => line.kind === kind)
    return {
      soFar: add(counted.map((line) => line.soFar)),
      rest: add(counted.map((line) => line.rest)),
      forecast: add(counted.map((line) => line.forecast)),
    }
  }
  const income = totalOf('income')
  const spending = totalOf('spending')
  const net = {
    soFar: subtract(income.soFar, spending.soFar),
    rest: subtract(income.rest, spending.rest),
    forecast: subtract(income.forecast, spending.forecast),
  }
  // Money that keeps coming from another currency, or going to one, counts for the cash in the same
  // way as income and spending do: by the average, and for this month only what is still missing.
  // What went the other way this month does not make that more than the average.
  const moved = input.transfers ?? {}
  let transfersRest: string | undefined
  if (Object.keys(moved).length) {
    transfersRest = '0'
    if (basedOn) {
      const basisSum = add(basis.map((month) => moved[month] ?? '0'))
      const average = scaleAmount(basisSum, 1, basedOn, decimals)
      const soFar = moved[thisMonth] ?? '0'
      const missing = signOf(soFar) === signOf(average) ? subtract(average, soFar) : average
      const stillThisMonth = signOf(missing) === signOf(average) ? missing : '0'
      transfersRest = addAmounts(stillThisMonth, scaleAmount(basisSum, monthsLeft, basedOn, decimals))
    }
  }
  return {
    year,
    basedOn,
    lines,
    income,
    spending,
    net,
    cashNow,
    ...(transfersRest === undefined ? {} : { transfersRest }),
    cashAtYearEnd: addAmounts(cashNow, net.rest, transfersRest ?? '0'),
  }
}

const yearFigures = (wholeBefore: string, before: string, now: string): YearFigures => {
  const change = subtract(now, before)
  return { wholeBefore, before, now, change, changePercent: percentText(change, absolute(before)) }
}

export function yearsReport(input: {
  year: number
  until: string
  untilBefore: string
  lines: (ReportLine & { wholeBefore: string; before: string; now: string })[]
}): YearsReport {
  const { year, until, untilBefore } = input
  const lines = inOrder(
    input.lines.map((line) => {
      const cost = (amount: string) => asCost(line.kind, amount)
      return { ...lineOf(line), ...yearFigures(cost(line.wholeBefore), cost(line.before), cost(line.now)) }
    }),
  )
  const totalOf = (kind: Kind) => {
    const counted = lines.filter((line) => line.kind === kind)
    return yearFigures(
      add(counted.map((line) => line.wholeBefore)),
      add(counted.map((line) => line.before)),
      add(counted.map((line) => line.now)),
    )
  }
  const income = totalOf('income')
  const spending = totalOf('spending')
  const net = yearFigures(
    subtract(income.wholeBefore, spending.wholeBefore),
    subtract(income.before, spending.before),
    subtract(income.now, spending.now),
  )
  return { year, until, untilBefore, lines, income, spending, net }
}

export function ratiosReport(input: {
  year: number
  until: string
  lines: (ReportLine & { amount: string })[]
}): RatiosReport {
  const { year, until } = input
  const costs = input.lines
    .filter((line) => line.kind === 'spending')
    .map((line) => ({ ...lineOf(line), amount: negate(line.amount) }))
  const income = add(input.lines.filter((line) => line.kind === 'income').map((line) => line.amount))
  const spending = add(costs.map((line) => line.amount))
  // Without income, or with more taken back than spent, a share of it says nothing.
  const share = (amount: string, whole: string) => (signOf(whole) > 0 ? percentText(amount, whole) : null)
  const ratios = (amount: string): RatioFigures => ({
    amount,
    ofSpending: share(amount, spending),
    ofIncome: share(amount, income),
  })

  const byCategory = new Map<string, string>()
  for (const line of costs) byCategory.set(line.category, addAmounts(byCategory.get(line.category) ?? '0', line.amount))
  const largestFirst = (a: string, b: string) => signOf(subtract(b, a))
  const lines = costs
    .sort(
      (a, b) =>
        largestFirst(byCategory.get(a.category)!, byCategory.get(b.category)!) ||
        a.category.localeCompare(b.category) ||
        largestFirst(a.amount, b.amount) ||
        a.id.localeCompare(b.id),
    )
    .map((line) => ({ ...line, ...ratios(line.amount) }))
  return {
    year,
    until,
    lines,
    categories: Object.fromEntries([...byCategory].map(([category, amount]) => [category, ratios(amount)])),
    income,
    spending: ratios(spending),
    saved: ratios(subtract(income, spending)),
  }
}

/** Compares the last three complete months with the three before them. */
export function trendReport(input: {
  thisMonth: string
  firstMonth: string | null
  decimals: number
  lines: MonthSums[]
}): TrendReport {
  const { thisMonth, firstMonth, decimals } = input
  const before = monthsFrom(addMonths(thisMonth, -6), 3)
  const months = monthsFrom(addMonths(thisMonth, -3), 3)
  const comparable = firstMonth !== null && firstMonth <= before[0]!

  function figures(sumOf: (month: string) => string): TrendFigures {
    const values = months.map(sumOf)
    const average = scaleAmount(add(values), 1, 3, decimals)
    if (!comparable) {
      return { months: values, average, averageBefore: null, change: null, changePercent: null, direction: null }
    }
    // Compared before rounding, so that a cent does not decide between steady and not.
    const [sum, sumBefore] = [add(values), add(before.map(sumOf))]
    const difference = subtract(sum, sumBefore)
    const steady = signOf(difference) === 0 || compareToPercent(absolute(difference), absolute(sumBefore), 5) < 0
    return {
      months: values,
      average,
      averageBefore: scaleAmount(sumBefore, 1, 3, decimals),
      change: scaleAmount(difference, 1, 3, decimals),
      changePercent: percentText(difference, absolute(sumBefore)),
      direction: steady ? 'steady' : signOf(difference) > 0 ? 'up' : 'down',
    }
  }

  const amountOf = (line: MonthSums, month: string) => asCost(line.kind, line.sums[month] ?? '0')
  const totalOf = (kind: Kind) => (month: string) =>
    add(input.lines.filter((line) => line.kind === kind).map((line) => amountOf(line, month)))
  return {
    months,
    lines: inOrder(input.lines.map((line) => ({ ...lineOf(line), ...figures((month) => amountOf(line, month)) }))),
    income: figures(totalOf('income')),
    spending: figures(totalOf('spending')),
    net: figures((month) => subtract(totalOf('income')(month), totalOf('spending')(month))),
  }
}
