import { useCallback, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { TransactionDialog, type TransactionStart } from '../components/BookDialogs.tsx'
import { useSearch } from '../components/Controls.tsx'
import type { Column } from '../components/DataList.tsx'
import { editColumn } from '../components/editColumn.tsx'
import { useAccountChoices, useCategoryChoices } from '../components/filters.ts'
import { Icon } from '../components/Icon.tsx'
import { Amount, Money } from '../components/Money.tsx'
import { Figure, headerButton, Hero, HeroNote, LoadState, PageHeader } from '../components/Page.tsx'
import { countText, PagedList } from '../components/PagedList.tsx'
import styles from '../components/PagedList.module.css'
import { ChoiceList, Chips } from '../components/Sheet.tsx'
import { Suggested } from '../components/Suggested.tsx'
import { categoryText } from '../components/transactionText.ts'
import { transactionRow } from '../components/transactionRow.ts'
import { formatDay, formatMonth } from '../data/dates.ts'
import { formatMoney, signOf } from '../data/money.ts'
import { useSavesBooks, useTransactions } from '../data/queries.ts'
import type { Transaction } from '../data/types.ts'

/** With `once`, one account is chosen, so the header says the currency. */
const columnsFor = (once: boolean): Column<Transaction>[] => [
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
        <strong>
          <Amount once={once} money={t.money} signed tone={signOf(t.money.amount) > 0 ? 'in' : undefined} />
        </strong>
        <span className={styles.small}>
          Balance{' '}
          <span className={styles.amount}>
            <Money once={once} money={{ amount: t.balance, currency: t.money.currency }} />
          </span>
        </span>
      </>
    ),
  },
]

const monthOf = (t: Transaction) => formatMonth(t.date.slice(0, 7))
const NOUN: [string, string] = ['transaction', 'transactions']

export default function Transactions() {
  const { text, setText, search } = useSearch()
  // Empty is all accounts.
  const [accountId, setAccountId] = useState('')
  // Another page can lead here with the categories to show, like "See transactions" in Categories.
  const [params, setParams] = useSearchParams()
  const [categoryIds, setChosenCategoryIds] = useState(() => params.getAll('category'))
  function setCategoryIds(ids: string[]) {
    setChosenCategoryIds(ids)
    // The address said what to show on arriving. It must not bring that back after another choice.
    if (params.has('category')) setParams({}, { replace: true, preventScrollReset: true })
  }
  const [open, setOpen] = useState<{ transaction?: Transaction; start: TransactionStart } | null>(null)
  const savesBooks = useSavesBooks()
  const accounts = useAccountChoices()
  const categories = useCategoryChoices({ withNone: true })
  const accountIds = useMemo(() => (accountId ? [accountId] : []), [accountId])
  const query = useTransactions({ search, accountIds, categoryIds })
  const first = query.data?.pages[0]

  const openWith = useCallback(
    (transaction: Transaction, start: TransactionStart) => setOpen({ transaction, start }),
    [],
  )
  const columns = useMemo(() => {
    const own = columnsFor(accountId !== '')
    return savesBooks ? [...own, editColumn((transaction) => openWith(transaction, 'edit'))] : own
  }, [savesBooks, accountId, openWith])

  const accountName = accounts.find(({ id }) => id === accountId)?.label ?? 'All accounts'
  // With one account, its amounts leave the code to the header.
  const accountCurrency = accountId ? first?.totals[0]?.currency : undefined
  // Each currency has a figure of its own: they are never added up.
  const figures = (first?.flows ?? []).map(({ currency, in: moneyIn, out, moved }, i) => ({
    money: first!.totals[i]!,
    signed: true,
    words: 'net',
    lines: [
      ['In', formatMoney({ amount: moneyIn, currency }, { signed: true })],
      ['Out', formatMoney({ amount: out, currency }, { signed: true })],
      ...(moved === undefined ? [] : [['Transfers', formatMoney({ amount: moved, currency }, { signed: true })]]),
    ] as [string, string][],
  }))

  return (
    <>
      <PageHeader
        title="Transactions"
        short={first?.totals[0] && `${formatMoney(first.totals[0], { signed: true })} net`}
        choice={{
          label: 'Account',
          value: accountName,
          title: 'Which account?',
          options: (close) => (
            <ChoiceList
              options={[{ id: '', label: 'All accounts' }, ...accounts]}
              selected={accountId}
              onChoose={(id) => {
                setAccountId(id)
                close()
              }}
            />
          ),
        }}
        search={{
          label: 'Search descriptions',
          value: text,
          onChange: setText,
          currency: accountCurrency ? { currency: accountCurrency, currencies: [accountCurrency] } : undefined,
        }}
        filter={{
          active: categories.filter(({ id }) => categoryIds.includes(id)).map(({ label }) => label),
          onClear: () => setCategoryIds([]),
          children: <Chips label="Category" allLabel="All categories" options={categories} selected={categoryIds} onChange={setCategoryIds} />,
        }}
        actions={
          savesBooks && (
            <Link to="/transfers" className={headerButton} aria-label="Transfers">
              <Icon name="pair" />
            </Link>
          )
        }
        add={savesBooks ? { label: 'Add transaction', onClick: () => setOpen({ start: 'edit' }) } : undefined}
      >
        {first && !text && figures.length > 0 && (
          <Hero>
            <Figure figures={figures} />
            <HeroNote>{countText(first.total, NOUN)}</HeroNote>
          </Hero>
        )}
      </PageHeader>
      {savesBooks && <Suggested />}
      {first ? (
        <>
          {text && (
            <p className={styles.count} aria-live="polite">
              <span>{countText(first.total, NOUN)}</span>
              {first.totals.length > 0 &&
                `: ${first.totals.map((total) => formatMoney(total, { signed: true })).join(' · ')}`}
            </p>
          )}
          <PagedList
            label="Transactions"
            noun={NOUN}
            count={false}
            columns={columns}
            query={query}
            labelOf={monthOf}
            rowOf={(t) => transactionRow(t, savesBooks ? openWith : undefined)}
            emptyText={
              search || accountId || categoryIds.length ? 'No transactions match.' : 'No transactions yet.'
            }
          />
        </>
      ) : (
        <LoadState failed={query.isError} onRetry={() => void query.refetch()} />
      )}
      {open && (
        <TransactionDialog
          transaction={open.transaction}
          start={open.start}
          accountId={accountId || undefined}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  )
}
