import { useMemo } from 'react'
import { formatDay, formatMonth, formatShortMonth, monthsFrom, today } from '../data/dates.ts'
import { absolute, formatMoney, formatPercent, signOf } from '../data/money.ts'
import type {
  ForecastReport,
  MonthFigures,
  RatiosReport,
  ReportFrame,
  ReportLine,
  ReportName,
  Reports,
  TrendFigures,
  TrendReport,
  YearsReport,
} from '../data/report-types.ts'
import { DataList, toEntries, type Column } from './DataList.tsx'
import { kindAndCategory } from './headings.ts'
import { MatrixTable, type MatrixColumn, type MatrixRow } from './MatrixTable.tsx'
import { Money } from './Money.tsx'
import { Figure, Hero, type FigureData } from './Page.tsx'
import styles from './PagedList.module.css'

export interface ViewProps<Name extends ReportName> {
  report: Reports[Name] & ReportFrame
  currency: string
  /** Those the person has accounts in. The figure of the report is what chooses among them. */
  currencies: string[]
  onCurrency: (currency: string) => void
}

type Line<Report extends { lines: unknown[] }> = Report['lines'][number]

const nameOf = (line: ReportLine) => (line.ownerName ? `${line.item} (${line.ownerName})` : line.item)
const itemColumn = <T extends ReportLine>(): Column<T> => ({
  header: 'Item',
  width: 'minmax(0, 1fr)',
  phone: 'title',
  cell: nameOf,
})
const NOTHING = 'No transactions in this time.'

/** The answer of a report, above its table. */
function Answer({
  figure,
  currencies,
  onCurrency,
}: {
  figure: FigureData
  currencies: string[]
  onCurrency: (currency: string) => void
}) {
  return (
    <Hero>
      <Figure figures={[figure]} currencies={currencies} onCurrency={onCurrency} />
    </Hero>
  )
}

/** An amount in a row: the report is in one currency, which its header says. */
const once = (amount: string, currency: string, signed = false) => (
  <Money once money={{ amount, currency }} signed={signed} />
)

function moneyIn(currency: string) {
  return {
    money: (amount: string) => formatMoney({ amount, currency }),
    signed: (amount: string) => formatMoney({ amount, currency }, { signed: true }),
  }
}

