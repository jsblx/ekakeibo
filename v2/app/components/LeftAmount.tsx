import { absolute } from '../data/money.ts'
import type { BudgetLine } from '../data/types.ts'
import { amountTone, remainingWords } from './budgetState.ts'
import { Amount } from './Money.tsx'

interface Props {
  line: Pick<BudgetLine, 'kind' | 'currency' | 'used' | 'budgetToDate' | 'remaining'>
  once?: boolean
  smallCode?: boolean
}

/** What is left of a budget, with its colour and word: the same in Budgets and in Projects. */
export function LeftAmount({ line, once, smallCode }: Props) {
  return (
    <Amount
      once={once}
      smallCode={smallCode}
      money={{ amount: absolute(line.remaining), currency: line.currency }}
      tone={amountTone(line)}
      unit={remainingWords(line.kind, line.remaining)}
    />
  )
}
