import { absolute } from '../data/money.ts'
import type { BudgetLine } from '../data/types.ts'
import { amountTone, remainingWords } from './budgetState.ts'
import { Amount } from './Money.tsx'

/** Every word of `remainingWords`: what a column with such amounts keeps room for. */
export const LEFT_WORDS = ['over', 'left', 'to come', 'above plan']

interface Props {
  line: Pick<BudgetLine, 'kind' | 'currency' | 'used' | 'budgetToDate' | 'remaining'>
  once?: boolean
  smallCode?: boolean
  /** The words of the column, where it has others than these. */
  units?: readonly string[]
}

/** What is left of a budget, with its colour and word: the same in Budgets and in Projects. */
export function LeftAmount({ line, once, smallCode, units = LEFT_WORDS }: Props) {
  return (
    <Amount
      once={once}
      smallCode={smallCode}
      money={{ amount: absolute(line.remaining), currency: line.currency }}
      tone={amountTone(line)}
      unit={remainingWords(line.kind, line.remaining)}
      units={units}
    />
  )
}