export function MonthlyView({ report, currency, currencies, onCurrency }: ViewProps<'monthly'>) {
  const { signed, money } = moneyIn(currency)
  // In December every month has figures, but the year is not over.
  const isDone = report.year < Number(today().slice(0, 4))
  const columns = useMemo((): MatrixColumn[] => {
    const months = monthsFrom(`${report.year}-01`, 12)
    return [
      { key: 'year', label: isDone ? 'Whole year' : 'Year to date', isSum: true },
      { key: 'average', label: 'Monthly average', isSum: true },
      ...months.flatMap((month, i): MatrixColumn[] => [
        { key: month, label: formatShortMonth(month) },
        ...(i % 3 === 2 ? [{ key: `q${i}`, label: `Q${(i + 1) / 3}`, isSum: true }] : []),
      ]),
    ]
  }, [report.year, isDone])

  const rows = useMemo((): MatrixRow[] => {
    const cell = (amount: string | null) => (amount === null ? '–' : formatMoney({ amount, currency }, { signed: true }))
    const byMonth = ({ months, quarters }: Pick<MonthFigures, 'months' | 'quarters'>) =>
      months.flatMap((amount, i) => [cell(amount), ...(i % 3 === 2 ? [cell(quarters[(i - 2) / 3]!)] : [])])
    const cells = (figures: MonthFigures) => [cell(figures.yearToDate), cell(figures.average), ...byMonth(figures)]
    const section = (kind: 'income' | 'spending', label: string): MatrixRow[] => [
      { key: kind, type: 'heading', label },
      ...report.lines
        .filter((line) => line.kind === kind)
        .map((line): MatrixRow => ({
          key: line.id,
          type: 'line',
          label: nameOf(line),
          detail: line.category,
          cells: cells(line),
        })),
      { key: `${kind} total`, type: 'total', label: `All ${kind}`, cells: cells(report[kind]) },
    ]
    return [
      ...section('income', 'Income'),
      ...section('spending', 'Spending'),
      { key: 'net', type: 'total', label: 'Net', cells: cells(report.net) },
      ...(report.transfers
        ? [
            {
              key: 'transfers',
              type: 'total',
              label: 'Transfers',
              detail: 'no spending or income',
              cells: cells(report.transfers),
            } as const,
          ]
        : []),
      {
        key: 'cash',
        type: 'total',
        label: 'Running cash',
        detail: 'at the end of each',
        cells: [cell(report.cash.now), '', ...byMonth(report.cash)],
      },
    ]
  }, [report, currency])

  return (
    <>
      <Answer
        currencies={currencies}
        onCurrency={onCurrency}
        figure={{
          money: { amount: absolute(report.net.yearToDate), currency },
          words: signOf(report.net.yearToDate) < 0 ? 'more out than in' : 'kept',
          lines: [
            ['Income', signed(report.income.yearToDate)],
            ['Spending', signed(report.spending.yearToDate)],
            [`Cash before ${report.year}`, money(report.cash.before)],
            [isDone ? `Cash after ${report.year}` : 'Cash now', money(report.cash.now)],
          ],
        }}
      />
      <p className={styles.count}>
        The average is over {report.averageOver} {report.averageOver === 1 ? 'month' : 'months'}
        {isDone ? '' : ', this one included'}. Scroll sideways for more months.
      </p>
      <MatrixTable label="Actual by month" columns={columns} rows={rows} />
    </>
  )
}

export function ForecastView({ report, currency, currencies, onCurrency }: ViewProps<'forecast'>) {
  const { money } = moneyIn(currency)
  const columns = useMemo((): Column<Line<ForecastReport>>[] => {
    const show = (amount: string) => once(amount, currency)
    return [
      itemColumn(),
      { header: 'So far', width: '140px', phone: 'hidden', end: true, cell: (line) => show(line.soFar) },
      { header: 'Still expected', width: '140px', phone: 'hidden', end: true, cell: (line) => show(line.rest) },
      { header: 'So far and still expected', width: '0', stackedOnly: true, phone: 'detail', cell: (line) => (
        <>
          {show(line.soFar)} so far
          <br />
          {show(line.rest)} expected
        </>
      ) },
      {
        header: 'Whole year',
        width: '150px',
        phone: 'value',
        end: true,
        cell: (line) => <strong className={styles.amount}>{show(line.forecast)}</strong>,
      },
      {
        header: 'Against the budget',
        width: '180px',
        phone: 'wide',
        end: true,
        cell: ({ budget, overBudget }) =>
          budget === null || overBudget === null ? (
            <span className={styles.small}>No budget</span>
          ) : (
            <span className={styles.small}>
              Budget {show(budget)}
              <br />
              {show(overBudget.replace('-', ''))}{' '}
              {signOf(overBudget) > 0 ? 'above it' : 'below it'}
            </span>
          ),
      },
    ]
  }, [currency])
  const entries = useMemo(() => toEntries(report.lines, { labelOf: kindAndCategory }), [report])

  return (
    <>
      <Answer
        currencies={currencies}
        onCurrency={onCurrency}
        figure={{
          money: { amount: report.cashAtYearEnd, currency },
          words: `at the end of ${report.year}`,
          lines: [
            ['Income', money(report.income.forecast)],
            ['Spending', money(report.spending.forecast)],
            ['Net', money(report.net.forecast)],
            ['Cash now', money(report.cashNow)],
            ...(report.transfersRest === undefined || signOf(report.transfersRest) === 0
              ? []
              : [['Transfers still expected', money(report.transfersRest)] as [string, string]]),
          ],
        }}
      />
      <p className={styles.count}>
        {report.basedOn
          ? `What ${report.year} comes to if the rest goes like the average of the last ${report.basedOn} complete ${report.basedOn === 1 ? 'month' : 'months'}.`
          : 'There is no complete month to go by yet, so nothing more is expected.'}
      </p>
      <DataList label="Forecast" columns={columns} entries={entries} emptyText={NOTHING} />
    </>
  )
}

