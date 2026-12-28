import { useCallback, useMemo, useState } from 'react'
import { TransactionDialog, type TransactionStart } from '../components/BookDialogs.tsx'
import type { Column } from '../components/DataList.tsx'
import { editColumn } from '../components/editColumn.tsx'
import { Money } from '../components/Money.tsx'
import { Figure, Hero, HeroNote, LoadState, PageHeader } from '../components/Page.tsx'
import { countText, PagedList } from '../components/PagedList.tsx'
import styles from '../components/PagedList.module.css'
import { ChoiceList } from '../components/Sheet.tsx'
import { categoryText } from '../components/transactionText.ts'
import { transactionRow } from '../components/transactionRow.ts'
import { formatDay, formatMonth } from '../data/dates.ts'
import { addAmounts, formatMoney, signOf, splitMoney } from '../data/money.ts'
import { useTransactions } from '../data/queries.ts'
import { useAccountDetails } from '../data/sharing.ts'
import type { Transaction } from '../data/types.ts'

// One currency at a time, so the header says it.
const amountIf = (t: Transaction, sign: number) =>
  signOf(t.money.amount) === sign ? <Money once money={t.money} signed /> : ''
const balanceOf = (t: Transaction) => <Money once money={{ amount: t.balance, currency: t.money.currency }} />

const COLUMNS: Column<Transaction>[] = [
  { header: 'Date', width: '100px', phone: 'detail', cell: (t) => formatDay(t.date) },
  {
    header: 'Description',
    width: 'minmax(0, 1fr)',
    phone: 'title',
    cell: (t) => (
      <>
        {t.description}
        <span className={styles.small}>
          {categoryText(t)}
          {t.splitId ? ' · part of a split' : ''} · {t.accountName}
        </span>
      </>
    ),
  },
  { header: 'In', width: '145px', phone: 'hidden', end: true, cell: (t) => amountIf(t, 1) },
  { header: 'Out', width: '145px', phone: 'hidden', end: true, cell: (t) => amountIf(t, -1) },
  { header: 'Balance', width: '150px', phone: 'hidden', end: true, cell: (t) => <strong>{balanceOf(t)}</strong> },
  {
    header: 'Amount and balance',
    stackedOnly: true,
    width: '0',
    phone: 'value',
    cell: (t) => (
      <>
        <strong className={styles.amount}>
          <Money once money={t.money} signed />
        </strong>
        <span className={styles.small}>Balance {balanceOf(t)}</span>
      </>
    ),
  },
]

const monthOf = (t: Transaction) => formatMonth(t.date.slice(0, 7))
const NOUN: [string, string] = ['transaction', 'transactions']

/** The books of the accounts in one currency. Opens with the Philippine ones if there are any. */
export default function Ledgers() {
  const accounts = useAccountDetails()
  const [chosenCurrency, setCurrency] = useState<string | null>(null)
  const [accountId, setAccountId] = useState('')
  const [open, setOpen] = useState<{ transaction?: Transaction; start: TransactionStart } | null>(null)

  const currencies = [...new Set(accounts.data?.map((account) => account.currency))].sort()
  const currency = chosenCurrency ?? (currencies.includes('PHP') ? 'PHP' : (currencies[0] ?? 'PHP'))
  const inCurrency = accounts.data?.filter((account) => account.currency === currency) ?? []
  const shown = inCurrency.filter((account) => !accountId || account.id === accountId)
  const query = useTransactions({ currency, accountIds: accountId ? [accountId] : [] })
  const flow = query.data?.pages[0]?.flows[0]

  const openWith = useCallback(
    (transaction: Transaction, start: TransactionStart) => setOpen({ transaction, start }),
    [],
  )
  const columns = useMemo(
    () => [...COLUMNS, editColumn((transaction) => openWith(transaction, 'edit'))],
    [openWith],
  )
  const money = (amount: string) => formatMoney({ amount, currency })
  const balance = { amount: addAmounts('0.00', ...shown.map((account) => account.balance)), currency }
  const choose = (code: string) => {
    setCurrency(code)
    setAccountId('')
  }
  const turn = (by: -1 | 1) => {
    const at = currencies.indexOf(currency)
    if (currencies.length > 1) choose(currencies[(at + by + currencies.length) % currencies.length]!)
  }

  return (
    <>
      <PageHeader
        title="Ledgers"
        short={shown.length ? splitMoney(balance).join('') : undefined}
        choice={{
          label: 'Account',
          value: shown.length === 1 && accountId ? shown[0]!.name : `All ${currency} accounts`,
          title: 'Which account?',
          options: (close) => (
            <ChoiceList
              options={[
                { id: '', label: `All ${currency} accounts` },
                ...inCurrency.map(({ id, name }) => ({ id, label: name })),
              ]}
              selected={accountId}
              onChoose={(id) => {
                setAccountId(id)
                close()
              }}
            />
          ),
        }}
        add={{ label: 'Add transaction', onClick: () => setOpen({ start: 'edit' }) }}
      />
      {accounts.data && query.data ? (
        <div className={query.isPlaceholderData ? styles.stale : undefined} aria-busy={query.isPlaceholderData}>
          {shown.length > 0 && (
            <Hero onSwipe={turn}>
              <Figure
                currencies={currencies}
                onCurrency={choose}
                figures={[
                  {
                    money: balance,
                    words: 'Balance',
                    lines: [
                      ['Opening balance', money(addAmounts('0.00', ...shown.map((account) => account.openingBalance)))],
                      ['In', money(flow?.in ?? '0.00')],
                      ['Out', money(flow?.out ?? '0.00')],
                      // Not spending or income, but part of what leads to the balance.
                      ...(flow?.moved === undefined ? [] : [['Transfers', money(flow.moved)] as [string, string]]),
                      ...(shown.length > 1
                        ? shown.map((account): [string, string] => [account.name, money(account.balance)])
                        : []),
                    ],
                  },
                ]}
              />
              <HeroNote>{countText(query.data.pages[0]?.total ?? 0, NOUN)}</HeroNote>
            </Hero>
          )}
          <PagedList
            label="Ledger"
            noun={NOUN}
            count={false}
            columns={columns}
            query={query}
            labelOf={monthOf}
            rowOf={(t) => transactionRow(t, openWith)}
            emptyText={inCurrency.length ? 'No transactions yet.' : `No ${currency} accounts yet.`}
          />
        </div>
      ) : (
        <LoadState
          failed={accounts.isError || query.isError}
          onRetry={() => void Promise.all([accounts.refetch(), query.refetch()])}
        />
      )}
      {open && (
        <TransactionDialog
          transaction={open.transaction}
          start={open.start}
          accountId={accountId || inCurrency.find((account) => account.isMine)?.id}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  )
}
