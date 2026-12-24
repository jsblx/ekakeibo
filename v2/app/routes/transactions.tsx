import { useCallback, useMemo, useState } from 'react'
import { SearchField, SelectField, Toolbar, useSearch } from '../components/Controls.tsx'
import controls from '../components/Controls.module.css'
import { DataList, toEntries, type Column } from '../components/DataList.tsx'
import { LoadState, PageHeader, Summary } from '../components/Page.tsx'
import { formatDay, formatMonth } from '../data/dates.ts'
import { formatMoney } from '../data/money.ts'
import { useAccounts, useItems, useTransactions } from '../data/queries.ts'
import type { Transaction } from '../data/types.ts'
import styles from './transactions.module.css'

const COLUMNS: Column<Transaction>[] = [
  { header: 'Date', width: '100px', phone: 'detail', cell: (t) => formatDay(t.date) },
  { header: 'Description', width: 'minmax(0, 1fr)', phone: 'title', cell: (t) => t.description },
  { header: 'Category', width: '120px', phone: 'detail', cell: (t) => t.item },
  { header: 'Account', width: '150px', phone: 'detail', cell: (t) => t.accountName },
  {
    header: 'Amount',
    width: '150px',
    phone: 'value',
    end: true,
    cell: (t) => <strong className={styles.amount}>{formatMoney(t.money, { signed: true })}</strong>,
  },
]

export default function Transactions() {
  const { text, setText, search } = useSearch()
  const [accountId, setAccountId] = useState('')
  const [item, setItem] = useState('')
  const accounts = useAccounts()
  const items = useItems()
  const { data, isError, hasNextPage, isFetching, isFetchNextPageError, fetchNextPage, refetch } =
    useTransactions({ search, accountId, item })

  const loaded = useMemo(() => data?.pages.flatMap((page) => page.items) ?? [], [data])
  const entries = useMemo(() => toEntries(loaded, { labelOf: (t) => formatMonth(t.date.slice(0, 7)) }), [loaded])
  // Never while another fetch runs: it would cancel a refresh after a save. When that one is done,
  // the new identity of this function makes the list ask again.
  const loadMore = useCallback(() => {
    if (!isFetching) void fetchNextPage()
  }, [isFetching, fetchNextPage])

  const first = data?.pages[0]

  return (
    <>
      <PageHeader title="Transactions" />
      <Toolbar>
        <SearchField label="Search descriptions" value={text} onChange={setText} />
        <SelectField label="Account" value={accountId} onChange={setAccountId}>
          <option value="">All accounts</option>
          {accounts.data?.map((account) => (
            <option key={account.id} value={account.id}>
              {account.name} ({account.currency})
            </option>
          ))}
        </SelectField>
        <SelectField label="Category" value={item} onChange={setItem}>
          <option value="">All categories</option>
          {items.data?.map((known) => (
            <option key={known.item} value={known.item}>
              {known.category}: {known.item}
            </option>
          ))}
        </SelectField>
      </Toolbar>
      {first ? (
        <>
          <p className={styles.count} aria-live="polite">
            {first.total.toLocaleString('en-CA')} {first.total === 1 ? 'transaction' : 'transactions'}
          </p>
          <Summary
            cards={first.totals.map((total) => ({
              key: total.currency,
              figures: [['Net', formatMoney(total, { signed: true })]],
            }))}
          />
          <DataList
            label="Transactions"
            columns={COLUMNS}
            entries={entries}
            emptyText={search || accountId || item ? 'No transactions match.' : 'No transactions yet.'}
            // Not again by itself after a failure, or it would ask without end.
            onEndReached={hasNextPage && !isFetchNextPageError ? loadMore : undefined}
          />
          {isFetchNextPageError && (
            <button type="button" className={`${controls.quietButton} ${styles.more}`} onClick={loadMore}>
              Loading more failed. Try again
            </button>
          )}
        </>
      ) : (
        <LoadState failed={isError} onRetry={() => void refetch()} />
      )}
    </>
  )
}
