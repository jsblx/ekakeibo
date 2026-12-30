import { addMonths, formatShortMonth, monthsFrom } from '../data/dates.ts'
import {
  absolute,
  addAmounts,
  larger,
  negate,
  percentOf,
  signOf,
  splitMoney,
  subtract,
  type Currency,
} from '../data/money.ts'
import type { CashFlowLine, CashFlowMonth, CashFlowTotal } from '../data/types.ts'
import styles from './CashFlowGraph.module.css'
import { Money } from './Money.tsx'

/**
 * What is under the figure of Cash Flow: what came in and went out, what was kept month by month, or
 * the spending by category as a pie.
 */
export const GRAPH_VIEWS = ['flow', 'month', 'pie'] as const
export type GraphView = (typeof GRAPH_VIEWS)[number]

const NAMES: Record<GraphView, string> = { flow: 'In and Out', month: 'Monthly', pie: 'Breakdown' }

/** The one that a tap goes to. */
export const nextView = (view: GraphView) => GRAPH_VIEWS[(GRAPH_VIEWS.indexOf(view) + 1) % GRAPH_VIEWS.length]!

interface Props {
  view: GraphView
  onView: (view: GraphView) => void
  /** The sums of the month that is shown. */
  total: CashFlowTotal
  /** The lines of the month in the currency of `total`. */
  lines: CashFlowLine[]
  month: string
  thisMonth: string
  firstMonth: string
  /** The months of the year of `month`, or undefined while they are not there yet. */
  months: CashFlowMonth[] | undefined
}

export function CashFlowGraph({ view, onView, lines, ...shown }: Props) {
  return (
    <>
      {/* Of one height, so that nothing below moves when the graph changes. */}
      <div className={styles.view}>
        {view === 'flow' ? <InAndOut total={shown.total} /> : view === 'month' ? <ByMonth {...shown} /> : <Breakdown lines={lines} />}
      </div>
      {/* One name, and a dot for each graph: a tap goes to the next. */}
      <button type="button" className={styles.switch} title="Next graph" onClick={() => onView(nextView(view))}>
        {NAMES[view]}
        <span aria-hidden="true">
          {GRAPH_VIEWS.map((one) => (
            <i key={one} className={one === view ? styles.on : undefined} />
          ))}
        </span>
      </button>
    </>
  )
}

/** The colours of the slices, the largest first. There are no more slices than these; the last is the rest. */
const COLOURS = [styles.slice0, styles.slice1, styles.slice2, styles.slice3]
const SLICES = COLOURS.length

