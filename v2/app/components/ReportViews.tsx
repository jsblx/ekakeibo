import { useMemo, type ReactNode } from 'react'
import { addMonths, formatDay, formatMonth, formatShortMonth, monthsFrom, today } from '../data/dates.ts'
import { absolute, formatPercent, negate, signOf, splitMoney, type Money as Value } from '../data/money.ts'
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
import { MonthList } from './MonthList.tsx'
import { Figure, Hero, HeroNote } from './Page.tsx'
import styles from './PagedList.module.css'
import { PhoneReportList } from './PhoneReportList.tsx'
import { comparesYears, forecastRows, inYear, isPast, nameOf, ratiosRows, shownOf, trendRows, yearsRows } from './reportRows.ts'
import reportStyles from './ReportViews.module.css'
import { useIsPhone } from './useIsPhone.ts'

export interface ViewProps<Name extends ReportName> {
  report: Reports[Name] & ReportFrame
  currency: string
  /** Those the person has accounts in. The figure of the report is what chooses among them. */
  currencies: string[]
  onCurrency: (currency: string) => void
}

type Line<Report extends { lines: unknown[] }> = Report['lines'][number]

const itemColumn = <T extends ReportLine>(): Column<T> => ({
  header: 'Item',
  width: 'minmax(0, 1fr)',
  phone: 'title',
  cell: nameOf,
})
const NOTHING = 'No transactions in this time.'

/** An amount in a row: the report is in one currency, which its header says. */
const once = (amount: string, currency: string, signed = false) => (
  <Money once money={{ amount, currency }} signed={signed} />
)

/** The answer of a report. The large figure, the small header and the totals after the rows are all made of it. */
export interface Headline {
  /** The large figure. Its currency is the one of the report. */
  money: Value
  /** Stands in place of the number, where the answer is a share and not an amount. */
  shown?: string
  words: string
  /** The one line under the figure. */
  about: string
  totals: Total[]
}

export type Total = { label: string } & ({ money: Value; signed?: boolean; note?: string } | { text: string })

type Head<Name extends ReportName> = (report: Reports[Name] & ReportFrame) => Headline

/** "Jan to Dec 28, 2026": what a report of one year counts. */
const span = (until: string) => `Jan to ${formatDay(until)}`

function totalsIn(currency: string) {
  return (label: string, amount: string, signed = false) => ({ label, money: { amount, currency }, signed })
}

const monthlyHeadline: Head<'monthly'> = ({ currency, year, income, spending, net, cash }) => {
  const total = totalsIn(currency)
  const past = isPast(year)
  return {
    money: { amount: absolute(net.yearToDate), currency },
    words:
      signOf(net.yearToDate) < 0
        ? `more out than in ${past ? `during ${year}` : 'this year'}`
        : `kept ${inYear(year)}`,
    // In December every month has figures, but the year is not over.
    about: span(past ? `${year}-12-31` : today()),
    totals: [
      total('Income', income.yearToDate, true),
      total('Spending', spending.yearToDate, true),
      total(`Cash before ${year}`, cash.before),
      total(past ? `Cash after ${year}` : 'Cash now', cash.now),
    ],
  }
}

const forecastHeadline: Head<'forecast'> = (report) => {
  const { currency, year, basedOn, transfersRest } = report
  const total = totalsIn(currency)
  return {
    money: { amount: report.cashAtYearEnd, currency },
    words: `at the end of ${year}`,
    about: basedOn
      ? `If the rest of the year goes like the last ${basedOn === 1 ? 'complete month' : `${basedOn} complete months`}`
      : 'There is no complete month to go by yet, so nothing more is expected',
    totals: [
      total('Income', report.income.forecast),
      total('Spending', negate(report.spending.forecast)),
      total('Net', report.net.forecast),
      total('Cash now', report.cashNow),
      ...(transfersRest === undefined || signOf(transfersRest) === 0
        ? []
        : [total('Transfers still expected', transfersRest)]),
    ],
  }
}

