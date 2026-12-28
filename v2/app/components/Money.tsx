import { formatMoney, splitMoney, type Money as Value } from '../data/money.ts'
import styles from './Money.module.css'

/** How an amount stands: over its budget, running low, used up, or money coming in. */
export type Tone = 'over' | 'low' | 'done' | 'in'

interface Props {
  money: Value
  signed?: boolean
  /** The page shows this currency only, and names it in its header. Screen readers still get the code. */
  once?: boolean
  /** The currency code is small and muted beside the number. */
  quiet?: boolean
  /** Only with `quiet`: what stands between the code and the number, such as "≈ ". */
  mark?: string
  /** The code is shown smaller and greyer than its number, also where the number is in small text. */
  smallCode?: boolean
}

export function Money({ money, signed, once, quiet, mark, smallCode }: Props) {
  if (!once && !quiet && !smallCode) return <>{formatMoney(money, { signed })}</>
  const [sign, code, number] = splitMoney(money, { signed })
  return (
    <>
      {!mark && sign}
      <span className={once ? styles.unseen : smallCode ? styles.code : styles.quiet}>{code}</span>
      {mark}
      {/* After a mark the sign stays with its number. */}
      {mark && sign}
      {number}
    </>
  )
}

/**
 * The amount of a row. The colour follows the tone; a word beside it or under the name has to say the
 * same, since nothing is told by colour alone.
 */
export function Amount({ tone, unit, ...money }: Props & { tone?: Tone; unit?: string }) {
  return (
    <span className={`${styles.amount} ${tone ? styles[tone] : ''}`} data-tone={tone}>
      <Money {...money} />
      {unit && <small className={styles.unit}> {unit}</small>}
    </span>
  )
}
