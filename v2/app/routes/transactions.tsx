import { useCallback, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { AccountHeader, mainCurrency, type AccountView } from '../components/AccountHeader.tsx'
import { TransactionDialog, type TransactionStart } from '../components/BookDialogs.tsx'
import { useSearch } from '../components/Controls.tsx'
import { DataList, toEntries } from '../components/DataList.tsx'
import { useCategoryChoices } from '../components/filters.ts'
import { Icon } from '../components/Icon.tsx'
import { Money } from '../components/Money.tsx'
import { LoadState, PageHeader } from '../components/Page.tsx'
import { countText, useNextPage } from '../components/PagedList.tsx'
import listStyles from '../components/PagedList.module.css'
import { ChoiceList, Chips } from '../components/Sheet.tsx'
import { Suggested } from '../components/Suggested.tsx'
import { lineClass, lineColumns, lineDetails, toLines, type Line } from '../components/transactionLines.tsx'
import { formatDayHeading, formatMonth, today } from '../data/dates.ts'
import { CURRENCIES, formatMoney, type Money as Value } from '../data/money.ts'
import { useAccountSummary, useAccounts, useSavesBooks, useTransactions } from '../data/queries.ts'
import { MOST_SUGGESTED_PAIRS } from '../data/transfer-types.ts'
import { useTransferSuggestions } from '../data/transfers.ts'
import type { Transaction } from '../data/types.ts'
import styles from './transactions.module.css'

/** The month in the address, if it is one. */
const monthAsked = (text: string | null) => (text && /^\d{4}-(0[1-9]|1[0-2])$/.test(text) ? text : undefined)

const NOUN: [string, string] = ['transaction', 'transactions']

/** The sum of a day, for each currency apart. */
function DaySum({ totals, once }: { totals: Value[]; once: boolean }) {
  return (
    <span>
      {totals.map((total, i) => (
        <span key={total.currency}>
          {i > 0 && ' · '}
          <Money once={once} signed money={total} />
        </span>
      ))}
    </span>
  )
}

/** Says that pairs wait for an answer, and leads to them. */
function Pairs({ count }: { count: number }) {
  return (
    <Link to="/transfers" className={styles.pairs}>
      <span>
        {count === 1
          ? '1 pair looks like a transfer'
          : `${count}${count === MOST_SUGGESTED_PAIRS ? ' or more' : ''} pairs look like transfers`}
      </span>
      <Icon name="next" />
    </Link>
  )
}

export default function Transactions() {
  const { text, setText, search } = useSearch()
  // Empty is all accounts.
  const [accountId, setAccountId] = useState('')
  // Another page can lead here with what to show: the categories, like "See transactions" in Categories,
  // and also a currency and a month, for the payments behind a figure of Cash Flow.
  const [asked, setAsked] = useSearchParams()
  const [categoryIds, setChosenCategoryIds] = useState(() => asked.getAll('category'))
  const currency = CURRENCIES.find((known) => known === asked.get('currency'))
  const month = monthAsked(asked.get('month'))
  const [view, setView] = useState<AccountView>('flow')
  const [open, setOpen] = useState<{ transaction?: Transaction; start: TransactionStart } | null>(null)
  const savesBooks = useSavesBooks()
  const { data: accounts = [] } = useAccounts()
  const categories = useCategoryChoices({ withNone: true })
  const accountIds = useMemo(() => (accountId ? [accountId] : []), [accountId])
  const query = useTransactions({ search, accountIds, categoryIds, currency, month })
  const { onEndReached, failed } = useNextPage(query)
  // The header is of now, also while the list is of another month.
  const thisMonth = today().slice(0, 7)
  const summary = useAccountSummary({ accountId: accountId || undefined, month: thisMonth })
  // Not the figures of the account that was shown before.
  const current = summary.isPlaceholderData ? undefined : summary.data
  const pairs = useTransferSuggestions({ enabled: savesBooks }).data
  const first = query.data?.pages[0]

  const items = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data])
  // With one account, its amounts leave the code to the header. Not while the rows are still others.
  const once = accountId !== '' && items.every((t) => t.accountId === accountId)
  const account = accounts.find(({ id }) => id === accountId)
  const suggested = useMemo(() => new Set(pairs?.flatMap((pair) => [pair.out.id, pair.in.id])), [pairs])
  const openWith = useCallback(
    (transaction: Transaction, start: TransactionStart) => setOpen({ transaction, start }),
    [setOpen],
  )
  const options = useMemo(
    () => ({ once, suggested, onOpen: savesBooks ? openWith : undefined }),
    [once, suggested, savesBooks, openWith],
  )
  const columns = useMemo(() => lineColumns(options), [options])

  // A day can reach over two pages. Its sum is of everything, so it is left out while only part is shown.
  const filtered = Boolean(search || categoryIds.length || currency || month)
  const entries = useMemo(() => {
    const now = today()
    const headingOf = (date: string) => formatDayHeading(date, now)
    const days = new Map(
      query.data?.pages.flatMap((page) => page.days).map((day) => [headingOf(day.date), day.totals]),
    )
    return toEntries<Line>(toLines(items), {
      labelOf: (line) => headingOf(line.t.date),
      summaryOf: (label) => {
        const totals = filtered ? undefined : days.get(label)
        return totals && <DaySum totals={totals} once={once} />
      },
    })
  }, [items, query.data, filtered, once])

  function changeAddress(name: 'category' | 'currency', value?: string) {
    if ((asked.get(name) ?? undefined) === value) return
    const next = new URLSearchParams(asked)
    if (value) next.set(name, value)
    else next.delete(name)
    setAsked(next, { replace: true, preventScrollReset: true })
  }
  function setCategoryIds(ids: string[]) {
    setChosenCategoryIds(ids)
    // The address said what to show on arriving. It must not bring that back after another choice.
    changeAddress('category')
  }
  function chooseAccount(id: string) {
    setAccountId(id)
    changeAddress('currency')
  }

  const balances = new Map(summary.data?.balances.map((one) => [one.accountId, one.balance]))
  const currencies = [...new Set(accounts.map((one) => one.currency))].sort()
  const main = current && mainCurrency(current)

  return (
    <>
      <PageHeader
        title="Transactions"
        short={main && formatMoney({ amount: main.balance, currency: main.currency })}
        choice={{
          label: 'Account',
          value: account?.name ?? 'All accounts',
          title: 'Which account?',
          about: 'With the balance now. Currencies are never added up.',
          options: (close) => (
            <ChoiceList
              options={[
                { id: '', label: 'All accounts' },
                ...accounts.map((one) => {
                  const balance = balances.get(one.id)
                  return {
                    id: one.id,
                    label: one.name,
                    detail: balance ? formatMoney({ amount: balance, currency: one.currency }) : one.currency,
                  }
                }),
              ]}
              selected={accountId}
              onChoose={(id) => {
                chooseAccount(id)
                close()
              }}
            />
          ),
        }}
        search={{
          label: 'Search descriptions',
          value: text,
          onChange: setText,
          currency: account ? { currency: account.currency, currencies: [account.currency] } : undefined,
        }}
        filter={{
          active: [
            ...categories.filter(({ id }) => categoryIds.includes(id)).map(({ label }) => label),
            ...(currency ? [currency] : []),
            ...(month ? [formatMonth(month)] : []),
          ],
          onClear: () => {
            // All at once: one change of the address would undo the other.
            setChosenCategoryIds([])
            setAsked({}, { replace: true, preventScrollReset: true })
          },
          children: (
            <>
              <Chips label="Category" allLabel="All categories" options={categories} selected={categoryIds} onChange={setCategoryIds} />
              {!accountId && currencies.length > 1 && (
                // One at a time: the last one that is tapped.
                <Chips
                  label="Currency"
                  allLabel="All currencies"
                  options={currencies.map((one) => ({ id: one, label: one }))}
                  selected={currency ? [currency] : []}
                  onChange={(chosen) => changeAddress('currency', chosen.at(-1))}
                />
              )}
            </>
          ),
        }}
        add={savesBooks ? { label: 'Add transaction', onClick: () => setOpen({ start: 'edit' }) } : undefined}
      >
        {!text && accounts.length > 0 && !summary.isError && (
          <AccountHeader
            summary={current}
            month={thisMonth}
            accounts={accounts}
            accountId={accountId}
            onAccount={chooseAccount}
            view={view}
            onView={setView}
          />
        )}
      </PageHeader>
      {!text && summary.isError && <LoadState failed onRetry={() => void summary.refetch()} />}
      {!text && !accountId && pairs && pairs.length > 0 && <Pairs count={pairs.length} />}
      {savesBooks && <Suggested />}
      {first ? (
        <div className={accountId && !once ? listStyles.stale : undefined}>
          {/* The header is of the whole account, so what a search or a filter finds is summed here. */}
          {(text || filtered) && (
            <p className={listStyles.count} aria-live="polite">
              <span>{countText(first.payments, NOUN)}</span>
              {first.totals.length > 0 &&
                `: ${first.totals.map((total) => formatMoney(total, { signed: true })).join(' · ')}`}
            </p>
          )}
          <DataList
            label="Transactions"
            columns={columns}
            entries={entries}
            rowOf={(line) => lineDetails(line, options)}
            classOf={lineClass}
            emptyText={search || accountId || filtered ? 'No transactions match.' : 'No transactions yet.'}
            onEndReached={onEndReached}
          />
          {failed}
          {!text && !filtered && first.payments > 0 && <p className={listStyles.count}>{countText(first.payments, NOUN)}</p>}
        </div>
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
