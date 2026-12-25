import { addAmounts, totalsByCurrency } from './money.ts'
import type { BudgetLine, BudgetTotal, CashFlowLine, CashFlowTotal } from './types.ts'

/** Sums over lines that are all here, one for each currency, and exact as all sums. */

export function budgetTotals(lines: BudgetLine[]): BudgetTotal[] {
  const totals = new Map<string, BudgetTotal>()
  for (const { kind, currency, used, budgetToDate } of lines) {
    const key = `${kind} ${currency}`
    const sum = totals.get(key) ?? { kind, currency, used: '0', budgetToDate: '0' }
    totals.set(key, {
      ...sum,
      used: addAmounts(sum.used, used),
      budgetToDate: addAmounts(sum.budgetToDate, budgetToDate),
    })
  }
  return [...totals.values()].sort((a, b) => b.kind.localeCompare(a.kind) || a.currency.localeCompare(b.currency))
}

export function cashFlowTotals(lines: CashFlowLine[]): CashFlowTotal[] {
  return totalsByCurrency(lines.map((line) => line.money)).map(({ currency, amount: net }) => {
    const sumOf = (kind: CashFlowLine['kind']) =>
      addAmounts(
        '0.00',
        ...lines.filter((line) => line.kind === kind && line.money.currency === currency).map((line) => line.money.amount),
      )
    return { currency, income: sumOf('income'), spending: sumOf('spending'), net }
  })
}
