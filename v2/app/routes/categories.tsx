import { useMemo, useState } from 'react'
import { CategoryDialog } from '../components/BookDialogs.tsx'
import { EditIcon, useSearch } from '../components/Controls.tsx'
import controls from '../components/Controls.module.css'
import { DataList, toEntries, type Column, type RowDetails } from '../components/DataList.tsx'
import { LoadState, PageHeader } from '../components/Page.tsx'
import listStyles from '../components/PagedList.module.css'
import type { CategoryDetails } from '../data/books-types.ts'
import { useCategoryDetails } from '../data/books.ts'

export default function Categories() {
  const { text, setText, search } = useSearch()
  const { data, isError, refetch } = useCategoryDetails()
  const [open, setOpen] = useState<{ category?: CategoryDetails; remove?: boolean } | null>(null)

  const mine = useMemo(() => {
    const wanted = search.toLowerCase()
    return data?.filter(
      ({ isMine, item, code, category }) =>
        isMine && [item, code, category].some((value) => value.toLowerCase().includes(wanted)),
    )
  }, [data, search])
  const entries = useMemo(() => toEntries(mine ?? [], { labelOf: (category) => category.category }), [mine])

  const columns = useMemo(
    (): Column<CategoryDetails>[] => [
      { header: 'Item', width: 'minmax(0, 1fr)', phone: 'title', cell: (category) => category.item },
      { header: 'Code', width: '240px', phone: 'hidden', cell: (category) => category.code },
      {
        header: 'Type',
        width: '100px',
        phone: 'hidden',
        cell: (category) => (category.kind === 'income' ? 'Income' : 'Spending'),
      },
      {
        header: 'Transactions',
        width: '110px',
        phone: 'value',
        end: true,
        cell: ({ uses }) => (
          <>
            {(uses ?? 0).toLocaleString('en-CA')} <span className={listStyles.small}>used</span>
          </>
        ),
      },
      {
        header: 'Actions',
        hideHeader: true,
        width: '44px',
        phone: 'action',
        cell: (category) => (
          <button
            type="button"
            className={controls.iconButton}
            aria-label={`Edit category: ${category.item}`}
            onClick={() => setOpen({ category })}
          >
            <EditIcon />
          </button>
        ),
      },
    ],
    [],
  )

  const rowOf = (category: CategoryDetails): RowDetails => ({
    name: category.item,
    facts: [
      ['Type', category.kind === 'income' ? 'Income' : 'Spending'],
      ['Code', category.code],
    ],
    actions: [
      { label: 'Edit category', onSelect: () => setOpen({ category }) },
      { label: 'Delete category…', danger: true, onSelect: () => setOpen({ category, remove: true }) },
    ],
  })

  return (
    <>
      <PageHeader
        title="Categories"
        search={{ label: 'Search items and codes', value: text, onChange: setText }}
        add={{ label: 'Add category', onClick: () => setOpen({}) }}
      />
      {mine ? (
        <>
          <p className={listStyles.count} aria-live="polite">
            {mine.length} {mine.length === 1 ? 'category' : 'categories'}
          </p>
          <DataList
            label="Categories"
            columns={columns}
            entries={entries}
            rowOf={rowOf}
            emptyText={search ? 'No categories match.' : 'No categories yet.'}
          />
        </>
      ) : (
        <LoadState failed={isError} onRetry={() => void refetch()} />
      )}
      {open && (
        <CategoryDialog category={open.category} startRemoving={open.remove} onClose={() => setOpen(null)} />
      )}
    </>
  )
}