export function YearsView({ report, currency, currencies, onCurrency }: ViewProps<'years'>) {
  const { money, signed } = moneyIn(currency)
  const { year } = report
  const columns = useMemo((): Column<Line<YearsReport>>[] => {
    const show = (amount: string) => once(amount, currency)
    return [
      itemColumn(),
      { header: `All of ${year - 1}`, width: '145px', phone: 'hidden', end: true, cell: (line) => show(line.wholeBefore) },
      { header: `${year - 1} to the same day`, width: '145px', phone: 'hidden', end: true, cell: (line) => show(line.before) },
      { header: `${year - 1}`, width: '0', stackedOnly: true, phone: 'detail', cell: (line) => (
        <>
          {show(line.before)} to the same day in {year - 1}
          <br />
          {show(line.wholeBefore)} in all of {year - 1}
        </>
      ) },
      { header: String(year), width: '145px', phone: 'hidden', end: true, cell: (line) => <strong>{show(line.now)}</strong> },
      {
        header: 'Change',
        width: '150px',
        phone: 'hidden',
        end: true,
        cell: (line) => (
          <>
            <span className={styles.amount}>{once(line.change, currency, true)}</span>
            <span className={styles.small}>{formatPercent(line.changePercent, { signed: true })}</span>
          </>
        ),
      },
      { header: `${year} and change`, width: '0', stackedOnly: true, phone: 'value', cell: (line) => (
        <>
          <strong className={styles.amount}>{show(line.now)}</strong>
          <span className={styles.small}>
            {once(line.change, currency, true)}
            <br />
            {formatPercent(line.changePercent, { signed: true })}
          </span>
        </>
      ) },
    ]
  }, [currency, year])
  const entries = useMemo(() => toEntries(report.lines, { labelOf: kindAndCategory }), [report])
  return (
    <>
      <Answer
        currencies={currencies}
        onCurrency={onCurrency}
        figure={{
          money: { amount: absolute(report.spending.change), currency },
          words: `${signOf(report.spending.change) < 0 ? 'less' : 'more'} spent than in ${year - 1}`,
          lines: (['income', 'spending', 'net'] as const).flatMap((key): [string, string][] => {
            const name = key === 'income' ? 'Income' : key === 'spending' ? 'Spending' : 'Net'
            const change = `${signed(report[key].change)} (${formatPercent(report[key].changePercent, { signed: true })})`
            return [
              [name, money(report[key].now)],
              [`${name} in ${year - 1}`, money(report[key].before)],
              [`${name}, change`, change],
            ]
          }),
        }}
      />
      <p className={styles.count}>
        Jan 1 to {formatDay(report.until)}, compared with Jan 1 to {formatDay(report.untilBefore)}.
      </p>
      <DataList label="Year on year" columns={columns} entries={entries} emptyText={NOTHING} />
    </>
  )
}

