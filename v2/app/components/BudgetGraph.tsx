import { useState, type PointerEvent } from 'react'
import { budgetOfMonth, daysLeft, leftPerDay, paceShare } from '../data/budget-figures.ts'
import { graphScale, placeOn } from '../data/graph-scale.ts'
import { daysBetween, formatMonth, formatMonthName, formatShortMonth, monthEnd } from '../data/dates.ts'
import {
  absolute,
  addAmounts,
  formatMoney,
  larger,
  negate,
  percentOf,
  signOf,
  subtract,
  type Currency,
} from '../data/money.ts'
import type { BudgetLine, BudgetMonth, Period } from '../data/types.ts'
import styles from './BudgetGraph.module.css'
import { AmountRows, KeyFigures, Section } from './GraphPage.tsx'
import { Money } from './Money.tsx'
import { Dots, GraphSwitch, HeroMore } from './Page.tsx'
import { cutSaid, ScaleCut } from './ScaleCut.tsx'

/** What the graph under the figure of Budgets shows. */
export type BudgetView = 'used' | 'months'

/** How long or high something is drawn, in percent of the largest. */
const size = (amount: string, largest: string) => Math.min(Math.max(percentOf(amount, largest), 0), 100)

/** What was used of the budgets until today: two bars. */
function UsedSoFar({ lines, currency, today }: { lines: BudgetLine[]; currency: Currency; today: string }) {
  const used = addAmounts('0.00', ...lines.map((line) => line.used))
  const planned = addAmounts('0.00', ...lines.map((line) => line.budgetToDate))
  const largest = larger(used, planned)
  const days = daysBetween(today, monthEnd(today.slice(0, 7))) - 1

  return (
    <>
      <div className={styles.flow}>
        {[
          ['Used', used, styles.usedBar],
          ['Budget', planned, styles.plannedBar],
        ].map(([label, amount, bar]) => (
          <p key={label}>
            <span>{label}</span>
            <span>
              {/* What was used is money out: it carries a minus. The bar keeps the amount as it is. */}
              <Money
                money={{ amount: label === 'Used' && signOf(amount!) > 0 ? negate(amount!) : amount!, currency }}
              />
            </span>
            <i className={bar} style={{ width: `${size(amount!, largest)}%` }} aria-hidden="true" />
          </p>
        ))}
      </div>
      <p className={styles.under}>
        {days === 0 ? 'The last day of the month' : `${days} ${days === 1 ? 'day' : 'days'} to go`}. Yearly budgets count
        from January.
      </p>
    </>
  )
}

/**
 * What was spent in each month as a bar, and the budgets as one line across the months. For the months
 * before budgets were kept, the line is dashed and stands for today's budget: such a month is never
 * called over.
 */
