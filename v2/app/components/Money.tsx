import { formatMoney, splitMoney, type Money as Value } from '../data/money.ts'
import styles from './Money.module.css'

/** How an amount stands: over its budget, running low, used up, or money coming in. */
export type Tone = 'over' | 'low' | 'done' | 'in'

interface Props {
  money: Value
  signed?: boolean
  /** The page shows this currency only, and names it in its header. Screen readers still get the code. */
  once?: boolean
}

export function Money({ money, signed, once }: Props) {
  if (!once) return <>{formatMoney(money, { signed })}</>
  const [sign, code, number] = splitMoney(money, { signed })
  return (
    <>
      {sign}
      <span className={styles.unseen}>{code}</span>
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
