import type { ReactNode } from 'react'
import { NavLink, useParams, useSearchParams } from 'react-router'
import { SelectField, Toolbar } from '../components/Controls.tsx'
import { EmptyPage } from '../components/EmptyPage.tsx'
import { LoadState, PageHeader } from '../components/Page.tsx'
import {
  ForecastView,
  MonthlyView,
  RatiosView,
  TrendView,
  YearsView,
  type ViewProps,
} from '../components/ReportViews.tsx'
import { useReport } from '../data/books.ts'
import { today } from '../data/dates.ts'
import type { ReportName } from '../data/report-types.ts'
import { useAccounts } from '../data/queries.ts'
import styles from './reports.module.css'

const TABS: { name: ReportName; label: string; hasYears: boolean }[] = [
  { name: 'monthly', label: 'By month', hasYears: true },
  { name: 'forecast', label: 'Forecast', hasYears: false },
  { name: 'years', label: 'Year on year', hasYears: true },
  { name: 'ratios', label: 'Cost ratios', hasYears: true },
  { name: 'trend', label: '3-month trend', hasYears: false },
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

  return (
    <>
      <PageHeader title="Reports" />
      <nav aria-label="Reports">
        <ul className={styles.tabs}>
          {TABS.map(({ name, label }) => (
            <li key={name}>
              <NavLink
                // The currency and the year stay chosen.
                to={{ pathname: `/reports/${name}`, search: query.toString() }}
                className={`${styles.tab} ${name === tab.name ? styles.active : ''}`}
                aria-current={name === tab.name ? 'page' : undefined}
              >
                {label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      {accounts.data && !currency ? (
        <p className={styles.empty}>No accounts yet. The reports are made from the transactions on them.</p>
      ) : currency ? (
        <Report name={tab.name} currency={currency} year={year}>
          {(firstMonth) => (
            <Toolbar>
              <SelectField label="Currency" value={currency} onChange={(value) => choose('currency', value)}>
                {currencies.map((code) => (
                  <option key={code}>{code}</option>
                ))}
              </SelectField>
              {tab.hasYears && (
                <SelectField label="Year" value={String(year)} onChange={(value) => choose('year', value)}>
                  {yearsFrom(firstMonth, year, thisYear).map((one) => (
                    <option key={one}>{one}</option>
                  ))}
                </SelectField>
              )}
            </Toolbar>
          )}
        </Report>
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
  children,
}: {
  name: Name
  currency: string
  year: number
  children: (firstMonth: string | null) => ReactNode
}) {
  const { data, isError, isPlaceholderData, refetch } = useReport(name, currency, year)
  const View = VIEWS[name] as (props: ViewProps<Name>) => ReactNode
  return (
    <>
      {children(data?.firstMonth ?? null)}
      {data ? (
        <div className={isPlaceholderData ? styles.stale : undefined} aria-busy={isPlaceholderData}>
          {/* In its own currency, also while the figures of the next one are on their way. */}
          <View report={data} currency={data.currency} />
        </div>
      ) : (
        <LoadState failed={isError} onRetry={() => void refetch()} />
      )}
    </>
  )
}
