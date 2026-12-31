import { addMonths, daysBetween, monthEnd } from './dates.ts'
import { addAmounts, compareToPercent, decimalsOf, scaleAmount, shareDown, signOf, subtract } from './money.ts'
import type { BudgetFigures, Period } from './types.ts'

/** Which transactions count for a budget on this day: from `from` up to, but without, `to`. */
export function budgetPeriod(period: Period, today: string): { from: string; to: string } {
  const month = today.slice(0, 7)
  return { from: period === 'monthly' ? `${month}-01` : `${today.slice(0, 4)}-01-01`, to: monthEnd(month) }
}

/** The figures of one budget. `used` is above zero for what a budget of its kind is there for. */
export function budgetFigures(
  { budget, period, currency }: { budget: string; period: Period; currency: string },
  used: string,
  today: string,
): BudgetFigures {
  const decimals = decimalsOf(currency)
  const month = today.slice(0, 7)
  const year = Number(today.slice(0, 4))
  const [start, end] =
    period === 'monthly' ? [`${month}-01`, monthEnd(month)] : [`${year}-01-01`, monthEnd(addMonths(`${year}-01`, 11))]
  const accrued = scaleAmount(budget, daysBetween(start, today) + 1, daysBetween(start, end), decimals)
  const budgetToDate =
    period === 'monthly'
      ? scaleAmount(budget, 1, 1, decimals)
      : scaleAmount(budget, Number(today.slice(5, 7)), 12, decimals)
  // With the decimals of the currency like the others: a sum of nothing is "0", an amount is as it was typed.
  const exact = scaleAmount(used, 1, 1, decimals)
  return { accrued, budgetToDate, used: exact, remaining: subtract(budgetToDate, exact) }
}

/** What budgets are for one month together: the sum of the monthly ones and a twelfth of the yearly ones. */
export function budgetOfMonth({ monthly, yearly }: Record<Period, string>, currency: string): string {
  const decimals = decimalsOf(currency)
  return addAmounts(scaleAmount(monthly, 1, 1, decimals), scaleAmount(yearly, 1, 12, decimals))
}

/**
 * Where spending stands against the budget to date, from the exact amounts. It runs low with less
 * than a quarter left. Nothing spent reaches no limit, also where the budget so far is zero.
 */
export function spendingState(used: string, budgetToDate: string): 'over' | 'full' | 'low' | '' {
  const compareTo = (limit: number) => compareToPercent(used, budgetToDate, limit)
  if (compareTo(0) <= 0) return ''
  if (compareTo(100) > 0) return 'over'
  if (compareTo(100) === 0) return 'full'
  return compareTo(75) > 0 ? 'low' : ''
}

/**
 * How much of the time of a budget to date has passed, today included, in percent: of the month for a
 * monthly one, of January to the end of this month for a yearly one. Spending on an even pace has
 * used this share of the budget to date.
 */
export function paceShare(period: Period, today: string): number {
  const { from, to } = budgetPeriod(period, today)
  return ((daysBetween(from, today) + 1) / daysBetween(from, to)) * 100
}

/** The days of this month after today. */
export const daysLeft = (today: string) => daysBetween(today, monthEnd(today.slice(0, 7))) - 1

/**
 * What can be spent on each of the days after today so that what is left lasts the month, cut to the
 * smallest unit. Nothing where nothing is left, or on the last day.
 */
export function leftPerDay(left: string, today: string, currency: string): string | null {
  const days = daysLeft(today)
  return signOf(left) > 0 && days > 0 ? shareDown(left, days, decimalsOf(currency)) : null
}
