import { useCallback, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { AccountHeader, inOrder, mainCurrency, type AccountView } from '../components/AccountHeader.tsx'
import { PaymentDrawer, type TransactionStart } from '../components/PaymentDrawer.tsx'
import { useSearch } from '../components/Controls.tsx'
import { DataList, toEntries } from '../components/DataList.tsx'
import { DaySum } from '../components/DaySum.tsx'
import { useCategoryChoices } from '../components/filters.ts'
import { Icon } from '../components/Icon.tsx'
import { looseAccount, NOT_IN_ACCOUNT, NOT_IN_ACCOUNT_LABEL } from '../components/looseAccount.ts'
import { LooseList } from '../components/LooseList.tsx'
import { LoadState, PageHeader } from '../components/Page.tsx'
import { countText, useNextPage } from '../components/PagedList.tsx'
import listStyles from '../components/PagedList.module.css'
import { ChoiceList, Chips } from '../components/Sheet.tsx'
import { Suggested } from '../components/Suggested.tsx'
import { dateOf, lineClass, lineColumns, lineDetails, toLines, type Line } from '../components/transactionLines.tsx'
import { formatDayHeading, formatMonth, today } from '../data/dates.ts'
import { CURRENCIES, formatMoney } from '../data/money.ts'
import { useAccountSummary, useAccounts, useAddsPayments, useLooseEntries, useSavesBooks, useTransactions } from '../data/queries.ts'
import { MOST_SUGGESTED_PAIRS } from '../data/transfer-types.ts'
import { useTransferSuggestions } from '../data/transfers.ts'
import type { LooseEntry, Transaction } from '../data/types.ts'
import styles from './transactions.module.css'

/** The month in the address, if it is one. */
const monthAsked = (text: string | null) => (text && /^\d{4}-(0[1-9]|1[0-2])$/.test(text) ? text : undefined)

const NOUN: [string, string] = ['transaction', 'transactions']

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
  // Empty is all accounts, and NOT_IN_ACCOUNT is what is in none. The chosen one is asked for, and
  // the page goes on showing the one before until all of it is here, so that nothing flickers.
  const [chosenId, setChosenId] = useState('')
  const [accountId, setAccountId] = useState('')
  // Another page can lead here with what to show: the categories, like "See transactions" in Categories,
  // and also a currency and a month, for the payments behind a figure of Cash Flow.
  const [asked, setAsked] = useSearchParams()
  const [categoryIds, setChosenCategoryIds] = useState(() => asked.getAll('category'))
  const currency = CURRENCIES.find((known) => known === asked.get('currency'))
  const month = monthAsked(asked.get('month'))
  // Only the placeholders that the bank's record has not replaced yet. The old address /notes leads here.
  const notes = asked.get('notes') === 'open' ? 'open' : undefined
  const [view, setView] = useState<AccountView>('flow')
  const [open, setOpen] = useState<{ transaction?: Transaction; entry?: LooseEntry; start: TransactionStart } | null>(null)
  const savesBooks = useSavesBooks()
  const addsPayments = useAddsPayments()
  const navigate = useNavigate()
  const { data: accounts = [] } = useAccounts()
  const categories = useCategoryChoices({ withNone: true })
  const isLoose = accountId === NOT_IN_ACCOUNT
  const looseChosen = chosenId === NOT_IN_ACCOUNT
  // While what is in no account is on its way, the account before stays asked for.
  const listedId = looseChosen ? (isLoose ? '' : accountId) : chosenId
  const accountIds = useMemo(() => (listedId ? [listedId] : []), [listedId])
  const query = useTransactions({ search, accountIds, categoryIds, currency, month, notes }, { enabled: !looseChosen })
  const looseQuery = useLooseEntries({ search, categoryIds, currency, month }, { enabled: looseChosen })
  // All that is in no account, for the header and the choice, whatever the list is filtered by.
  const allLoose = useLooseEntries({})
  const loose = allLoose.data?.pages[0]
  const { onEndReached, failed } = useNextPage(query)
  // The header is of now, also while the list is of another month.
  const thisMonth = today().slice(0, 7)
  const summary = useAccountSummary({ accountId: accountIds[0], month: thisMonth })
  const current = summary.data
  const list = looseChosen ? looseQuery : query
  const arrived = [summary, list].every((one) => one.isError || (one.data !== undefined && !one.isPlaceholderData))
  if (arrived && accountId !== chosenId) setAccountId(chosenId)
  const pairs = useTransferSuggestions({ enabled: savesBooks }).data
  const first = query.data?.pages[0]

  const items = useMemo(() => query.data?.pages.flatMap((page) => page.items) ?? [], [query.data])
  // With one account, its amounts leave the code to the header.
  const once = accountId !== '' && items.every((one) => one.accountId === accountId)
  const account = accounts.find(({ id }) => id === accountId)
  const suggested = useMemo(() => new Set(pairs?.flatMap((pair) => [pair.out.id, pair.in.id])), [pairs])
  const openWith = useCallback(
    (transaction: Transaction, start: TransactionStart) => setOpen({ transaction, start }),
    [setOpen],
  )
  const openEntry = useCallback((entry: LooseEntry, start: TransactionStart) => setOpen({ entry, start }), [setOpen])
  const options = useMemo(
    () => ({
      once,
      suggested,
      // Also with the sample books, which go on as if it were saved: a row without it has nothing to hold for.
      onOpen: openWith,
    }),
    [once, suggested, openWith],
  )
  const columns = useMemo(() => lineColumns(options), [options])

  // A day can reach over two pages. Its sum is of everything, so it is left out while only part is shown.
  const filtered = Boolean(search || categoryIds.length || currency || month || notes)
  const entries = useMemo(() => {
    const now = today()
    const headingOf = (date: string) => formatDayHeading(date, now)
    const days = new Map(
      query.data?.pages.flatMap((page) => page.days).map((day) => [headingOf(day.date), day.totals]),
    )
    return toEntries<Line>(toLines(items), {
      labelOf: (line) => headingOf(dateOf(line)),
      summaryOf: (label) => {
        const totals = filtered ? undefined : days.get(label)
        return totals && <DaySum totals={totals} once={once} />
      },
    })
  }, [items, query.data, filtered, once])

  function changeAddress(name: 'category' | 'currency' | 'notes', value?: string) {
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
    setChosenId(id)
    changeAddress('currency')
  }

  const balances = new Map(summary.data?.balances.map((one) => [one.accountId, one.balance]))
  const looseTotals = loose && inOrder(loose.totals)
  const currencies = [...new Set((isLoose ? (looseTotals ?? []) : accounts).map((one) => one.currency))].sort()
  const main = current && mainCurrency(current)
  const short = isLoose
    ? looseTotals?.[0] && formatMoney(looseTotals[0], { signed: true })
    : main && formatMoney({ amount: main.balance, currency: main.currency })
  // What the header is made of could not be loaded.
  const headerFailed = isLoose ? allLoose.isError : summary.isError

  return (
    <>
      <PageHeader
        title="Transactions"
        short={short}
        choice={{
          label: 'Account',
          value: isLoose ? NOT_IN_ACCOUNT_LABEL : (account?.name ?? 'All accounts'),
          title: 'Which account?',
          // A long name does not fit beside the title, so every name stands below it.
          below: true,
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
                {
                  id: NOT_IN_ACCOUNT,
                  label: NOT_IN_ACCOUNT_LABEL,
                  about: 'Lent, owed or paid ahead',
                  detail: loose && countText(loose.total, ['entry', 'entries']),
                },
              ]}
              selected={chosenId}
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
        combine
        filter={{
          active: [
            ...categories.filter(({ id }) => categoryIds.includes(id)).map(({ label }) => label),
            ...(currency ? [currency] : []),
            ...(month ? [formatMonth(month)] : []),
            ...(notes ? ['Open notes'] : []),
          ],
          onClear: () => {
            // All at once: one change of the address would undo the other.
            setChosenCategoryIds([])
            setAsked({}, { replace: true, preventScrollReset: true })
          },
          children: (
            <>
              <Chips label="Category" allLabel="All categories" options={categories} selected={categoryIds} onChange={setCategoryIds} />
              {!isLoose && (
                <Chips
                  label="Notes"
                  allLabel="All transactions"
                  options={[{ id: 'open', label: 'Open notes' }]}
                  selected={notes ? [notes] : []}
                  onChange={(chosen) => changeAddress('notes', chosen[0])}
                />
              )}
              {(!accountId || isLoose) && currencies.length > 1 && (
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
        add={
          addsPayments
            ? {
                label: 'Add transaction',
                onClick: () => setOpen({ start: 'edit' }),
                menu: {
                  label: 'More ways to add',
                  hint: 'Hold + to import a file',
                  entries: [
                    { label: 'Add transaction', onSelect: () => setOpen({ start: 'edit' }) },
                    { label: 'Import transactions', onSelect: () => void navigate('/import') },
                  ],
                },
              }
            : undefined
        }
      >
        {!text && (accounts.length > 0 || isLoose) && !headerFailed && (
          <AccountHeader
            loose={loose?.totals}
            summary={current}
            month={thisMonth}
            accounts={accounts}
            accountId={accountId}
            chosenId={chosenId}
            onAccount={chooseAccount}
            view={view}
            onView={setView}
          />
        )}
      </PageHeader>
      {!text && headerFailed && <LoadState failed onRetry={() => void (isLoose ? allLoose : summary).refetch()} />}
      {!text && !accountId && pairs && pairs.length > 0 && <Pairs count={pairs.length} />}
      {savesBooks && !isLoose && <Suggested />}
      {isLoose ? (
        <div className={filtered ? undefined : styles.list}>
          <LooseList query={looseQuery} filtered={filtered} onOpen={openEntry} />
        </div>
      ) : first ? (
        <div className={text || filtered ? undefined : styles.list}>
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
          {!text && !filtered && first.payments > 0 && (
            <p className={listStyles.count}>
              <span>{countText(first.payments, NOUN)}</span>
            </p>
          )}
        </div>
      ) : (
        <LoadState failed={query.isError} onRetry={() => void query.refetch()} />
      )}
      {open && (
        <PaymentDrawer
          transaction={open.transaction}
          entry={open.entry}
          start={open.start}
          accountId={isLoose ? looseAccount(currency ?? looseTotals?.[0]?.currency ?? CURRENCIES[0]!) : accountId || undefined}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  )
}
