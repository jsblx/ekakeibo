import { useCallback, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { TransactionDialog } from '../components/BookDialogs.tsx'
import { ChoiceField } from '../components/ChoiceField.tsx'
import { SearchField, Toolbar, useSearch } from '../components/Controls.tsx'
import controls from '../components/Controls.module.css'
import type { Column } from '../components/DataList.tsx'
import { editColumn } from '../components/editColumn.tsx'
import { useAccountChoices, useCategoryChoices } from '../components/filters.ts'
import form from '../components/NoteDialogs.module.css'
import { LoadState, PageHeader, Summary } from '../components/Page.tsx'
import { PagedList } from '../components/PagedList.tsx'
import styles from '../components/PagedList.module.css'
import { Suggested } from '../components/Suggested.tsx'
import { categoryText } from '../components/transactionText.ts'
import { formatDay, formatMonth } from '../data/dates.ts'
import { formatMoney } from '../data/money.ts'
import { useSavesBooks, useTransactions } from '../data/queries.ts'
import type { Transaction } from '../data/types.ts'

const COLUMNS: Column<Transaction>[] = [
  { header: 'Date', width: '100px', phone: 'detail', cell: (t) => formatDay(t.date) },
  { header: 'Description', width: 'minmax(0, 1fr)', phone: 'title', cell: (t) => t.description },
  {
    header: 'Category',
    width: '120px',
    phone: 'detail',
    cell: (t) => (
      <>
        {categoryText(t)}
        {t.splitId && <span className={styles.small}>Part of a split</span>}
      </>
    ),
  },
  { header: 'Account', width: '140px', phone: 'detail', cell: (t) => t.accountName },
  {
    header: 'Amount and balance',
    width: '190px',
    phone: 'value',
    end: true,
    cell: (t) => (
      <>
        <strong className={styles.amount}>{formatMoney(t.money, { signed: true })}</strong>
        <span className={styles.small}>
          Balance <span className={styles.amount}>{formatMoney({ amount: t.balance, currency: t.money.currency })}</span>
        </span>
      </>
    ),
  },
]

const monthOf = (t: Transaction) => formatMonth(t.date.slice(0, 7))

export default function Transactions() {
  const { text, setText, search } = useSearch()
  const [accountIds, setAccountIds] = useState<string[]>([])
  const [categoryIds, setCategoryIds] = useState<string[]>([])
  const [open, setOpen] = useState<'new' | Transaction | null>(null)
  const savesBooks = useSavesBooks()
  const accounts = useAccountChoices()
  const categories = useCategoryChoices({ withNone: true })
  const query = useTransactions({ search, accountIds, categoryIds })
  const first = query.data?.pages[0]

  const edit = useCallback((transaction: Transaction) => setOpen(transaction), [])
  const columns = useMemo(() => (savesBooks ? [...COLUMNS, editColumn(edit)] : COLUMNS), [savesBooks, edit])

  return (
    <>
      <PageHeader title="Transactions">
        {savesBooks && (
          <div className={styles.headerButtons}>
            <Link to="/transfers" className={`${controls.quietButton} ${form.link}`}>
              Transfers
            </Link>
            <button type="button" className={controls.button} onClick={() => setOpen('new')}>
              Add transaction
            </button>
          </div>
        )}
      </PageHeader>
      {savesBooks && <Suggested />}
      <Toolbar>
        <SearchField label="Search descriptions" value={text} onChange={setText} />
        <ChoiceField
          label="Account"
          allLabel="All accounts"
          choices={accounts}
          selected={accountIds}
          onChange={setAccountIds}
        />
        <ChoiceField
          label="Category"
          allLabel="All categories"
          choices={categories}
          selected={categoryIds}
          onChange={setCategoryIds}
        />
      </Toolbar>
      {first ? (
        <>
          <Summary
            cards={first.flows.map(({ currency, in: moneyIn, out, moved }, i) => ({
              key: currency,
              figures: [
                ['In', formatMoney({ amount: moneyIn, currency }, { signed: true })],
                ['Out', formatMoney({ amount: out, currency }, { signed: true })],
                ...(moved === undefined
                  ? []
                  : [['Transfers', formatMoney({ amount: moved, currency }, { signed: true })] as [string, string]]),
                ['Net', formatMoney(first.totals[i]!, { signed: true })],
              ],
            }))}
          />
          <PagedList
            label="Transactions"
            noun={['transaction', 'transactions']}
            columns={columns}
            query={query}
            labelOf={monthOf}
            emptyText={
              search || accountIds.length || categoryIds.length ? 'No transactions match.' : 'No transactions yet.'
            }
          />
        </>
      ) : (
        <LoadState failed={query.isError} onRetry={() => void query.refetch()} />
      )}
      {open && (
        <TransactionDialog
          transaction={open === 'new' ? undefined : open}
          accountId={accountIds[0]}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  )
}