export function RatiosView({ report, currency, currencies, onCurrency }: ViewProps<'ratios'>) {
  const { money } = moneyIn(currency)
  const columns = useMemo(
    (): Column<Line<RatiosReport>>[] => [
      itemColumn(),
      { header: 'Of spending', width: '120px', phone: 'hidden', end: true, cell: (line) => formatPercent(line.ofSpending) },
      { header: 'Of income', width: '120px', phone: 'hidden', end: true, cell: (line) => formatPercent(line.ofIncome) },
      { header: 'Shares', width: '0', stackedOnly: true, phone: 'detail', cell: (line) => (
        <>
          {formatPercent(line.ofSpending)} of spending
          <br />
          {formatPercent(line.ofIncome)} of income
        </>
      ) },
      {
        header: 'Cost',
        width: '170px',
        phone: 'value',
        end: true,
        cell: (line) => <strong className={styles.amount}>{once(line.amount, currency)}</strong>,
      },
    ],
    [currency],
  )
  const entries = useMemo(
    () =>
      toEntries(report.lines, {
        labelOf: (line) => line.category,
        summaryOf: (category) => {
          const share = report.categories[category]
          return (
            share && (
              <span>
                {once(share.amount, currency)} · {formatPercent(share.ofSpending)} of spending ·{' '}
                {formatPercent(share.ofIncome)} of income
              </span>
            )
          )
        },
      }),
    [report, currency],
  )
  return (
    <>
      <Answer
        currencies={currencies}
        onCurrency={onCurrency}
        figure={{
          money: { amount: absolute(report.saved.amount), currency },
          words: signOf(report.saved.amount) < 0 ? 'more out than in' : 'kept',
          lines: [
            ['Income', money(report.income)],
            ['Spending', money(report.spending.amount)],
            ['Spent of income', formatPercent(report.spending.ofIncome)],
            ['Kept of income', formatPercent(report.saved.ofIncome)],
          ],
        }}
      />
      <p className={styles.count}>
        Jan 1 to {formatDay(report.until)}. The largest category is first.
      </p>
      <DataList label="Cost ratios" columns={columns} entries={entries} emptyText={NOTHING} />
    </>
  )
}

const DIRECTIONS = { up: '↑ Up', down: '↓ Down', steady: '→ Steady' }

export function TrendView({ report, currency, currencies, onCurrency }: ViewProps<'trend'>) {
  const { money } = moneyIn(currency)
  const columns = useMemo((): Column<Line<TrendReport>>[] => {
    const show = (amount: string) => once(amount, currency)
    return [
      itemColumn(),
      ...report.months.map((month, i): Column<Line<TrendReport>> => ({
        header: formatMonth(month),
        width: '125px',
        phone: 'hidden',
        end: true,
        cell: (line) => show(line.months[i]!),
      })),
      { header: 'The three months', width: '0', stackedOnly: true, phone: 'detail', cell: (line) => (
        <>
          {report.months.map((month, i) => (
            <span key={month} className={styles.line}>
              {formatShortMonth(month)} {show(line.months[i]!)}
            </span>
          ))}
        </>
      ) },
      {
        header: 'Average and trend',
        width: '170px',
        phone: 'value',
        end: true,
        cell: (line) => (
          <>
            <strong className={styles.amount}>{show(line.average)}</strong>
            <span className={styles.small}>{trendText(line)}</span>
          </>
        ),
      },
    ]
  }, [report, currency])
  const entries = useMemo(() => toEntries(report.lines, { labelOf: kindAndCategory }), [report])
  return (
    <>
      <Answer
        currencies={currencies}
        onCurrency={onCurrency}
        figure={{
          money: { amount: report.spending.average, currency },
          words: 'spent a month',
          lines: [
            ['Spending, trend', trendText(report.spending)],
            ['Income a month', money(report.income.average)],
            ['Income, trend', trendText(report.income)],
            ['Net a month', money(report.net.average)],
            ['Net, trend', trendText(report.net)],
          ],
        }}
      />
      <p className={styles.count}>
        The average of the last three complete months, compared with the three before them. Less than 5% is steady.
      </p>
      <DataList label="Three-month trend" columns={columns} entries={entries} emptyText={NOTHING} />
    </>
  )
}

function trendText({ direction, changePercent }: TrendFigures) {
  if (direction === null) return 'Nothing to compare'
  return changePercent === null || direction === 'steady'
    ? DIRECTIONS[direction]
    : `${DIRECTIONS[direction]} ${formatPercent(changePercent.replace('-', ''))}`
}

