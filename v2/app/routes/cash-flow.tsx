import { useMemo, useState } from 'react'
import { useSearch, TickField } from '../components/Controls.tsx'
import { foundText, useCurrencyChoice } from '../components/currency.ts'
import { DataList, type Column, type RowDetails } from '../components/DataList.tsx'
import { RowButtons, useFavouriteLines } from '../components/favourites.tsx'
import { useCategoryChoices } from '../components/filters.ts'
import { kindAndCategory } from '../components/headings.ts'
import { Icon } from '../components/Icon.tsx'
import { Money } from '../components/Money.tsx'
import { Figure, headerButton, Hero, LoadState, PageHeader, Problem } from '../components/Page.tsx'
import listStyles from '../components/PagedList.module.css'
import { ChoiceList, Chips } from '../components/Sheet.tsx'
import { addMonths, formatMonth, formatShortMonth, monthsBetween, monthsFrom, today } from '../data/dates.ts'
import { absolute, formatMoney, signOf, splitMoney, totalsByCurrency } from '../data/money.ts'
import { useCashFlow } from '../data/queries.ts'
import type { CashFlowLine } from '../data/types.ts'
import styles from './cash-flow.module.css'

const COLUMNS: Column<CashFlowLine>[] = [
  {
    header: 'Item',
    width: 'minmax(0, 1fr)',
    phone: 'title',
    cell: (line) => (line.ownerName ? `${line.item} (${line.ownerName})` : line.item),
  },
  { header: 'Type', width: '100px', phone: 'detail', cell: (line) => (line.kind === 'income' ? 'Income' : 'Spending') },
  {
    header: 'Amount',
    width: '180px',
    phone: 'value',
    end: true,
    cell: (line) => (
      <strong className={styles.amount}>
        <Money once money={line.money} signed />
      </strong>
    ),
  },
]

const currencyOf = (line: CashFlowLine) => line.money.currency
const sums = (lines: CashFlowLine[]) =>
  totalsByCurrency(lines.map((line) => line.money)).map((sum) => (
    <Money key={sum.currency} once money={sum} signed />
  ))

/** Never the difference between income and spending: favourites can hold both, and then each has its sum. */
function summaryOf(lines: CashFlowLine[]) {
  const income = lines.filter((line) => line.kind === 'income')
  const spending = lines.filter((line) => line.kind === 'spending')
  if (!income.length || !spending.length) return <span>{sums(lines)}</span>
  return (
    <>
      <span>Income {sums(income)}</span>
      <span>Spending {sums(spending)}</span>
    </>
  )
}

