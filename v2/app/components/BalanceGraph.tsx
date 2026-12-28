import type { PointerEvent } from 'react'
import { formatShortMonth, monthsFrom } from '../data/dates.ts'
import { formatMoney, larger, negate, percentOf, splitMoney, subtract, type Currency } from '../data/money.ts'
import type { CurrencySummary } from '../data/types.ts'
import styles from './BalanceGraph.module.css'

/** One place on the line: what was in the accounts then, and how that time is called. */
export interface BalancePoint {
  amount: string
  name: string
  /** As it is said after the amount. */
  when: string
}

/**
 * The end of each month of the year of `month`, which is this one. In January there is only that, so
 * the line starts from what there was when the year began.
 */
export function balancePoints(cash: CurrencySummary['cash'], month: string): BalancePoint[] {
  const names = monthsFrom(`${month.slice(0, 4)}-01`, cash.months.length).map(formatShortMonth)
  const points = cash.months.map((amount, i) => ({
    amount,
    name: names[i]!,
    when: i === cash.months.length - 1 ? 'now' : `at the end of ${names[i]}`,
  }))
  return points.length > 1 ? points : [{ amount: cash.before, name: 'Start', when: 'when the year began' }, ...points]
}

/** The drawing, in its own units: it is stretched to the width that it has. */
const WIDTH = 390
const HEIGHT = 78
const SIDE = 8
const TOP = 12
const BOTTOM = 70

interface Props {
  points: BalancePoint[]
  currency: Currency
  year: string
  /** The place that is read, the last one until another is chosen. */
  at: number
  onRead: (at: number) => void
}

/**
 * The line of how the money in the accounts went up and down. A finger slid across it reads an earlier
 * month, and so do the arrow keys.
 */
export function BalanceLine({ points, currency, year, at, onRead }: Props) {
  const last = points.length - 1
  const amounts = points.map((point) => point.amount)
  const high = amounts.reduce(larger)
  const low = negate(amounts.map(negate).reduce(larger))
  const range = subtract(high, low)
  const x = (i: number) => SIDE + (i * (WIDTH - 2 * SIDE)) / last
  // A line that never moved runs through the middle.
  const y = (amount: string) =>
    high === low ? (TOP + BOTTOM) / 2 : BOTTOM - (percentOf(subtract(amount, low), range) / 100) * (BOTTOM - TOP)

  const number = (amount: string) => {
    const [sign, , digits] = splitMoney({ amount, currency })
    return sign + digits
  }
  const said = `${formatMoney({ amount: points[at]!.amount, currency })} ${points[at]!.when}`

  function read(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    if (!box.width) return
    const under = Math.round(((event.clientX - box.left) / box.width) * last)
    onRead(Math.min(Math.max(under, 0), last))
  }

  return (
    <div className={styles.reading} data-reads onPointerMove={read}>
      {/* Not seen: what a keyboard and a screen reader move from month to month. */}
      <input
        type="range"
        min={0}
        max={last}
        step={1}
        value={at}
        aria-label={`Money in ${currency} accounts, choose a month`}
        aria-valuetext={said}
        onChange={(event) => onRead(Number(event.target.value))}
      />
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`Money in ${currency} accounts at the end of each month of ${year}: ${points
          .map((point) => `${point.name} ${number(point.amount)}`)
          .join(', ')}`}
      >
        <path className={styles.line} d={`M${points.map((point, i) => `${x(i)} ${y(point.amount)}`).join('L')}`} />
        <line className={styles.at} x1={x(at)} x2={x(at)} y1={0} y2={HEIGHT} />
      </svg>
    </div>
  )
}
