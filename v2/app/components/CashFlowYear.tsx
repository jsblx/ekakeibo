import { formatShortMonth, monthsFrom } from '../data/dates.ts'
import {
  addAmounts,
  decimalsOf,
  formatPercent,
  percentText,
  scaleAmount,
  signOf,
  subtract,
  type Currency,
} from '../data/money.ts'
import type { CashFlowMonth } from '../data/types.ts'
import styles from './CashFlowGraph.module.css'
import { AmountRows, KeyFigures, MiniBars, Section } from './GraphPage.tsx'

/** One month of the year: what came in, what went out with its minus, what was kept, and what was kept since January. */
export interface YearMonth {
  month: string
  income: string
  spending: string
  net: string
  running: string
}

/**
 * The months of the year of `month` in one currency, from the first with data to the one of today,
 * each with what was kept in the year up to it. A month without anything has zeros.
 */
export function yearMonths(
  months: CashFlowMonth[],
  currency: Currency,
  month: string,
  firstMonth: string,
  thisMonth: string,
): YearMonth[] {
  const rows: YearMonth[] = []
  for (const one of monthsFrom(`${month.slice(0, 4)}-01`, 12)) {
    if (one < firstMonth || one > thisMonth) continue
    const { income = '0.00', spending = '0.00', net = '0.00' } =
      months.find((known) => known.month === one && known.currency === currency) ?? {}
    rows.push({ month: one, income, spending, net, running: addAmounts(rows.at(-1)?.running ?? '0.00', net) })
  }
  return rows
}

/** The average month of these, rounded to the decimals of the currency. */
export function averageMonth(rows: YearMonth[], currency: Currency) {
  const mean = (key: 'income' | 'spending' | 'net') =>
    rows.length
      ? scaleAmount(addAmounts('0.00', ...rows.map((row) => row[key])), 1, rows.length, decimalsOf(currency))
      : '0.00'
  return { income: mean('income'), spending: mean('spending'), net: mean('net') }
}

/** How many percent of what came in was kept, like "33.5". Null where nothing came in. */
export const savingsRate = (net: string, income: string) => (signOf(income) > 0 ? percentText(net, income) : null)

/**
 * The year of the month that Cash Flow shows, on the full page: what was kept, what came in and what
 * went out as three graphs, the month against the average month so far, and every month in numbers.
 */
export function CashFlowYear({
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
  const rows = yearMonths(months, currency, month, firstMonth, thisMonth)
  const shown = rows.find((row) => row.month === month)
  // The year so far, as it stood in the month that is shown.
  const soFar = rows.filter((row) => row.month <= month)
  const average = averageMonth(soFar, currency)
  const name = formatShortMonth(month)
  const span = soFar.length > 1 ? `${formatShortMonth(soFar[0]!.month)} to ${name}` : name
  const money = (amount: string) => ({ amount, currency })
  // Every month of the year has its place, also those that are still to come.
  const series = (key: 'income' | 'spending' | 'net') =>
    monthsFrom(`${year}-01`, 12).map((one) => ({
      month: one,
      amount: rows.find((row) => row.month === one)?.[key] ?? '0.00',
    }))

  return (
    <>
      <Section title={`${year}, month by month`}>
        <MiniBars title="Kept" currency={currency} months={series('net')} month={month} />
        <MiniBars title="Income" currency={currency} months={series('income')} month={month} />
        <MiniBars title="Spending" currency={currency} months={series('spending')} month={month} out />
      </Section>
      {shown && (
        <Section title={`${name} against the average month, ${span}${month === thisMonth ? ', so far' : ''}`}>
          <AmountRows
            columns={[name, 'Average', 'Difference']}
            rows={(
              [
                ['In', 'income'],
                ['Out', 'spending'],
                ['Kept', 'net'],
              ] as const
            ).map(([label, key]) => ({
              label,
              amounts: [shown[key], average[key], subtract(shown[key], average[key])].map(money),
            }))}
          />
          <div className={styles.rates}>
            <KeyFigures
              figures={[
                { label: `Savings rate, ${name}`, text: formatPercent(savingsRate(shown.net, shown.income)) },
                {
                  label: `Savings rate, ${span}`,
                  text: formatPercent(savingsRate(shown.running, addAmounts('0.00', ...soFar.map((row) => row.income)))),
                },
              ]}
            />
          </div>
        </Section>
      )}
      <Section title="Every month">
        <AmountRows
          columns={['In', 'Out', 'Kept', 'Kept so far']}
          rows={rows.map((row) => ({
            label: formatShortMonth(row.month),
            on: row.month === month,
            amounts: [row.income, row.spending, row.net, row.running].map(money),
          }))}
        />
      </Section>
    </>
  )
}
