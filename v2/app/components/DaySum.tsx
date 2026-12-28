import type { Money as Value } from '../data/money.ts'
import { Money } from './Money.tsx'

/** The sum of a day, for each currency apart. */
export function DaySum({ totals, once }: { totals: Value[]; once: boolean }) {
  return (
    <span>
      {totals.map((total, i) => (
        <span key={total.currency}>
          {i > 0 && ' · '}
          <Money once={once} signed money={total} />
        </span>
      ))}
    </span>
  )
}