function Months({ months, todays, currency }: { months: BudgetMonth[]; todays: string; currency: Currency }) {
  const last = months.length - 1
  const [chosen, setChosen] = useState(last)
  const at = Math.min(chosen, last)
  const bars = months.map(({ month, spent, budget }) => ({
    month,
    spent,
    kept: budget !== null,
    planned: budget ?? todays,
    over: budget !== null && signOf(subtract(spent, budget)) > 0,
  }))
  // Zoomed in on the months: only as far as what was spent and planned goes. With a month in which
  // nothing was spent, and with amounts that are all the same, the scale starts at zero.
  const zoomed = graphScale(bars.flatMap((one) => [one.spent, one.planned]))
  const scale = zoomed.high === zoomed.low ? { low: '0', high: zoomed.high, cut: false } : zoomed
  const from = { amount: scale.low, currency }
  const place = (amount: string) => Math.min(Math.max(placeOn(scale, amount), 0), 100)
  const bar = bars[at]!
  const unknown = bars.some((one) => !one.kept)
  const over = bars.filter((one) => one.over).map((one) => formatMonth(one.month))

  // The line goes through the middle of each month. Dashed up to the first month with a budget of its own.
  const point = (one: (typeof bars)[number], i: number) => `${i + 0.5},${100 - place(one.planned)}`
  const first = bars.findIndex((one) => one.kept)
  const guessed = (first < 0 ? bars : bars.slice(0, first + 1)).map(point).join(' ')
  const kept = first < 0 ? '' : bars.slice(first).map((one, i) => point(one, first + i)).join(' ')

  const show = (amount: string) => formatMoney({ amount, currency })
  const difference = subtract(bar.spent, bar.planned)
  const said = `${formatMonth(bar.month)}${at === last ? ' so far' : ''}: ${show(signOf(bar.spent) > 0 ? negate(bar.spent) : bar.spent)} spent, ${
    bar.kept
      ? `${show(bar.planned)} budget, ${
          signOf(difference) === 0 ? 'exactly used' : `${show(absolute(difference))} ${signOf(difference) > 0 ? 'over' : 'under'}`
        }`
      : `the budget of then is not known, today’s budget is ${show(bar.planned)}`
  }`

  function read(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    if (!box.width) return
    const under = Math.floor(((event.clientX - box.left) / box.width) * months.length)
    setChosen(Math.min(Math.max(under, 0), last))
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
        aria-label={`Spent against budget, choose a month. Over the budget in ${over.join(' and ') || 'no month'}${scale.cut ? `; ${cutSaid(from)}` : ''}`}
        aria-valuetext={said}
        onChange={(event) => setChosen(Number(event.target.value))}
      />
      <div aria-hidden="true">
        <div className={styles.bars} data-cut={scale.cut || undefined}>
          {bars.map((one, i) => (
            <span key={one.month} className={i === at ? styles.on : undefined} data-month={one.month}>
              <i style={{ height: `${place(one.spent)}%` }} />
              {one.over && <u style={{ bottom: `${place(one.spent)}%` }} />}
            </span>
          ))}
          <svg viewBox={`0 0 ${bars.length} 100`} preserveAspectRatio="none">
            <polyline className={styles.halo} points={bars.map(point).join(' ')} />
            {first !== 0 && <polyline className={styles.guess} points={guessed} data-budget="guessed" />}
            {kept && <polyline points={kept} data-budget="kept" />}
          </svg>
          {scale.cut && <ScaleCut from={from} />}
        </div>
        <div className={styles.letters}>
          {bars.map((one, i) => (
            <span key={one.month} className={i === at ? styles.on : undefined}>
              {i === at ? formatShortMonth(one.month) : formatShortMonth(one.month).slice(0, 1)}
            </span>
          ))}
        </div>
        {/* Those of the other months are there unseen, so that the longest of them makes the room. */}
        <div className={styles.readings}>
          {bars.map((one, i) => (
            <p key={one.month} className={i === at ? styles.under : `${styles.under} ${styles.away}`}>
              <b>
                {formatShortMonth(one.month)}
                {i === last && ' so far'}
                {one.over && ', over'}
              </b>
              <span>
                <i className={styles.barKey} />
                <Money money={{ amount: signOf(one.spent) > 0 ? negate(one.spent) : one.spent, currency }} /> spent
              </span>
              <span>
                <i className={one.kept ? styles.lineKey : styles.guessKey} />
                <Money money={{ amount: one.planned, currency }} /> {one.kept ? 'budget' : 'today’s budget'}
              </span>
            </p>
          ))}
        </div>
        {unknown && (
          <p className={styles.under}>
            <span>
              <i className={styles.guessKey} />
              Dashed: today’s budget, not that of then.
            </span>
          </p>
        )}
      </div>
    </div>
  )
}

/** Money out carries a minus. */
const out = (amount: string) => (signOf(amount) > 0 ? negate(amount) : amount)

/**
 * One budget as a bar: what was spent against the budget to date, and a mark where spending would
 * stand today on an even pace. What went over the budget is hatched, beyond the end of the budget.
 */
function BudgetBar({ line, pace }: { line: BudgetLine; pace: number }) {
  const largest = larger(line.used, line.budgetToDate)
  const end = size(line.budgetToDate, largest)
  const used = size(line.used, largest)
  const over = signOf(line.remaining) < 0
  return (
    <div
      className={styles.bar}
      data-budget-bar={line.item}
      data-over={over || undefined}
      role="img"
      aria-label={`${percentOf(line.used, line.budgetToDate)}% used, ${Math.round(pace)}% on an even pace`}
    >
      <i className={styles.track} style={{ width: `${end}%` }} />
      <i className={styles.spent} style={{ width: `${Math.min(used, end)}%` }} />
      {over && <i className={styles.excess} style={{ left: `${end}%`, width: `${used - end}%` }} />}
      {/* Nothing budgeted to date: no bar to mark a pace on. */}
      {signOf(line.budgetToDate) !== 0 && <b data-pace style={{ left: `${(pace * end) / 100}%` }} />}
    </div>
  )
}

/**
 * Under the graph on the full page: the figures of the month, every budget as a bar with its amounts,
 * those over their budget first, and the last months as numbers side by side.
 */
