import { useCallback, useMemo, useState } from 'react'
import { SearchField, Toolbar, useSearch } from '../components/Controls.tsx'
import controls from '../components/Controls.module.css'
import { DataList, toEntries, type Column } from '../components/DataList.tsx'
import { AddNoteDialog, DeleteNoteDialog } from '../components/NoteDialogs.tsx'
import { LoadState, PageHeader } from '../components/Page.tsx'
import { formatDay } from '../data/dates.ts'
import { formatMoney } from '../data/money.ts'
import { useNotes, useSavesNotes } from '../data/queries.ts'
import type { Note } from '../data/types.ts'
import styles from './transactions.module.css'

export default function Notes() {
  const { text, setText, search } = useSearch()
  const savesNotes = useSavesNotes()
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState<Note | null>(null)
  const { data, isError, hasNextPage, isFetching, isFetchNextPageError, fetchNextPage, refetch } =
    useNotes(search)

  const loaded = useMemo(() => data?.pages.flatMap((page) => page.items) ?? [], [data])
  const entries = useMemo(() => toEntries(loaded), [loaded])
  // Never while another fetch runs: it would cancel a refresh after a save. When that one is done,
  // the new identity of this function makes the list ask again.
  const loadMore = useCallback(() => {
    if (!isFetching) void fetchNextPage()
  }, [isFetching, fetchNextPage])

  const columns = useMemo(
    (): Column<Note>[] => [
      { header: 'Date', width: '100px', phone: 'detail', cell: (note) => formatDay(note.date) },
      { header: 'Description', width: 'minmax(0, 1fr)', phone: 'title', cell: (note) => note.description },
      { header: 'Category', width: '130px', phone: 'detail', cell: (note) => note.item },
      {
        header: 'Amount',
        width: '150px',
        phone: 'value',
        end: true,
        cell: (note) => <strong className={styles.amount}>{formatMoney(note.money, { signed: true })}</strong>,
      },
      {
        header: 'Actions',
        hideHeader: true,
        width: '44px',
        phone: 'action',
        cell: (note) => (
          <button
            type="button"
            className={controls.iconButton}
            aria-label={`Delete note: ${note.description}, ${formatDay(note.date)}`}
            onClick={() => setDeleting(note)}
          >
            <svg className={controls.icon} viewBox="0 0 24 24" aria-hidden="true">
              <path d="M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
            </svg>
          </button>
        ),
      },
    ],
    [],
  )

  const total = data?.pages[0]?.total

  return (
    <>
      <PageHeader title="Notes">
        {savesNotes && (
          <button type="button" className={controls.button} onClick={() => setAdding(true)}>
            Add note
          </button>
        )}
      </PageHeader>
      <Toolbar>
        <SearchField label="Search notes" value={text} onChange={setText} />
      </Toolbar>
      {total !== undefined ? (
        <>
          <p className={styles.count} aria-live="polite">
            {total.toLocaleString('en-CA')} {total === 1 ? 'note' : 'notes'}
          </p>
          <DataList
            label="Notes"
            columns={columns}
            entries={entries}
            emptyText={search ? 'No notes match.' : 'No notes yet.'}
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
      {adding && <AddNoteDialog onClose={() => setAdding(false)} />}
      {deleting && <DeleteNoteDialog note={deleting} onClose={() => setDeleting(null)} />}
    </>
  )
}
