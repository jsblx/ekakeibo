import type { ReactNode } from 'react'
import { formatShortMonth } from '../data/dates.ts'
import { absolute, larger, negate, percentOf, signOf, subtract, type Currency, type Money as Value } from '../data/money.ts'
import styles from './GraphPage.module.css'
import { Money } from './Money.tsx'

/**
 * The parts of a graph on the full page, under the small graph: the numbers behind it, and what it
 * has no room for. They stand in `HeroMore`, on the green of the figure.
 */

/** One part of the full page, under a short heading. */
export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={styles.section}>
      <h3>{title}</h3>
      {children}
    </section>
  )
}

/**
 * Rows of a name and one to three amounts, each with its symbol and, where money went out, its minus.
 * The amounts of a column end on one line, so their decimal points stand under each other. With a
 * fourth column the text is smaller, so that the names still fit beside them on a phone.
 */
export function AmountRows({
  columns,
  rows,
}: {
  /** What each column of amounts is, where there is more than one. */
  columns?: readonly string[]
  /** `on` marks the row of what the page shows, such as its month. */
  rows: readonly { label: string; amounts: readonly Value[]; on?: boolean }[]
}) {
  return (
    <table className={`${styles.rows} ${columns && columns.length > 3 ? styles.dense : ''}`}>
      {columns && (
        <thead>
          <tr>
            <td />
            {columns.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
      )}
      <tbody>
        {rows.map((row) => (
          <tr key={row.label} className={row.on ? styles.on : undefined}>
            <th scope="row">{row.label}</th>
            {row.amounts.map((money, i) => (
              <td key={i}>
                <Money money={money} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** Two to four figures side by side, each a small label over its amount, or over `text` where it is no amount. */
export function KeyFigures({ figures }: { figures: readonly { label: string; money?: Value; text?: string }[] }) {
  return (
    <dl className={styles.figures}>
      {figures.map((figure) => (
        <div key={figure.label}>
          <dt>{figure.label}</dt>
          <dd>
            {figure.money ? <Money money={figure.money} /> : figure.text}
          </dd>
        </div>
      ))}
    </dl>
  )
}

/**
 * One series month by month as small bars, with a scale of its own, so that several can stand under
 * each other and each still shows its shape. Bars of amounts below zero hang under a line. The month
 * that the page shows stands out, and its amount is written beside the name of the series.
 */
export function MiniBars({
  title,
  currency,
  months,
  month,
  out = false,
}: {
  title: string
  currency: Currency
  months: readonly { month: string; amount: string }[]
  /** The month that the page shows. */
  month: string
  /** The amounts are of what went out: the more, the higher the bar, and the amount keeps its minus. */
  out?: boolean
}) {
  const sizes = months.map((one) => ({ month: one.month, amount: out ? negate(one.amount) : one.amount }))
  const amounts = sizes.map((one) => one.amount)
  const high = amounts.reduce(larger, '0')
  const low = negate(amounts.map(negate).reduce(larger, '0'))
  const range = subtract(high, low)
  const zero = signOf(range) ? percentOf(high, range) : 100
  const shown = months.find((one) => one.month === month)
  return (
    <figure className={styles.mini}>
      <figcaption>
        <span>{title}</span>
        {shown && (
          <b>
            <Money money={{ amount: shown.amount, currency }} />
          </b>
        )}
      </figcaption>
      <div className={styles.bars} role="img" aria-label={`${title} in each month`}>
        {sizes.map((one) => {
          const height = percentOf(absolute(one.amount), range)
          const below = signOf(one.amount) < 0
          return (
            <span key={one.month} className={one.month === month ? styles.on : undefined} data-month={one.month}>
              <i
                className={below ? styles.below : undefined}
                style={{ top: `${below ? zero : zero - height}%`, height: `${height}%` }}
              />
            </span>
          )
        })}
        {signOf(low) < 0 && <b data-zero style={{ top: `${zero}%` }} />}
      </div>
      <div className={styles.names} aria-hidden="true">
        {months.map((one) => (
          <span key={one.month} className={one.month === month ? styles.on : undefined}>
            {one.month === month ? formatShortMonth(one.month) : formatShortMonth(one.month).charAt(0)}
          </span>
        ))}
      </div>
    </figure>
  )
}
