import { spendingState } from '../data/budget-figures.ts'
import { compareToPercent, percentOf, signOf } from '../data/money.ts'
import type { BudgetLine } from '../data/types.ts'
import type { Tone } from './Money.tsx'

/* How a budget stands, for every page that shows one. */

/** The name of a colour. Each page has its own style for it. */
export type ProgressTone = 'good' | 'warning' | 'bad' | 'done'

/**
 * The colour follows the state, and the words say it too. Both come from the exact amounts; only the
 * number shown is rounded, so 99.8% reads "100%" but is not yet the whole. Where spending runs low is
 * `spendingState`, which Home asks too.
 */
export function progress({ kind, used, budgetToDate }: Pick<BudgetLine, 'kind' | 'used' | 'budgetToDate'>): {
  percent: number
  tone: ProgressTone
  state: string
} {
  const percent = percentOf(used, budgetToDate)
  const compareTo = (limit: number) => compareToPercent(used, budgetToDate, limit)
  // Nothing received or spent reaches no limit, also where the budget so far is zero.
  const started = compareTo(0) > 0
  if (kind === 'income') {
    if (started && compareTo(100) >= 0) return { percent, tone: 'good', state: 'Target reached' }
    return { percent, tone: started && compareTo(50) >= 0 ? 'warning' : 'bad', state: 'Below target' }
  }
  const state = spendingState(used, budgetToDate)
  if (state === 'over') return { percent, tone: 'bad', state: 'Over budget' }
  if (state === 'full') return { percent, tone: 'done', state: 'Fully used' }
  if (state === 'low') return { percent, tone: 'warning', state: 'Running low' }
  return { percent, tone: 'good', state: '' }
}

/** The colour of what is left in a stacked row. Income is not something to run out of. */
export function amountTone(line: Pick<BudgetLine, 'kind' | 'used' | 'budgetToDate' | 'remaining'>): Tone | undefined {
  if (signOf(line.remaining) === 0) return 'done'
  if (line.kind === 'income') return undefined
  const { tone } = progress(line)
  return tone === 'bad' ? 'over' : tone === 'warning' ? 'low' : undefined
}

/** What remains of the budget to date, in words instead of a sign. */
export const remainingWords = (kind: BudgetLine['kind'], remaining: string) =>
  signOf(remaining) < 0 ? (kind === 'income' ? 'above plan' : 'over') : kind === 'income' ? 'to come' : 'left'