const yearsHeadline: Head<'years'> = (report) => {
  const { currency, year, until, untilBefore } = report
  const total = totalsIn(currency)
  const compares = comparesYears(report)
  const names = [
    ['income', 'Income'],
    ['spending', 'Spending'],
    ['net', 'Net'],
  ] as const
  const shown = (key: 'income' | 'spending' | 'net', amount: string) => (key === 'spending' ? negate(amount) : amount)
  const totals = names.flatMap(([key, name]): Total[] =>
    compares
      ? [
          total(name, shown(key, report[key].now)),
          total(`${name} in ${year - 1}`, shown(key, report[key].before)),
          { ...total(`${name}, change`, report[key].change, true), note: formatPercent(report[key].changePercent, { signed: true }) },
        ]
      : [total(name, shown(key, report[key].now))],
  )
  if (!compares) {
    return {
      money: { amount: negate(report.spending.now), currency },
      words: `spent ${inYear(year)}`,
      about: `${span(until)}. Nothing from ${year - 1} to compare with`,
      totals,
    }
  }
  return {
    money: { amount: absolute(report.spending.change), currency },
    words: `${signOf(report.spending.change) < 0 ? 'less' : 'more'} spent than in ${year - 1}`,
    about: `${span(until)}, compared with ${span(untilBefore)}`,
    totals,
  }
}

const ratiosHeadline: Head<'ratios'> = ({ currency, year, until, income, spending, saved }) => {
  const total = totalsIn(currency)
  const share = spending.ofIncome
  const percent = (label: string, value: string | null): Total[] =>
    value === null ? [] : [{ label, text: formatPercent(value) }]
  return {
    // Without income there is no share of it, so the answer is what was spent.
    ...(share === null
      ? { money: { amount: negate(spending.amount), currency }, words: `spent ${inYear(year)}, with no income` }
      : { money: { amount: spending.amount, currency }, shown: formatPercent(share), words: 'of income spent' }),
    about: span(until),
    totals: [
      total('Income', income),
      total('Spending', negate(spending.amount)),
      total(signOf(saved.amount) < 0 ? 'More out than in' : 'Kept', absolute(saved.amount)),
      ...percent('Kept of income', saved.ofIncome),
    ],
  }
}

const trendHeadline: Head<'trend'> = ({ currency, months, income, spending, net }) => {
  const total = totalsIn(currency)
  const range = (from: string) => `${formatShortMonth(from)} to ${formatShortMonth(addMonths(from, 2))}`
  const first = months[0]!
  const { direction, changePercent } = spending
  const change =
    direction === 'steady' || changePercent === null
      ? direction
      : `${direction} ${formatPercent(changePercent.replace('-', ''))}`
  return {
    money: { amount: negate(spending.average), currency },
    words: 'spent a month',
    about:
      direction === null
        ? `${range(first)}. Nothing older to compare with`
        : `${range(first)}, against ${range(addMonths(first, -3))}: ${change}`,
    totals: [
      { label: 'Spending, trend', text: trendText(spending) },
      total('Income a month', income.average),
      { label: 'Income, trend', text: trendText(income) },
      total('Net a month', net.average),
      { label: 'Net, trend', text: trendText(net) },
    ],
  }
}

export const HEADLINES: { [Name in ReportName]: Head<Name> } = {
  monthly: monthlyHeadline,
  forecast: forecastHeadline,
  years: yearsHeadline,
  ratios: ratiosHeadline,
  trend: trendHeadline,
}

/** The figure with its currency and words in one line, for the small header. */
export function shortHeadline({ money, shown, words }: Headline) {
  return `${shown ?? splitMoney(money).join('')} ${words}`
}

const totalValue = (total: Total) =>
  'text' in total ? (
    total.text
  ) : (
    <>
      <Money once money={total.money} signed={total.signed} />
      {total.note && ` (${total.note})`}
    </>
  )

