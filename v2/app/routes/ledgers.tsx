import { useCallback, useMemo, useState } from 'react'
import { TransactionDialog } from '../components/BookDialogs.tsx'
import { SelectField, Toolbar } from '../components/Controls.tsx'
import controls from '../components/Controls.module.css'
import type { Column } from '../components/DataList.tsx'
import { editColumn } from '../components/editColumn.tsx'
import { LoadState, PageHeader, Summary } from '../components/Page.tsx'
import { PagedList } from '../components/PagedList.tsx'
import styles from '../components/PagedList.module.css'
import { categoryText } from '../components/transactionText.ts'
import { formatDay, formatMonth } from '../data/dates.ts'
import { addAmounts, formatMoney, signOf } from '../data/money.ts'
import { useTransactions } from '../data/queries.ts'
import { useAccountDetails } from '../data/sharing.ts'
import type { Transaction } from '../data/types.ts'

const amountIf = (t: Transaction, sign: number) => (signOf(t.money.amount) === sign ? formatMoney(t.money, { signed: true }) : '')
const balanceOf = (t: Transaction) => formatMoney({ amount: t.balance, currency: t.money.currency })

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
        <strong className={styles.amount}>{formatMoney(t.money, { signed: true })}</strong>
        <span className={styles.small}>Balance {balanceOf(t)}</span>
      </>
    ),
  },
]

const monthOf = (t: Transaction) => formatMonth(t.date.slice(0, 7))

/** The books of the accounts in one currency. Opens with the Philippine ones if there are any. */
export default function Ledgers() {
  const accounts = useAccountDetails()
  const [chosenCurrency, setCurrency] = useState<string | null>(null)
  const [accountId, setAccountId] = useState('')
  const [open, setOpen] = useState<'new' | Transaction | null>(null)

  const currencies = [...new Set(accounts.data?.map((account) => account.currency))].sort()
  const currency = chosenCurrency ?? (currencies.includes('PHP') ? 'PHP' : (currencies[0] ?? 'PHP'))
  const inCurrency = accounts.data?.filter((account) => account.currency === currency) ?? []
  const shown = inCurrency.filter((account) => !accountId || account.id === accountId)
  const query = useTransactions({ currency, accountIds: accountId ? [accountId] : [] })
  const flow = query.data?.pages[0]?.flows[0]

  const edit = useCallback((transaction: Transaction) => setOpen(transaction), [])
  const columns = useMemo(() => [...COLUMNS, editColumn(edit)], [edit])
  const money = (amount: string) => formatMoney({ amount, currency })

  return (
    <>
      <PageHeader title="Ledgers">
        <button type="button" className={controls.button} onClick={() => setOpen('new')}>
          Add transaction
        </button>
      </PageHeader>
      {accounts.data && query.data ? (
        <>
          <Toolbar>
            <SelectField
              label="Currency"
              value={currency}
              onChange={(value) => {
                setCurrency(value)
                setAccountId('')
              }}
            >
              {(currencies.length ? currencies : [currency]).map((code) => (
                <option key={code}>{code}</option>
              ))}
            </SelectField>
            <SelectField label="Account" value={accountId} onChange={setAccountId}>
              <option value="">All {currency} accounts</option>
              {inCurrency.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </SelectField>
          </Toolbar>
          <div className={query.isPlaceholderData ? styles.stale : undefined} aria-busy={query.isPlaceholderData}>
            {shown.length > 0 && (
              <Summary
                cards={[
                  {
                    key: 'flow',
                    figures: [
                      ['Opening balance', money(addAmounts('0.00', ...shown.map((account) => account.openingBalance)))],
                      ['In', money(flow?.in ?? '0.00')],
                      ['Out', money(flow?.out ?? '0.00')],
                      // Not spending or income, but part of what leads to the balance.
                      ...(flow?.moved === undefined ? [] : [['Transfers', money(flow.moved)] as [string, string]]),
                      ['Balance', money(addAmounts('0.00', ...shown.map((account) => account.balance)))],
                    ],
                  },
                  ...(shown.length > 1
                    ? [
                        {
                          key: 'accounts',
                          figures: shown.map((account): [string, string] => [account.name, money(account.balance)]),
                        },
                      ]
                    : []),
                ]}
              />
            )}
            <PagedList
              label="Ledger"
              noun={['transaction', 'transactions']}
              columns={columns}
              query={query}
              labelOf={monthOf}
              emptyText={inCurrency.length ? 'No transactions yet.' : `No ${currency} accounts yet.`}
            />
          </div>
        </>
      ) : (
        <LoadState
          failed={accounts.isError || query.isError}
          onRetry={() => void Promise.all([accounts.refetch(), query.refetch()])}
        />
      )}
      {open && (
        <TransactionDialog
          transaction={open === 'new' ? undefined : open}
          accountId={accountId || inCurrency.find((account) => account.isMine)?.id}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  )
}
