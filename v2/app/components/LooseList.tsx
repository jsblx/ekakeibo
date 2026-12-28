import { useMemo } from 'react'
import { formatDayHeading, today } from '../data/dates.ts'
import { formatMoney, totalsByCurrency, type Money } from '../data/money.ts'
import type { useLooseEntries } from '../data/queries.ts'
import type { LooseEntry } from '../data/types.ts'
import { DataList, toEntries } from './DataList.tsx'
import { DaySum } from './DaySum.tsx'
import { looseColumns, looseDetails } from './looseEntries.tsx'
import { LoadState } from './Page.tsx'
import { countText, useNextPage } from './PagedList.tsx'
import listStyles from './PagedList.module.css'
import type { TransactionStart } from './PaymentDrawer.tsx'

const NOUN: [string, string] = ['entry', 'entries']

/** The list of Transactions for what is in no account. */
export function LooseList({
  query,
  filtered,
  onOpen,
}: {
  query: ReturnType<typeof useLooseEntries>
  /** Whether a search or a filter leaves some out. */
  filtered: boolean
  /** Without it, nothing can be changed. */
  onOpen?: (entry: LooseEntry, start: TransactionStart) => void
}) {
  const { data, hasNextPage } = query
  const { onEndReached, failed } = useNextPage(query)
  const columns = useMemo(() => looseColumns(onOpen), [onOpen])
  const entries = useMemo(() => {
    const now = today()
    const items = data?.pages.flatMap((page) => page.items) ?? []
    const headingOf = (entry: LooseEntry) => formatDayHeading(entry.date, now)
    // The rest of the last day may be on the next page. Until that is here, the day has no sum.
    const unfinished = hasNextPage && items.length ? headingOf(items.at(-1)!) : undefined
    const days = new Map<string, Money[]>()
    for (const entry of items) days.set(headingOf(entry), [...(days.get(headingOf(entry)) ?? []), entry.money])
    return toEntries(items, {
      labelOf: headingOf,
      summaryOf: (label) =>
        filtered || label === unfinished ? undefined : (
          <DaySum totals={totalsByCurrency(days.get(label)!)} once={false} />
        ),
    })
  }, [data, hasNextPage, filtered])

  const first = data?.pages[0]
  if (!first) return <LoadState failed={query.isError} onRetry={() => void query.refetch()} />
  const count = countText(first.total, NOUN)
  return (
    <>
      {filtered && (
        <p className={listStyles.count} aria-live="polite">
          {count}
          {first.totals.length > 0 && `: ${first.totals.map((total) => formatMoney(total, { signed: true })).join(' · ')}`}
        </p>
      )}
      <DataList
        label="Not in an account"
        columns={columns}
        entries={entries}
        rowOf={(entry) => looseDetails(entry, onOpen)}
        emptyText={filtered ? 'No entries match.' : 'No entries yet.'}
        onEndReached={onEndReached}
      />
      {failed}
      {!filtered && first.total > 0 && <p className={listStyles.count}>{count}</p>}
    </>
  )
}
