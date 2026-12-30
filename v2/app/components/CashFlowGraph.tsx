import { addMonths, formatShortMonth, monthsFrom } from '../data/dates.ts'
import { barPlaces } from '../data/graph-scale.ts'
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
import { CashFlowYear } from './CashFlowYear.tsx'
import { Money } from './Money.tsx'
import { GraphSwitch, HeroMore } from './Page.tsx'
import { cutSaid, ScaleCut } from './ScaleCut.tsx'

/**
 * What is under the figure of Cash Flow: what came in and went out, what was kept month by month, or
 * the spending by category as a waffle.
 */
export const GRAPH_VIEWS = ['flow', 'month', 'waffle'] as const
export type GraphView = (typeof GRAPH_VIEWS)[number]

const NAMES: Record<GraphView, string> = { flow: 'In and Out', month: 'Monthly', waffle: 'Breakdown' }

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
      <div className={styles.switch}>
        <GraphSwitch views={GRAPH_VIEWS.map((one) => [one, NAMES[one]] as const)} view={view} onView={onView} />
      </div>
      {/* Under the graph while it fills the page. */}
      <HeroMore>
        {shown.months && (
          <CashFlowYear
            currency={shown.total.currency}
            month={shown.month}
            thisMonth={shown.thisMonth}
            firstMonth={shown.firstMonth}
            months={shown.months}
          />
        )}
        <Categories lines={lines} currency={shown.total.currency} />
      </HeroMore>
    </>
  )
}

/**
 * The categories of one kind with the sum of their lines, the largest first: the most spent, or the
 * most that came in. Spending that got more back than it cost comes last.
 */
export function categoriesOf(lines: CashFlowLine[], kind: CashFlowLine['kind']) {
  const of = lines.filter((line) => line.kind === kind)
  return [...new Set(of.map((line) => line.category))]
    .map((category) => ({
      name: category === 'Uncategorized' ? 'No category' : category,
      amount: addAmounts('0.00', ...of.filter((line) => line.category === category).map((line) => line.money.amount)),
    }))
    .sort((a, b) => signOf(subtract(a.amount, b.amount)) * (kind === 'spending' ? 1 : -1))
}

/** Every category of the month, under the graph while it fills the page. */
function Categories({ lines, currency }: { lines: CashFlowLine[]; currency: Currency }) {
  const spending = categoriesOf(lines, 'spending')
  const income = categoriesOf(lines, 'income')
  const spent = spending.filter((one) => signOf(one.amount) < 0)
  const all = negate(addAmounts('0.00', ...spent.map((one) => one.amount)))
  return (
    <div className={styles.categories}>
      <h3>Spending</h3>
      {spending.length ? (
        <ul>
          {spending.map((one, i) => (
            <li key={one.name}>
              <i className={COLOURS[Math.min(i, SLICES - 1)]} aria-hidden="true" />
              <span>{one.name}</span>
              <b>
                <Money once money={{ amount: one.amount, currency }} />
              </b>
              <small>{signOf(one.amount) < 0 && `${percentOf(negate(one.amount), all)}%`}</small>
            </li>
          ))}
        </ul>
      ) : (
        <p>No spending</p>
      )}
      <h3>Income</h3>
      {income.length ? (
        <ul>
          {income.map((one) => (
            <li key={one.name}>
              <span>{one.name}</span>
              <b>
                <Money once money={{ amount: one.amount, currency }} />
              </b>
            </li>
          ))}
        </ul>
      ) : (
        <p>No income</p>
      )}
    </div>
  )
}

/** The colours of the categories, the largest first. There are no more parts than these; the last is the rest. */
const COLOURS = [styles.slice0, styles.slice1, styles.slice2, styles.slice3]
const SLICES = COLOURS.length

/** The spending by category as a hundred squares, the largest first, with the share of each. */
function Breakdown({ lines }: { lines: CashFlowLine[] }) {
  const spent = categoriesOf(lines, 'spending')
    .map((one) => ({ ...one, amount: negate(one.amount) }))
    // A category that got more back than it cost has no squares.
    .filter((one) => signOf(one.amount) > 0)
  if (!spent.length) return <p className={styles.compared}>No spending</p>

  const rest = spent.slice(SLICES - 1)
  const parts =
    spent.length > SLICES
      ? [...spent.slice(0, SLICES - 1), { name: 'Other', amount: addAmounts(...rest.map((one) => one.amount)) }]
      : spent
  const all = addAmounts(...spent.map((one) => one.amount))
  const shares = parts.map((one) => percentOf(one.amount, all))
  // A square for each percent. Every part has at least one, and the largest takes what rounding left over.
  const squares = shares.map((one) => Math.max(one, 1))
  squares[0]! += 100 - squares.reduce((sum, one) => sum + one, 0)
  return (
    <div className={styles.waffle}>
      <div className={styles.squares} role="img" aria-label="Spending by category">
        {squares.flatMap((count, i) => Array.from({ length: count }, (_, n) => <i key={`${i}-${n}`} className={COLOURS[i]} />))}
      </div>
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
  const past = all.filter((one) => one >= firstMonth && one <= thisMonth)
  // Only the months that there are: with all of them above zero, the bars rise from a cut base.
  const places = barPlaces(past.map(keptIn))
  const from = { amount: places.low, currency }

  return (
    <>
      <div
        className={styles.bars}
        role="img"
        aria-label={`Kept in each month of ${year}, in ${currency}: ${past
          .map((one) => `${formatShortMonth(one)} ${signed(keptIn(one), currency)}`)
          .join(', ')}${places.cut ? `; ${cutSaid(from)}` : ''}`}
        data-cut={places.cut || undefined}
      >
        {all.map((one) => {
          const { top, height, below } = past.includes(one) ? places.bar(keptIn(one)) : { top: 0, height: 0, below: false }
          return (
            <span key={one} className={one === month ? styles.on : undefined} data-month={one}>
              <i className={below ? styles.below : undefined} style={{ top: `${top}%`, height: `${height}%` }} />
            </span>
          )
        })}
        {places.cut ? <ScaleCut from={from} /> : <b data-zero style={{ top: `${places.zero}%` }} />}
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