/** The spending by category as a ring, the largest first, with the share of each. */
function Breakdown({ lines }: { lines: CashFlowLine[] }) {
  const spending = lines.filter((line) => line.kind === 'spending')
  const spent = [...new Set(spending.map((line) => line.category))]
    .map((category) => ({
      name: category === 'Uncategorized' ? 'No category' : category,
      amount: negate(addAmounts('0.00', ...spending.filter((line) => line.category === category).map((line) => line.money.amount))),
    }))
    // A category that got more back than it cost has no slice.
    .filter((one) => signOf(one.amount) > 0)
    .sort((a, b) => signOf(subtract(b.amount, a.amount)))
  if (!spent.length) return <p className={styles.compared}>No spending</p>

  const rest = spent.slice(SLICES - 1)
  const parts =
    spent.length > SLICES
      ? [...spent.slice(0, SLICES - 1), { name: 'Other', amount: addAmounts(...rest.map((one) => one.amount)) }]
      : spent
  const all = addAmounts(...spent.map((one) => one.amount))
  const shares = parts.map((one) => percentOf(one.amount, all))
  return (
    <div className={styles.pie}>
      <svg viewBox="0 0 100 100" role="img" aria-label="Spending by category">
        {parts.map((_, i) => {
          const before = shares.slice(0, i).reduce((sum, share) => sum + share, 0)
          // A slice ends a little early, so that two of them do not run into each other.
          const length = Math.max(shares[i]! - 1, 0.5)
          return (
            <circle
              key={i}
              className={COLOURS[i]}
              cx="50"
              cy="50"
              r="36"
              pathLength="100"
              strokeDasharray={`${length} ${100 - length}`}
              strokeDashoffset={-before}
            />
          )
        })}
      </svg>
      <ul>
        {parts.map((one, i) => (
          <li key={i}>
            <i className={COLOURS[i]} aria-hidden="true" />
            <span>{one.name}</span>
            <b>{shares[i]}%</b>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** How many percent of `whole` a bar of `amount` is. Nothing below zero is drawn. */
const share = (amount: string, whole: string) => Math.max(0, Math.min(percentOf(amount, whole), 100))

function InAndOut({ total: { income, spending, currency } }: { total: CashFlowTotal }) {
  const out = negate(spending)
  const most = larger(income, out)
  return (
    <dl className={styles.flow}>
      {(
        [
          ['In', income, income, styles.in],
          // What went out is shown with its minus; the bar is as long as the amount is large.
          ['Out', spending, out, styles.out],
        ] as const
      ).map(([label, shown, amount, colour]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            <Money once money={{ amount: shown, currency }} />
            <i className={colour} style={{ width: `${share(amount, most)}%` }} aria-hidden="true" />
          </dd>
        </div>
      ))}
    </dl>
  )
}

/** Without the code, which the header names, and with its sign. */
function signed(amount: string, currency: Currency) {
  const [sign, , number] = splitMoney({ amount, currency }, { signed: true })
  return sign + number
}

/** What was kept in one currency in a month, "0.00" without anything. */
export const keptOf = (months: CashFlowMonth[], currency: Currency) => (month: string) =>
  months.find((known) => known.month === month && known.currency === currency)?.net ?? '0.00'

/**
 * What was kept in each month of a year: a bar above the line for more in than out, below it for
 * less. `month` is the one that stands out.
 */
export function KeptBars({
  currency,
  month,
  thisMonth,
  firstMonth,
  months,
}: {
  currency: Currency
  month: string
  thisMonth: string
  firstMonth: string
  months: CashFlowMonth[]
}) {
  const year = month.slice(0, 4)
  const all = monthsFrom(`${year}-01`, 12)
  const keptIn = keptOf(months, currency)
  const kept = all.map(keptIn)
  const high = kept.reduce(larger, '0')
  const low = negate(kept.map(negate).reduce(larger, '0'))
  const range = subtract(high, low)
  const zero = percentOf(high, range)
  const past = all.filter((one) => one >= firstMonth && one <= thisMonth)

  return (
    <>
      <div
        className={styles.bars}
        role="img"
        aria-label={`Kept in each month of ${year}, in ${currency}: ${past
          .map((one) => `${formatShortMonth(one)} ${signed(keptIn(one), currency)}`)
          .join(', ')}`}
      >
        {all.map((one, i) => {
          const height = percentOf(absolute(kept[i]!), range)
          const below = signOf(kept[i]!) < 0
          return (
            <span key={one} className={one === month ? styles.on : undefined}>
              <i
                className={below ? styles.below : undefined}
                style={{ top: `${below ? zero : zero - height}%`, height: `${height}%` }}
              />
            </span>
          )
        })}
        <b style={{ top: `${zero}%` }} />
      </div>
      <div className={styles.names} aria-hidden="true">
        {all.map((one) => (
          <span key={one} className={one === month ? styles.on : undefined}>
            {one === month ? formatShortMonth(one) : formatShortMonth(one).charAt(0)}
          </span>
        ))}
      </div>
    </>
  )
}

/** The bars of the year of `month`, with the step from the month before. */
function ByMonth({ total: { currency }, month, thisMonth, firstMonth, months }: Omit<Props, 'view' | 'onView' | 'lines'>) {
  if (!months) return <p className={styles.compared}>Loading…</p>
  return (
    <>
      <KeptBars currency={currency} month={month} thisMonth={thisMonth} firstMonth={firstMonth} months={months} />
      <p className={styles.compared}>
        <Compared month={month} firstMonth={firstMonth} keptIn={keptOf(months, currency)} currency={currency} />
        {month === thisMonth && ', so far'}
      </p>
    </>
  )
}

/** The step from the month before, within the year. */
function Compared({
  month,
  firstMonth,
  keptIn,
  currency,
}: {
  month: string
  firstMonth: string
  keptIn: (month: string) => string
  currency: Currency
}) {
  if (month.endsWith('-01')) return 'The first month of the year'
  const before = addMonths(month, -1)
  if (before < firstMonth) return 'The first month with data'
  const step = subtract(keptIn(month), keptIn(before))
  if (signOf(step) === 0) return `The same as in ${formatShortMonth(before)}`
  return (
    <>
      <Money once money={{ amount: absolute(step), currency }} /> {signOf(step) > 0 ? 'more' : 'less'} than in{' '}
      {formatShortMonth(before)}
    </>
  )
}
