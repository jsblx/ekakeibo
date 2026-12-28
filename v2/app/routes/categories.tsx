import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { CategoryDialog } from '../components/BookDialogs.tsx'
import { EditIcon, useSearch } from '../components/Controls.tsx'
import controls from '../components/Controls.module.css'
import { DataList, toEntries, type Column, type RowDetails } from '../components/DataList.tsx'
import moneyStyles from '../components/Money.module.css'
import { LoadState, PageHeader } from '../components/Page.tsx'
import listStyles from '../components/PagedList.module.css'
import type { CategoryDetails } from '../data/books-types.ts'
import { useCategoryDetails } from '../data/books.ts'

const headingOf = ({ kind, category }: CategoryDetails) => (kind === 'income' ? 'Income' : category)
const countOf = (n: number) => `${n.toLocaleString('en-CA')} ${n === 1 ? 'item' : 'items'}`

export default function Categories() {
  const { text, setText, search } = useSearch()
  const { data, isError, refetch } = useCategoryDetails()
  const [open, setOpen] = useState<{ category?: CategoryDetails; remove?: boolean } | null>(null)

  const navigate = useNavigate()

  const own = useMemo(() => data?.filter(({ isMine }) => isMine), [data])
  // Income first, then spending under the categories it belongs to.
  const mine = useMemo(() => {
    const wanted = search.toLowerCase()
    return own
      ?.filter(({ item, code, category }) => [item, code, category].some((value) => value.toLowerCase().includes(wanted)))
      .sort((a, b) => Number(b.kind === 'income') - Number(a.kind === 'income'))
  }, [own, search])
  const entries = useMemo(() => toEntries(mine ?? [], { labelOf: headingOf }), [mine])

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
            {(uses ?? 0).toLocaleString('en-CA')} <small className={moneyStyles.unit}>{uses === 1 ? 'use' : 'uses'}</small>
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
      // Income is all under one heading, so it says here what it belongs to.
      ...(category.kind === 'income' && category.category !== 'Income'
        ? [['Category', category.category] as [string, string]]
        : []),
    ],
    actions: [
      {
        label: 'See transactions',
        onSelect: () => void navigate(`/transactions?${new URLSearchParams({ category: category.id })}`),
      },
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
        short={own && countOf(own.length)}
      />
      {mine ? (
        <>
          {search && (
            <p className={listStyles.count} aria-live="polite">
              {countOf(mine.length)}
            </p>
          )}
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
