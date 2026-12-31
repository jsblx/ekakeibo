import { formatMoney, type Money } from '../data/money.ts'
import styles from './ScaleCut.module.css'

/** How the label of a graph says that its scale does not start at zero. */
export const cutSaid = (from: Money) => `the scale starts at ${formatMoney(from)}, not at zero`

/**
 * The mark of a scale that does not start at zero, at the base of a graph: a break sign and the amount
 * at which the scale starts. The graph itself says the same in its label, with `cutSaid`, and has `data-cut`.
 */
export function ScaleCut({ from }: { from: Money }) {
  return (
    <span className={styles.cut} data-scale-cut aria-hidden="true">
      <svg viewBox="0 0 20 10">
        <path d="M1 5h4l2.5-4 5 8 2.5-4h4" />
      </svg>
      from {formatMoney(from)}
    </span>
  )
}
