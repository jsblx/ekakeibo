import { useMemo, useState } from 'react'
import { SearchField, Toolbar, useSearch } from '../components/Controls.tsx'
import controls from '../components/Controls.module.css'
import { DataList, toEntries, type Column } from '../components/DataList.tsx'
import { LoadState, PageHeader, Summary } from '../components/Page.tsx'
import { addMonths, formatMonth, today } from '../data/dates.ts'
import { formatMoney } from '../data/money.ts'
import { useCashFlow } from '../data/queries.ts'
import type { CashFlowLine } from '../data/types.ts'
import styles from './cash-flow.module.css'

const COLUMNS: Column<CashFlowLine>[] = [
  { header: 'Item', width: 'minmax(0, 1fr)', phone: 'title', cell: (line) => line.item },
  { header: 'Type', width: '100px', phone: 'detail', cell: (line) => (line.kind === 'income' ? 'Income' : 'Spending') },
  {
    header: 'Amount',
    width: '180px',
    phone: 'value',
    end: true,
    cell: (line) => <strong className={styles.amount}>{formatMoney(line.money, { signed: true })}</strong>,
  },
]

export default function CashFlow() {
  const thisMonth = today().slice(0, 7)
  const [month, setMonth] = useState(thisMonth)
  const { text, setText, search } = useSearch()
  const { data, isError, isPlaceholderData, refetch } = useCashFlow(month, search)

  const entries = useMemo(
    () =>
      data
        ? toEntries(data.lines, {
            labelOf: (line) => line.category,
            summaryOf: (category) => (
              <span>{data.categoryTotals[category]?.map((sum) => formatMoney(sum, { signed: true })).join(' · ')}</span>
            ),
          })
        : [],
    [data],
  )
  const cards = (data?.totals ?? []).map(({ currency, income, spending, net }) => ({
    key: currency,
    figures: [
      ['Income', formatMoney({ amount: income, currency }, { signed: true })],
      ['Spending', formatMoney({ amount: spending, currency }, { signed: true })],
      ['Net', formatMoney({ amount: net, currency }, { signed: true })],
    ] satisfies [string, string][],
  }))

  const arrow = (path: string) => (
    <svg className={controls.icon} viewBox="0 0 24 24" aria-hidden="true">
      <path d={path} />
    </svg>
  )

  return (
    <>
      <PageHeader title="Cash Flow">
        <div className={styles.months}>
          <button
            type="button"
            className={controls.iconButton}
            aria-label="Previous month"
            disabled={!data || month <= data.firstMonth}
            onClick={() => setMonth(addMonths(month, -1))}
          >
            {arrow('M15 18l-6-6 6-6')}
          </button>
          <span className={styles.month} aria-live="polite">
            {formatMonth(month)}
          </span>
          <button
            type="button"
            className={controls.iconButton}
            aria-label="Next month"
            disabled={month >= thisMonth}
            onClick={() => setMonth(addMonths(month, 1))}
          >
            {arrow('M9 18l6-6-6-6')}
          </button>
        </div>
      </PageHeader>
      <Toolbar>
        <SearchField label="Search items" value={text} onChange={setText} />
      </Toolbar>
      {data ? (
        // Dimmed while these are still the figures of the month or search before.
        <div className={isPlaceholderData ? styles.stale : undefined} aria-busy={isPlaceholderData}>
          <Summary cards={cards} />
          <DataList label="Cash flow" columns={COLUMNS} entries={entries} emptyText="Nothing this month." />
        </div>
      ) : (
        <LoadState failed={isError} onRetry={() => void refetch()} />
      )}
    </>
  )
}
