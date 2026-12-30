import { formatShortMonth, monthsFrom } from '../data/dates.ts'
import { larger, negate, subtract } from '../data/money.ts'
import type { CurrencySummary } from '../data/types.ts'
import { AmountRows, KeyFigures, Section } from './GraphPage.tsx'

/** A balance and when it stood: "at the start of the year", "at the end of Mar" or "now". */
export interface BalanceMark {
  amount: string
  when: string
}

export interface BalanceFigures {
  /** What there was when the year began, and what there is now. */
  start: string
  end: string
  change: string
  /** Of the start of the year and the end of each month. Of equal ones, the earliest. */
  high: BalanceMark
  low: BalanceMark
  /** The end of each month, with the change from the month before, from January. */
  months: { month: string; balance: string; change: string }[]
}

/** The numbers behind the line of the balance, for the year of `month`, which is this one. */
export function balanceFigures(cash: CurrencySummary['cash'], month: string): BalanceFigures {
  const names = monthsFrom(`${month.slice(0, 4)}-01`, cash.months.length)
  const months = cash.months.map((balance, i) => ({
    month: names[i]!,
    balance,
    change: subtract(balance, cash.months[i - 1] ?? cash.before),
  }))
  const marks: BalanceMark[] = [
    { amount: cash.before, when: 'at the start of the year' },
    ...months.map((one, i) => ({
      amount: one.balance,
      when: i === months.length - 1 ? 'now' : `at the end of ${formatShortMonth(one.month)}`,
    })),
  ]
  const end = cash.months.at(-1) ?? cash.before
  return {
    start: cash.before,
    end,
    change: subtract(end, cash.before),
    high: marks.reduce((high, mark) => (larger(high.amount, mark.amount) === high.amount ? high : mark)),
    low: marks.reduce((low, mark) => (larger(mark.amount, low.amount) === mark.amount ? low : mark)),
    months,
  }
}

/**
 * Under the graph on the full page: where the balance stood this year, what came in and went out this
 * month, and the end of each month with its change. For all accounts, once for each currency.
 */
export function AccountMore({
  lines,
  month,
  oneAccount,
}: {
  lines: CurrencySummary[]
  /** "YYYY-MM". */
  month: string
  oneAccount: boolean
}) {
  const name = formatShortMonth(month)
  return (
    <>
      {lines.map((line) => {
        const { currency } = line
        const figures = balanceFigures(line.cash, month)
        const of = (amount: string) => ({ amount, currency })
        // Several currencies each say which one they are.
        const titled = (title: string) => (lines.length > 1 ? `${title}, ${currency}` : title)
        return (
          <div key={currency} data-currency-more={currency}>
            <Section title={titled(`Balance in ${month.slice(0, 4)}`)}>
              <KeyFigures
                figures={[
                  { label: 'Start of year', money: of(figures.start) },
                  { label: 'Now', money: of(figures.end) },
                  { label: 'Change', money: of(figures.change) },
                ]}
              />
              <KeyFigures
                figures={[
                  { label: `Highest, ${figures.high.when}`, money: of(figures.high.amount) },
                  { label: `Lowest, ${figures.low.when}`, money: of(figures.low.amount) },
                ]}
              />
            </Section>
            <Section title={titled(oneAccount ? `In and out in ${name}` : `In and out in ${name}, without transfers`)}>
              <KeyFigures
                figures={[
                  { label: 'In', money: of(line.in) },
                  // What went out carries a minus.
                  { label: 'Out', money: of(negate(line.out)) },
                  { label: 'Net', money: of(subtract(line.in, line.out)) },
                ]}
              />
            </Section>
            <Section title={titled('End of each month')}>
              <AmountRows
                columns={['Balance', 'Change']}
                rows={figures.months.map((one) => ({
                  label: formatShortMonth(one.month),
                  amounts: [of(one.balance), of(one.change)],
                  on: one.month === month,
                }))}
              />
            </Section>
          </div>
        )
      })}
    </>
  )
}
