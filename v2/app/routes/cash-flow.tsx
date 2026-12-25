import { useMemo, useRef, useState } from 'react'
import { ChoiceField } from '../components/ChoiceField.tsx'
import { SearchField, TickField, Toolbar, useSearch } from '../components/Controls.tsx'
import controls from '../components/Controls.module.css'
import { DataList, type Column } from '../components/DataList.tsx'
import { RowButtons, useFavouriteLines } from '../components/favourites.tsx'
import { useCategoryChoices } from '../components/filters.ts'
import { kindAndCategory } from '../components/headings.ts'
import { LoadState, PageHeader, Problem, Summary } from '../components/Page.tsx'
import listStyles from '../components/PagedList.module.css'
import { addMonths, formatMonth, today } from '../data/dates.ts'
import { formatMoney, totalsByCurrency } from '../data/money.ts'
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
    cell: (line) => <strong className={styles.amount}>{formatMoney(line.money, { signed: true })}</strong>,
  },
]

const currencyOf = (line: CashFlowLine) => line.money.currency
const sumsText = (lines: CashFlowLine[]) =>
  totalsByCurrency(lines.map((line) => line.money))
    .map((sum) => formatMoney(sum, { signed: true }))
    .join(' · ')

/** Never the difference between income and spending: favourites can hold both, and then each has its sum. */
function summaryOf(lines: CashFlowLine[]) {
  const income = lines.filter((line) => line.kind === 'income')
  const spending = lines.filter((line) => line.kind === 'spending')
  if (!income.length || !spending.length) return <span>{sumsText(lines)}</span>
  return (
    <>
      <span>Income {sumsText(income)}</span>
      <span>Spending {sumsText(spending)}</span>
    </>
  )
}

/** How far a finger moves sideways before it means another month. */
const SWIPE = 50

export default function CashFlow() {
  const thisMonth = today().slice(0, 7)
  const [month, setMonth] = useState(thisMonth)
  const { text, setText, search } = useSearch()
  const [categoryIds, setCategoryIds] = useState<string[]>([])
  const [hideZero, setHideZero] = useState(false)
  const categories = useCategoryChoices({ withNone: true })
  const { data, isError, isPlaceholderData, refetch } = useCashFlow({ month, search, categoryIds, hideZero })
  const touchStart = useRef<number | null>(null)

  const favourites = useFavouriteLines({
    list: 'cash-flow',
    lines: data?.lines,
    currencyOf,
    headingOf: kindAndCategory,
    summaryOf,
  })
  const { buttons } = favourites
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

  const cards = (data?.totals ?? []).map(({ currency, income, spending, net }) => ({
    key: currency,
    figures: [
      ['Income', formatMoney({ amount: income, currency }, { signed: true })],
      ['Spending', formatMoney({ amount: spending, currency }, { signed: true })],
      ['Net', formatMoney({ amount: net, currency }, { signed: true })],
    ] satisfies [string, string][],
  }))

  const canGoBack = data !== undefined && month > data.firstMonth
  const canGoOn = month < thisMonth
  const back = () => canGoBack && setMonth(addMonths(month, -1))
  const on = () => canGoOn && setMonth(addMonths(month, 1))

  function endSwipe(x: number | undefined) {
    if (touchStart.current === null || x === undefined) return
    const moved = x - touchStart.current
    touchStart.current = null
    if (moved > SWIPE) back()
    else if (moved < -SWIPE) on()
  }

  const arrow = (path: string) => (
    <svg className={controls.icon} viewBox="0 0 24 24" aria-hidden="true">
      <path d={path} />
    </svg>
  )

  return (
    <>
      <PageHeader title="Cash Flow">
        <div
          className={styles.months}
          onTouchStart={(event) => (touchStart.current = event.touches[0]?.clientX ?? null)}
          onTouchEnd={(event) => endSwipe(event.changedTouches[0]?.clientX)}
        >
          <button
            type="button"
            className={controls.iconButton}
            aria-label="Previous month"
            disabled={!canGoBack}
            onClick={back}
          >
            {arrow('M15 18l-6-6 6-6')}
          </button>
          <span className={styles.month} aria-live="polite">
            {formatMonth(month)}
          </span>
          <button
            type="button"
            className={controls.iconButton}
            aria-label="Next month"
            disabled={!canGoOn}
            onClick={on}
          >
            {arrow('M9 18l6-6-6-6')}
          </button>
        </div>
      </PageHeader>
      <Toolbar>
        <SearchField label="Search items" value={text} onChange={setText} />
        <ChoiceField
          label="Category"
          allLabel="All categories"
          choices={categories}
          selected={categoryIds}
          onChange={setCategoryIds}
        />
        <TickField label="Hide zero" value={hideZero} onChange={setHideZero} />
      </Toolbar>
      <Problem error={favourites.error} />
      {data ? (
        // Dimmed while these are still the figures of the month or search before.
        <div className={isPlaceholderData ? styles.stale : undefined} aria-busy={isPlaceholderData}>
          <Summary cards={cards} />
          <p className={listStyles.count}>
            {data.lines.length} {data.lines.length === 1 ? 'item' : 'items'}
          </p>
          <DataList label="Cash flow" columns={columns} entries={favourites.entries} emptyText="Nothing this month." />
        </div>
      ) : (
        <LoadState failed={isError} onRetry={() => void refetch()} />
      )}
    </>
  )
}