/** The answer of a report, above its table. A phone has the other totals after the rows instead. */
function Answer({
  headline: { money, shown, words, about, totals },
  currencies,
  onCurrency,
}: {
  headline: Headline
  currencies: string[]
  onCurrency: (currency: string) => void
}) {
  const phone = useIsPhone()
  const lines = phone ? undefined : totals.map((total): [string, ReactNode] => [total.label, totalValue(total)])
  return (
    <Hero>
      <Figure
        figures={[{ money, shown, words, lines }]}
        currencies={currencies}
        onCurrency={onCurrency}
        // No swipe changes the currency of a report.
        dots={false}
      />
      <HeroNote>{about}</HeroNote>
    </Hero>
  )
}

/** On a phone, the totals stand after the rows. */
function TotalsAfter({ headline }: { headline: Headline }) {
  if (!useIsPhone()) return null
  return (
    <dl className={reportStyles.totals} aria-label="Totals">
      {headline.totals.map((total) => (
        <div key={total.label}>
          <dt>{total.label}</dt>
          <dd>{totalValue(total)}</dd>
        </div>
      ))}
    </dl>
  )
}

export function MonthlyView({ report, currency, currencies, onCurrency }: ViewProps<'monthly'>) {
  const headline = HEADLINES.monthly(report)
  const phone = useIsPhone()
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
    const cell = (amount: string | null) => (amount === null ? '–' : { amount, currency })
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
      <Answer headline={headline} currencies={currencies} onCurrency={onCurrency} />
      {phone ? (
        <MonthList report={report} currency={currency} />
      ) : (
        <>
          <p className={styles.count}>
            The average is over {report.averageOver} {report.averageOver === 1 ? 'month' : 'months'}
            {isDone ? '' : ', this one included'}. Scroll sideways for more months.
          </p>
          <MatrixTable label="Actual by month" columns={columns} rows={rows} />
        </>
      )}
      <TotalsAfter headline={headline} />
      {phone && <p className={styles.count}>The full table, every item by every month, opens on a bigger screen.</p>}
    </>
  )
}

