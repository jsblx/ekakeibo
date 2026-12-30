import type { PointerEvent } from 'react'
import { formatShortMonth, monthsFrom } from '../data/dates.ts'
import { graphScale, placeOn } from '../data/graph-scale.ts'
import { formatMoney, splitMoney, type Currency } from '../data/money.ts'
import type { CurrencySummary } from '../data/types.ts'
import styles from './BalanceGraph.module.css'
import { cutSaid, ScaleCut } from './ScaleCut.tsx'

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
/** The floor of a scale that does not start at zero: a little higher, for the mark that lies along the base. */
const BOTTOM_CUT = 66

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
  // Zoomed in on the months: only as far as the amounts go, with a little room below and above.
  const scale = graphScale(points.map((point) => point.amount))
  const from = { amount: scale.low, currency }
  const bottom = scale.cut ? BOTTOM_CUT : BOTTOM
  const x = (i: number) => SIDE + (i * (WIDTH - 2 * SIDE)) / last
  // A line that never moved runs through the middle.
  const y = (amount: string) =>
    scale.high === scale.low ? (TOP + BOTTOM) / 2 : bottom - (placeOn(scale, amount) / 100) * (bottom - TOP)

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
        data-cut={scale.cut || undefined}
        aria-label={`Money in ${currency} accounts at the end of each month of ${year}: ${points
          .map((point) => `${point.name} ${number(point.amount)}`)
          .join(', ')}${scale.cut ? `; ${cutSaid(from)}` : ''}`}
      >
        <path className={styles.line} d={`M${points.map((point, i) => `${x(i)} ${y(point.amount)}`).join('L')}`} />
        <line className={styles.at} x1={x(at)} x2={x(at)} y1={0} y2={HEIGHT} />
      </svg>
      {scale.cut && <ScaleCut from={from} />}
    </div>
  )
}