export function BudgetDetails({
  currency,
  lines,
  months,
  today,
}: Pick<Props, 'currency' | 'lines' | 'months' | 'today'>) {
  const month = today.slice(0, 7)
  const of = (amount: string) => ({ amount, currency })
  const used = addAmounts('0.00', ...lines.map((line) => line.used))
  const planned = addAmounts('0.00', ...lines.map((line) => line.budgetToDate))
  const left = subtract(planned, used)
  const days = daysLeft(today)
  const perDay = leftPerDay(left, today, currency)
  const isOver = (line: BudgetLine) => signOf(line.remaining) < 0
  const share = (line: BudgetLine) => percentOf(line.used, line.budgetToDate)
  // Those over their budget first, the furthest over on top. Then the ones that have used the most.
  const sorted = [
    ...lines.filter(isOver).sort((a, b) => signOf(subtract(a.remaining, b.remaining))),
    ...lines.filter((line) => !isOver(line)).sort((a, b) => share(b) - share(a)),
  ]
  const yearly = lines.some((line) => line.period === 'yearly')

  return (
    <>
      <Section title={formatMonthName(month)}>
        <KeyFigures
          figures={[
            { label: 'Budgeted', money: of(planned) },
            { label: 'Spent', money: of(out(used)) },
            { label: signOf(left) < 0 ? 'Over' : 'Left', money: of(left) },
          ]}
        />
        <p className={styles.days} data-days-left>
          {days === 0 ? 'The last day of the month' : `${days} ${days === 1 ? 'day' : 'days'} to go`}
          {perDay && (
            <>
              : <Money money={of(perDay)} /> left per day
            </>
          )}
        </p>
      </Section>
      <Section title="Each budget">
        <table className={styles.budgets}>
          <thead>
            <tr>
              <td />
              <th scope="col">Spent</th>
              <th scope="col">Budget</th>
              <th scope="col">Left</th>
            </tr>
          </thead>
          {sorted.map((line) => (
            <tbody key={line.id}>
              <tr>
                <th scope="row">
                  {line.item}
                  {isOver(line) && <em> over</em>}
                </th>
                <td>
                  <Money money={of(out(line.used))} />
                </td>
                <td>
                  <Money money={of(line.budgetToDate)} />
                </td>
                <td>
                  <Money money={of(line.remaining)} />
                </td>
              </tr>
              <tr>
                <td colSpan={4}>
                  <BudgetBar line={line} pace={paceShare(line.period, today)} />
                </td>
              </tr>
            </tbody>
          ))}
        </table>
        <p className={styles.days}>
          <span>
            <i className={styles.paceKey} />
            Where an even pace stands today.
          </span>
          {yearly && <span>Yearly budgets count from January.</span>}
        </p>
      </Section>
      {months && (
        <Section title="Month by month">
          <AmountRows
            columns={['Spent', 'Budget', 'Left']}
            rows={[...months].reverse().map(({ month: each, spent, budget }) => ({
              label: formatMonth(each),
              on: each === month,
              // Without the budget of then, only what was spent is known.
              amounts: [of(out(spent)), ...(budget === null ? [] : [of(budget), of(subtract(budget, spent))])],
            }))}
          />
        </Section>
      )}
    </>
  )
}

/** For the view that is not shown: it only keeps its room, for nobody to see, hear or reach. */
const away = (isAway: boolean) =>
  isAway ? { className: styles.away, inert: true, 'aria-hidden': true as const } : {}

interface Props {
  view: BudgetView
  onView: (view: BudgetView) => void
  currency: Currency
  currencies: Currency[]
  /** All budgets for spending in this currency, whatever the list is filtered by. */
  lines: BudgetLine[]
  /** Spent and planned in each of the last months, oldest first. Not there while loading. */
  months: BudgetMonth[] | undefined
  failed: boolean
  onRetry: () => void
  today: string
}

/** The graph under the figure of Budgets, with the name and the dots that switch it. */
export function BudgetGraph({ view, onView, currency, currencies, lines, months, failed, onRetry, today }: Props) {
  const total = (period: Period) =>
    addAmounts('0', ...lines.filter((line) => line.period === period).map((line) => line.budget))
  const todays = budgetOfMonth({ monthly: total('monthly'), yearly: total('yearly') }, currency)
  const names: [BudgetView, string][] = [
    ['used', 'Used so far'],
    ['months', 'Monthly'],
  ]

  return (
    <>
      <div className={styles.view}>
        <div {...away(view !== 'used')}>
          <UsedSoFar lines={lines} currency={currency} today={today} />
        </div>
        <div {...away(view !== 'months')}>
          {months ? (
            // Each currency, and each time the graph comes back, starts again at the current month.
            <Months key={`${currency} ${view}`} months={months} todays={todays} currency={currency} />
          ) : failed ? (
            <p className={styles.state} role="alert">
              The months could not be loaded.{' '}
              <button type="button" onClick={onRetry}>
                Try again
              </button>
            </p>
          ) : (
            <p className={styles.state}>Loading…</p>
          )}
        </div>
      </div>
      <div className={styles.names} role="group" aria-label="Graph">
        <GraphSwitch views={names} view={view} onView={onView} />
        <span className={styles.end}>
          {currencies.length > 1 ? (
            <Dots all={currencies} current={currency} />
          ) : (
            <span aria-hidden="true">Tap to switch</span>
          )}
        </span>
      </div>
      <HeroMore>
        <BudgetDetails currency={currency} lines={lines} months={months} today={today} />
      </HeroMore>
    </>
  )
}