export function ForecastView({ report, currency, currencies, onCurrency }: ViewProps<'forecast'>) {
  const headline = HEADLINES.forecast(report)
  const phone = useIsPhone()
  const groups = useMemo(() => forecastRows(report), [report])
  const columns = useMemo((): Column<Line<ForecastReport>>[] => {
    const show = (amount: string) => once(amount, currency)
    return [
      itemColumn(),
      { header: 'So far', width: '140px', phone: 'hidden', end: true, cell: (line) => show(shownOf(line, line.soFar)) },
      { header: 'Still expected', width: '140px', phone: 'hidden', end: true, cell: (line) => show(shownOf(line, line.rest)) },
      { header: 'So far and still expected', width: '0', stackedOnly: true, phone: 'detail', cell: (line) => (
        <>
          {show(shownOf(line, line.soFar))} so far
          <br />
          {show(shownOf(line, line.rest))} expected
        </>
      ) },
      {
        header: 'Whole year',
        width: '150px',
        phone: 'value',
        end: true,
        cell: (line) => <span className={styles.amount}>{show(shownOf(line, line.forecast))}</span>,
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
      <Answer headline={headline} currencies={currencies} onCurrency={onCurrency} />
      {phone ? (
        <PhoneReportList label="Forecast" groups={groups} currency={currency} emptyText={NOTHING} />
      ) : (
        <DataList label="Forecast" columns={columns} entries={entries} emptyText={NOTHING} />
      )}
      <TotalsAfter headline={headline} />
    </>
  )
}

export function YearsView({ report, currency, currencies, onCurrency }: ViewProps<'years'>) {
  const headline = HEADLINES.years(report)
  const phone = useIsPhone()
  const groups = useMemo(() => yearsRows(report), [report])
  const { year } = report
  const columns = useMemo((): Column<Line<YearsReport>>[] => {
    const show = (amount: string) => once(amount, currency)
    return [
      itemColumn(),
      { header: `All of ${year - 1}`, width: '145px', phone: 'hidden', end: true, cell: (line) => show(shownOf(line, line.wholeBefore)) },
      { header: `${year - 1} to the same day`, width: '145px', phone: 'hidden', end: true, cell: (line) => show(shownOf(line, line.before)) },
      { header: `${year - 1}`, width: '0', stackedOnly: true, phone: 'detail', cell: (line) => (
        <>
          {show(shownOf(line, line.before))} to the same day in {year - 1}
          <br />
          {show(shownOf(line, line.wholeBefore))} in all of {year - 1}
        </>
      ) },
      { header: String(year), width: '145px', phone: 'hidden', end: true, cell: (line) => show(shownOf(line, line.now)) },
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
          <span className={styles.amount}>{show(shownOf(line, line.now))}</span>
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
      <Answer headline={headline} currencies={currencies} onCurrency={onCurrency} />
      {phone ? (
        <PhoneReportList label="Year on year" groups={groups} currency={currency} emptyText={NOTHING} />
      ) : (
        <DataList label="Year on year" columns={columns} entries={entries} emptyText={NOTHING} />
      )}
      <TotalsAfter headline={headline} />
    </>
  )
}

export function RatiosView({ report, currency, currencies, onCurrency }: ViewProps<'ratios'>) {
  const headline = HEADLINES.ratios(report)
  const phone = useIsPhone()
  const groups = useMemo(() => ratiosRows(report), [report])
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
        cell: (line) => <span className={styles.amount}>{once(negate(line.amount), currency)}</span>,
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
                {once(negate(share.amount), currency)} · {formatPercent(share.ofSpending)} of spending ·{' '}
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
      <Answer headline={headline} currencies={currencies} onCurrency={onCurrency} />
      {phone ? (
        <PhoneReportList label="Cost ratios" groups={groups} currency={currency} emptyText={NOTHING} />
      ) : (
        <>
          <p className={styles.count}>The largest category is first.</p>
          <DataList label="Cost ratios" columns={columns} entries={entries} emptyText={NOTHING} />
        </>
      )}
      <TotalsAfter headline={headline} />
    </>
  )
}

const DIRECTIONS = { up: '↑ Up', down: '↓ Down', steady: '→ Steady' }

export function TrendView({ report, currency, currencies, onCurrency }: ViewProps<'trend'>) {
  const headline = HEADLINES.trend(report)
  const phone = useIsPhone()
  const groups = useMemo(() => trendRows(report), [report])
  const columns = useMemo((): Column<Line<TrendReport>>[] => {
    const show = (amount: string) => once(amount, currency)
    return [
      itemColumn(),
      ...report.months.map((month, i): Column<Line<TrendReport>> => ({
        header: formatMonth(month),
        width: '125px',
        phone: 'hidden',
        end: true,
        cell: (line) => show(shownOf(line, line.months[i]!)),
      })),
      { header: 'The three months', width: '0', stackedOnly: true, phone: 'detail', cell: (line) => (
        <>
          {report.months.map((month, i) => (
            <span key={month} className={styles.line}>
              {formatShortMonth(month)} {show(shownOf(line, line.months[i]!))}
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
            <span className={styles.amount}>{show(shownOf(line, line.average))}</span>
            <span className={styles.small}>{trendText(line)}</span>
          </>
        ),
      },
    ]
  }, [report, currency])
  const entries = useMemo(() => toEntries(report.lines, { labelOf: kindAndCategory }), [report])
  return (
    <>
      <Answer headline={headline} currencies={currencies} onCurrency={onCurrency} />
      <p className={styles.count}>
        The average of the last three complete months, compared with the three before them. Less than 5% is steady.
      </p>
      {phone ? (
        <PhoneReportList label="Three-month trend" groups={groups} currency={currency} emptyText={NOTHING} />
      ) : (
        <DataList label="Three-month trend" columns={columns} entries={entries} emptyText={NOTHING} />
      )}
      <TotalsAfter headline={headline} />
    </>
  )
}

function trendText({ direction, changePercent }: TrendFigures) {
  if (direction === null) return 'Nothing to compare'
  return changePercent === null || direction === 'steady'
    ? DIRECTIONS[direction]
    : `${DIRECTIONS[direction]} ${formatPercent(changePercent.replace('-', ''))}`
}

