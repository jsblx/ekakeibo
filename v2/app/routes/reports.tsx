import type { ReactNode } from 'react'
import { NavLink, useParams, useSearchParams } from 'react-router'
import { SelectField } from '../components/Controls.tsx'
import { EmptyPage } from '../components/EmptyPage.tsx'
import { FilterLine, LoadState, PageHeader, UnderFigure } from '../components/Page.tsx'
import {
  ForecastView,
  HEADLINES,
  MonthlyView,
  RatiosView,
  shortHeadline,
  TrendView,
  YearsView,
  type Headline,
  type ViewProps,
} from '../components/ReportViews.tsx'
import { useReport } from '../data/books.ts'
import { today } from '../data/dates.ts'
import type { ReportFrame, ReportName, Reports as ReportData } from '../data/report-types.ts'
import { useAccounts } from '../data/queries.ts'
import styles from './reports.module.css'

const TABS: { name: ReportName; label: string; question: string; hasYears: boolean }[] = [
  { name: 'monthly', label: 'By month', question: 'What was kept each month?', hasYears: true },
  { name: 'forecast', label: 'Forecast', question: 'Where does the year end?', hasYears: false },
  { name: 'years', label: 'Year on year', question: 'What changed since last year?', hasYears: true },
  { name: 'ratios', label: 'Cost ratios', question: 'What takes the largest share?', hasYears: true },
  { name: 'trend', label: '3-month trend', question: 'What is going up or down?', hasYears: false },
]

export default function Reports() {
  const { report = 'monthly' } = useParams()
  const [query, setQuery] = useSearchParams()
  const accounts = useAccounts()
  const tab = TABS.find(({ name }) => name === report)
  if (!tab) return <EmptyPage title="Page not found" text="There is no report at this address." />

  const thisYear = Number(today().slice(0, 4))
  const currencies = [...new Set(accounts.data?.map((account) => account.currency))]
  // Of the oldest choice: the first account, unless the address names another currency.
  const currency = currencies.find((code) => code === query.get('currency')) ?? currencies[0]
  const asked = Number(query.get('year'))
  const year = tab.hasYears && Number.isInteger(asked) && asked > 1900 && asked < thisYear ? asked : thisYear
  const choose = (name: string, value: string) =>
    setQuery(
      (before) => {
        before.set(name, value)
        return before
      },
      { replace: true },
    )

  const choice = {
    label: 'Report',
    value: tab.label,
    title: 'Which report?',
    options: (close: () => void) => (
      <nav aria-label="Reports">
        <ul className={styles.tabs}>
          {TABS.map(({ name, label, question }) => (
            <li key={name}>
              <NavLink
                // The currency and the year stay chosen.
                to={{ pathname: `/reports/${name}`, search: query.toString() }}
                className={`${styles.tab} ${name === tab.name ? styles.active : ''}`}
                aria-current={name === tab.name ? 'page' : undefined}
                aria-label={label}
                aria-describedby={`report-${name}`}
                onClick={close}
              >
                {label}
                <small id={`report-${name}`}>{question}</small>
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    ),
  }

  const chosenYear = {
    active: year === thisYear ? [] : [String(year)],
    onClear: () => choose('year', String(thisYear)),
  }

  if (currency) {
    return (
      <Report
        underFigure={tab.hasYears && <FilterLine {...chosenYear} />}
        name={tab.name}
        currency={currency}
        year={year}
        currencies={currencies}
        onCurrency={(value) => choose('currency', value)}
        header={(firstMonth, short) => (
          <PageHeader
            title="Reports"
            short={short}
            choice={choice}
            filter={
              tab.hasYears
                ? {
                    ...chosenYear,
                    lineUnderFigure: true,
                    children: (
                      <div className={styles.year}>
                        <SelectField label="Year" value={String(year)} onChange={(value) => choose('year', value)}>
                          {yearsFrom(firstMonth, year, thisYear).map((one) => (
                            <option key={one}>{one}</option>
                          ))}
                        </SelectField>
                      </div>
                    ),
                  }
                : undefined
            }
          />
        )}
      />
    )
  }
  return (
    <>
      <PageHeader title="Reports" choice={choice} />
      {accounts.data ? (
        <p className={styles.empty}>No accounts yet. The reports are made from the transactions on them.</p>
      ) : (
        <LoadState failed={accounts.isError} onRetry={() => void accounts.refetch()} />
      )}
    </>
  )
}

/** Newest first, back to the first year with data. The chosen one is always among them. */
function yearsFrom(firstMonth: string | null, chosen: number, thisYear: number) {
  const first = Math.min(chosen, firstMonth ? Number(firstMonth.slice(0, 4)) : thisYear)
  return Array.from({ length: thisYear - first + 1 }, (_, i) => thisYear - i)
}

const VIEWS: { [Name in ReportName]: (props: ViewProps<Name>) => ReactNode } = {
  monthly: MonthlyView,
  forecast: ForecastView,
  years: YearsView,
  ratios: RatiosView,
  trend: TrendView,
}

function Report<Name extends ReportName>({
  name,
  currency,
  year,
  currencies,
  onCurrency,
  header,
  underFigure,
}: {
  name: Name
  currency: string
  year: number
  currencies: string[]
  onCurrency: (currency: string) => void
  header: (firstMonth: string | null, short: string | undefined) => ReactNode
  underFigure: ReactNode
}) {
  const { data, isError, isPlaceholderData, refetch } = useReport(name, currency, year)
  const View = VIEWS[name] as (props: ViewProps<Name>) => ReactNode
  const headline = HEADLINES[name] as (report: ReportData[Name] & ReportFrame) => Headline
  return (
    <>
      {header(data?.firstMonth ?? null, data && shortHeadline(headline(data)))}
      {data ? (
        <div className={isPlaceholderData ? styles.stale : undefined} aria-busy={isPlaceholderData}>
          {/* In its own currency, also while the figures of the next one are on their way. */}
          <UnderFigure value={underFigure}>
            <View report={data} currency={data.currency} currencies={currencies} onCurrency={onCurrency} />
          </UnderFigure>
        </div>
      ) : (
        <LoadState failed={isError} onRetry={() => void refetch()} />
      )}
    </>
  )
}