export default function CashFlow() {
  const thisMonth = today().slice(0, 7)
  const [month, setMonth] = useState(thisMonth)
  const { text, setText, search } = useSearch()
  const [categoryIds, setCategoryIds] = useState<string[]>([])
  const [hideZero, setHideZero] = useState(false)
  const categories = useCategoryChoices({ withNone: true })
  const { data, isError, isPlaceholderData, refetch } = useCashFlow({ month, search, categoryIds, hideZero })
  const available = data?.lines.map(currencyOf) ?? []
  const choice = useCurrencyChoice(available)
  const { currency, currencies, setCurrency } = choice
  const lines = useMemo(() => data?.lines.filter((line) => line.money.currency === currency), [data, currency])

  const favourites = useFavouriteLines({
    list: 'cash-flow',
    lines,
    currencyOf,
    headingOf: kindAndCategory,
    summaryOf,
  })
  const { buttons, actions } = favourites
  const columns = useMemo(
    (): Column<CashFlowLine>[] => [
      ...COLUMNS,
      {
        header: 'Actions',
        hideHeader: true,
        width: '88px',
        phone: 'action',
        cell: (line) => <RowButtons>{buttons(line)}</RowButtons>,
      },
    ],
    [buttons],
  )

  const rowOf = (line: CashFlowLine): RowDetails => ({
    name: line.ownerName ? `${line.item} (${line.ownerName})` : line.item,
    about: formatMoney(line.money, { signed: true }),
    facts: [
      ['Type', line.kind === 'income' ? 'Income' : 'Spending'],
      ['Category', line.category],
      ['Month', formatMonth(month)],
    ],
    actions: actions(line),
  })

  const total = data?.totals.find((one) => one.currency === currency)
  const net = total && { amount: absolute(total.net), currency: total.currency }
  const words = total && signOf(total.net) < 0 ? 'more out than in' : 'kept'

  const stale = isPlaceholderData ? styles.stale : undefined
  const canGoBack = data !== undefined && month > data.firstMonth
  const canGoOn = month < thisMonth
  const back = () => canGoBack && setMonth(addMonths(month, -1))
  const on = () => canGoOn && setMonth(addMonths(month, 1))
  // This month and all before it that there is something from, newest first.
  const months = monthsFrom(
    data && data.firstMonth < month ? data.firstMonth : month,
    monthsBetween(data && data.firstMonth < month ? data.firstMonth : month, thisMonth) + 1,
  ).reverse()

  return (
    <>
      <PageHeader
        title="Cash Flow"
        short={net && `${splitMoney(net).join('')} ${words}`}
        choice={{
          label: 'Month',
          value: month.slice(0, 4) === thisMonth.slice(0, 4) ? formatShortMonth(month) : formatMonth(month),
          title: 'Which month?',
          options: (close) => (
            <ChoiceList
              options={months.map((one) => ({ id: one, label: formatMonth(one) }))}
              selected={month}
              onChoose={(one) => {
                setMonth(one)
                close()
              }}
            />
          ),
        }}
        search={{ label: 'Search items', value: text, onChange: setText, currency: choice }}
        filter={{
          active: [
            ...categories.filter(({ id }) => categoryIds.includes(id)).map(({ label }) => label),
            ...(hideZero ? ['Hide zero'] : []),
          ],
          onClear: () => {
            setCategoryIds([])
            setHideZero(false)
          },
          children: (
            <>
              <Chips label="Category" allLabel="All categories" options={categories} selected={categoryIds} onChange={setCategoryIds} />
              <div className={styles.tick}>
                <TickField label="Hide zero" value={hideZero} onChange={setHideZero} />
              </div>
            </>
          ),
        }}
        actions={
          // On a phone the figure is swiped instead, and the month is chosen beside the title.
          <span className={styles.arrows}>
            <button
              type="button"
              className={headerButton}
              aria-label="Previous month"
              disabled={!canGoBack}
              onClick={back}
            >
              <Icon name="previous" />
            </button>
            <button type="button" className={headerButton} aria-label="Next month" disabled={!canGoOn} onClick={on}>
              <Icon name="next" />
            </button>
          </span>
        }
      >
        {data && !text && total && net && (
          <div className={stale} aria-busy={isPlaceholderData}>
            <Hero onSwipe={(by) => (by < 0 ? back() : on())}>
              <Figure
                currencies={currencies}
                onCurrency={setCurrency}
                figures={[
                  {
                    money: net,
                    words,
                    lines: [
                      ['Income', <Money key="income" once money={{ amount: total.income, currency: total.currency }} signed />],
                      [
                        'Spending',
                        <Money key="spending" once money={{ amount: total.spending, currency: total.currency }} signed />,
                      ],
                    ],
                  },
                ]}
              />
            </Hero>
          </div>
        )}
      </PageHeader>
      <p className={listStyles.unseen} aria-live="polite">
        {formatMonth(month)}
      </p>
      <Problem error={favourites.error} />
      {data ? (
        // Dimmed while these are still the figures of the month or search before.
        <div className={stale} aria-busy={isPlaceholderData}>
          {text ? (
            <p className={listStyles.count} aria-live="polite">
              {foundText(available, choice, ['item', 'items'])}
            </p>
          ) : (
            <p className={`${listStyles.count} ${listStyles.wideOnly}`}>
              {lines?.length} {lines?.length === 1 ? 'item' : 'items'}
            </p>
          )}
          <DataList
            label="Cash flow"
            columns={columns}
            entries={favourites.entries}
            rowOf={rowOf}
            emptyText="Nothing this month."
          />
        </div>
      ) : (
        <LoadState failed={isError} onRetry={() => void refetch()} />
      )}
    </>
  )
}
