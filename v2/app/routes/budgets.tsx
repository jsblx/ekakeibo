import { useMemo } from 'react'
import { SearchField, Toolbar, useSearch } from '../components/Controls.tsx'
import { DataList, toEntries, type Column } from '../components/DataList.tsx'
import { LoadState, PageHeader, Summary } from '../components/Page.tsx'
import { compareToPercent, formatMoney, percentOf } from '../data/money.ts'
import { useBudgets } from '../data/queries.ts'
import type { BudgetLine, BudgetTotal } from '../data/types.ts'
import styles from './budgets.module.css'

/**
 * The colour follows the state, and the words say it too. Both come from the exact amounts; only the
 * number shown is rounded, so 99.8% reads "100%" but is not yet the whole.
 */
function progress({ kind, used, budgetToDate }: BudgetLine) {
  const percent = percentOf(used, budgetToDate)
  const compareTo = (limit: number) => compareToPercent(used, budgetToDate, limit)
  // Nothing received or spent reaches no limit, also where the budget so far is zero.
  const started = compareTo(0) > 0
  if (kind === 'income') {
    if (started && compareTo(100) >= 0) return { percent, tone: styles.good, state: 'Target reached' }
    return { percent, tone: started && compareTo(50) >= 0 ? styles.warning : styles.bad, state: 'Below target' }
  }
  if (!started) return { percent, tone: styles.good, state: '' }
  if (compareTo(100) > 0) return { percent, tone: styles.bad, state: 'Over budget' }
  if (compareTo(100) === 0) return { percent, tone: styles.bad, state: 'Fully used' }
  if (compareTo(75) >= 0) return { percent, tone: styles.warning, state: 'Near limit' }
  return { percent, tone: styles.good, state: '' }
}

const COLUMNS: Column<BudgetLine>[] = [
  { header: 'Item', width: 'minmax(0, 1fr)', phone: 'title', cell: (line) => line.item },
  {
    header: 'Period',
    width: '80px',
    phone: 'detail',
    cell: (line) => (line.period === 'yearly' ? 'Yearly' : 'Monthly'),
  },
  {
    header: 'Used of budget',
    width: '190px',
    phone: 'value',
    end: true,
    cell: (line) => (
      <>
        <strong className={styles.amount}>{formatMoney({ amount: line.used, currency: line.currency })}</strong>
        <span className={styles.of}>of {formatMoney({ amount: line.budgetToDate, currency: line.currency })}</span>
      </>
    ),
  },
  {
    header: 'Progress',
    width: '220px',
    phone: 'wide',
    cell: (line) => {
      const { percent, tone, state } = progress(line)
      return (
        <span className={styles.progress}>
          <span className={styles.track} aria-hidden="true">
            <span className={`${styles.fill} ${tone}`} style={{ width: `${Math.min(Math.max(percent, 0), 100)}%` }} />
          </span>
          <span className={styles.percent}>
            {percent}%{state && ` · ${state}`}
          </span>
        </span>
      )
    },
  },
]

const totalText = ({ currency, used, budgetToDate }: BudgetTotal) =>
  `${formatMoney({ amount: used, currency })} of ${formatMoney({ amount: budgetToDate, currency })}`

export default function Budgets() {
  const { text, setText, search } = useSearch()
  const { data, isError, refetch } = useBudgets(search)

  const entries = useMemo(
    () =>
      data
        ? toEntries(data.lines, {
            labelOf: (line) => line.category,
            summaryOf: (category) => <span>{data.categoryTotals[category]?.map(totalText).join(' · ')}</span>,
          })
        : [],
    [data],
  )
  const cards = [...new Set(data?.totals.map((total) => total.currency))].sort().map((currency) => ({
    key: currency,
    figures: (data?.totals ?? [])
      .filter((total) => total.currency === currency)
      .map((total): [string, string] => [total.kind === 'income' ? 'Received' : 'Spent', totalText(total)]),
  }))

  return (
    <>
      <PageHeader title="Budgets" />
      <Toolbar>
        <SearchField label="Search items" value={text} onChange={setText} />
      </Toolbar>
      {data ? (
        <>
          <Summary cards={cards} />
          <DataList label="Budgets" columns={COLUMNS} entries={entries} emptyText={search ? 'No budgets match.' : 'No budgets yet.'} />
        </>
      ) : (
        <LoadState failed={isError} onRetry={() => void refetch()} />
      )}
    </>
  )
}
