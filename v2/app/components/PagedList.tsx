import type { UseInfiniteQueryResult, InfiniteData } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'
import type { Page } from '../data/types.ts'
import controls from './Controls.module.css'
import { DataList, toEntries, type Column, type RowDetails } from './DataList.tsx'
import styles from './PagedList.module.css'

interface Props<T> {
  label: string
  /** One and several, for the number of records. */
  noun: [one: string, several: string]
  columns: Column<T>[]
  query: UseInfiniteQueryResult<InfiniteData<Page<T>>>
  /** The heading that a record belongs under. */
  labelOf?: (item: T) => string
  emptyText: string
  /** What a stacked row opens on a tap and on a hold. */
  rowOf?: (item: T) => RowDetails
  tableFrom?: number
}

export const countText = (total: number, noun: [one: string, several: string]) =>
  `${total.toLocaleString('en-CA')} ${noun[total === 1 ? 0 : 1]}`

/**
 * For a `DataList` of pages: what to give it as `onEndReached`, and what to show under it after a
 * page could not be loaded.
 */
export function useNextPage<T>({
  hasNextPage,
  isFetching,
  isFetchNextPageError,
  fetchNextPage,
}: UseInfiniteQueryResult<InfiniteData<Page<T>>>) {
  // Never while another fetch runs: it would cancel a refresh after a save. When that one is done,
  // the new identity of this function makes the list ask again.
  // Not at once: the list calls this from an effect, which runs before the query has taken a filter
  // that just changed (a search that was cleared), and the list before would be asked instead.
  const loadMore = useCallback(() => {
    if (!isFetching) queueMicrotask(() => void fetchNextPage())
  }, [isFetching, fetchNextPage])
  return {
    // Not again by itself after a failure, or it would ask without end.
    onEndReached: hasNextPage && !isFetchNextPageError ? loadMore : undefined,
    failed: isFetchNextPageError && (
      <button type="button" className={`${controls.quietButton} ${styles.more}`} onClick={loadMore}>
        Loading more failed. Try again
      </button>
    ),
  }
}

/** A list that loads further pages when the end comes near. The first page is there already. */
export function PagedList<T extends { id: string }>({
  label,
  noun,
  columns,
  query,
  labelOf,
  emptyText,
  rowOf,
  tableFrom,
}: Props<T>) {
  const { data } = query
  const loaded = useMemo(() => data?.pages.flatMap((page) => page.items) ?? [], [data])
  const entries = useMemo(() => toEntries(loaded, labelOf && { labelOf }), [loaded, labelOf])
  const { onEndReached, failed } = useNextPage(query)
  const total = data?.pages[0]?.total ?? 0

  return (
    <>
      <p className={styles.count} aria-live="polite">
        {countText(total, noun)}
      </p>
      <DataList
        label={label}
        columns={columns}
        entries={entries}
        emptyText={emptyText}
        rowOf={rowOf}
        onEndReached={onEndReached}
        tableFrom={tableFrom}
      />
      {failed}
    </>
  )
}
