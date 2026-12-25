import { addMonths, daysBetween, monthEnd } from './dates.ts'
import { decimalsOf, scaleAmount, subtract } from './money.ts'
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
  return { accrued, budgetToDate, used, remaining: subtract(budgetToDate, used) }
}
