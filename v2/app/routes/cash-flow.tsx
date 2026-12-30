import { useMemo, useRef, useState, type MouseEvent } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { CashFlowGraph, nextView, type GraphView } from '../components/CashFlowGraph.tsx'
import { useSearch } from '../components/Controls.tsx'
import { foundText, useCurrencyChoice } from '../components/currency.ts'
import { DataList, type Column, type Entry, type RowDetails } from '../components/DataList.tsx'
import { RowButtons, useFavouriteLines } from '../components/favourites.tsx'
import { kindAndCategory } from '../components/headings.ts'
import { Icon } from '../components/Icon.tsx'
import { Amount, Money } from '../components/Money.tsx'
import { MonthChoice } from '../components/MonthChoice.tsx'
import { Figure, headerButton, Hero, LoadState, PageHeader, Problem } from '../components/Page.tsx'
import listStyles from '../components/PagedList.module.css'
import { Chips } from '../components/Sheet.tsx'
import { addMonths, formatMonth, formatShortMonth, today } from '../data/dates.ts'
import {
  absolute,
  addAmounts,
  formatMoney,
  formatPercent,
  negate,
  percentOf,
  percentText,
  signOf,
  splitMoney,
  subtract,
  totalsByCurrency,
} from '../data/money.ts'
import { useAccounts, useCashFlow, useCashFlowMonths, useCategories } from '../data/queries.ts'
import type { CashFlowLine, Kind } from '../data/types.ts'
import styles from './cash-flow.module.css'

/** The name under which lines without a category come. */
const UNCATEGORIZED = 'Uncategorized'

/**
 * How an amount stands in a stacked row: what something cost has its minus, and money that came in
 * has a "+". So a refund that is larger than the spending has one too.
 */
const shown = (kind: Kind, amount: string) => ({ amount, signed: kind !== 'spending' || signOf(amount) > 0 })

const nameOf = (line: CashFlowLine) => (line.ownerName ? `${line.item} (${line.ownerName})` : line.item)

const COLUMNS: Column<CashFlowLine>[] = [
  { header: 'Item', width: 'minmax(0, 1fr)', phone: 'title', cell: nameOf },
  { header: 'Type', width: '100px', phone: 'hidden', cell: (line) => (line.kind === 'income' ? 'Income' : 'Spending') },
  {
    header: 'Amount',
    width: '180px',
    phone: 'hidden',
    end: true,
    cell: (line) => (
      <span className={styles.amount}>
        <Money once money={line.money} signed />
      </span>
    ),
  },
  {
    header: 'Paid or received',
    width: '0',
    phone: 'value',
    stackedOnly: true,
    cell: (line) => {
      const { amount, signed } = shown(line.kind, line.money.amount)
      return (
        <Amount
          once
          signed={signed}
          money={{ amount, currency: line.money.currency }}
          tone={signed && signOf(amount) > 0 ? 'in' : undefined}
        />
      )
    },
  },
]

const currencyOf = (line: CashFlowLine) => line.money.currency
const sumOf = (lines: CashFlowLine[]) => addAmounts('0.00', ...lines.map((line) => line.money.amount))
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

/** The larger amount first. */
const largestFirst = (a: string, b: string) => signOf(subtract(b, a))

/** How far a pointer may move between down and up and still have tapped. */
const TAP_SLOP = 10

/** The month that an address asks for, if it is one and has begun. */
function askedMonth(asked: string | null, thisMonth: string) {
  return asked && /^(19|20)\d\d-(0[1-9]|1[0-2])$/.test(asked) && asked <= thisMonth ? asked : thisMonth
}

export default function CashFlow() {
  // Another address starts the page anew, so the menu does not keep the month that a link asked for.
  const { search } = useLocation()
  return <CashFlowPage key={search} />
}

function CashFlowPage() {
  const thisMonth = today().slice(0, 7)
  // Home leads here with the currency that it shows, the report by month also with a month.
  const [asked] = useSearchParams()
  const [month, setMonth] = useState(() => askedMonth(asked.get('month'), thisMonth))
  const [view, setView] = useState<GraphView>('flow')
  const { text, setText, search } = useSearch()
  // The filter is by category, and what it asks for are the items in them.
  const [chosen, setChosen] = useState<string[]>([])
  const [opened, setOpened] = useState<string[]>([])
  const navigate = useNavigate()
  const { data: categories } = useCategories()
  const names = useMemo(() => [...new Set(categories?.map((one) => one.category))].sort((a, b) => a.localeCompare(b)), [categories])
  const options = useMemo(
    () => [
      ...names.map((name) => ({ id: name, label: name })),
      ...(names.length ? [{ id: UNCATEGORIZED, label: 'No category' }] : []),
    ],
    [names],
  )
  const categoryIds = useMemo(
    () => [
      ...(chosen.includes(UNCATEGORIZED) ? ['none'] : []),
      ...(categories?.filter((one) => chosen.includes(one.category)).map((one) => one.id) ?? []),
    ],
    [categories, chosen],
  )
  const { data, isError, isPlaceholderData, refetch } = useCashFlow({ month, search, categoryIds, hideZero: true })
  const year = month.slice(0, 4)
  const history = useCashFlowMonths({ from: `${year}-01`, until: `${year}-12`, categoryIds })
  // Not those of the year or filter before, which would read as months with nothing.
  const months = history.isPlaceholderData ? undefined : history.data
  const { data: accounts } = useAccounts()
  const found = data?.lines.map(currencyOf) ?? []
  // Going to another month never changes the currency: each one that there is an account in stays, also
  // where the month or the filter leaves nothing in it. Only a search offers just those with a match.
  const choice = useCurrencyChoice(
    search ? found : [...found, ...(accounts?.map((account) => account.currency) ?? [])],
    asked.get('currency'),
  )
  const { currency, currencies, setCurrency } = choice
  const lines = useMemo(() => data?.lines.filter((line) => line.money.currency === currency), [data, currency])

  const favourites = useFavouriteLines({
    list: 'cash-flow',
    lines,
    currencyOf,
    headingOf: kindAndCategory,
    summaryOf,
  })
  const { buttons, actions, top } = favourites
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

  // Of the whole month, also while a search leaves some of it out.
  const whole = months?.find((one) => one.month === month && one.currency === currency)
  const shareOf = (kind: Kind, amount: string) => {
    if (!whole) return null
    const [part, all] = kind === 'spending' ? [negate(amount), negate(whole.spending)] : [amount, whole.income]
    return signOf(part) < 0 || signOf(all) <= 0 ? null : percentText(part, all)
  }

  const rowOf = (line: CashFlowLine): RowDetails => {
    const { amount, signed } = shown(line.kind, line.money.amount)
    const share = formatPercent(shareOf(line.kind, line.money.amount))
    return {
      name: nameOf(line),
      about: formatMoney({ amount, currency: line.money.currency }, { signed }),
      facts:
        line.kind === 'spending'
          ? [
              ['Share of spending', share],
              ['Transactions', String(line.count)],
            ]
          : [['Share of income', share]],
      actions: [
        ...actions(line),
        {
          label: 'See transactions',
          onSelect: () => {
            const query = new URLSearchParams({ category: line.categoryId ?? 'none', currency: line.money.currency, month })
            void navigate(`/transactions?${query}`)
          },
        },
      ],
    }
  }

  // On a phone: favourites, then the spending by category with the largest first, then the income.
  function phoneEntries(): Entry<CashFlowLine>[] {
    if (!lines || !currency) return []
    const rest = lines.filter((line) => !top.some((one) => one.id === line.id))
    const spending = rest.filter((line) => line.kind === 'spending')
    const income = rest.filter((line) => line.kind === 'income').sort((a, b) => largestFirst(a.money.amount, b.money.amount))
    const sum = (kind: Kind, amount: string) => {
      const value = shown(kind, amount)
      return <Money once signed={value.signed && kind === 'spending'} money={{ amount: value.amount, currency }} />
    }
    // What is searched or filtered for is not behind a tap.
    const allOpen = Boolean(search || categoryIds.length)
    const groups = [...new Set(spending.map((line) => line.category))]
      .map((category) => {
        const own = spending
          .filter((line) => line.category === category)
          .sort((a, b) => largestFirst(negate(a.money.amount), negate(b.money.amount)))
        return { category, own, total: sumOf(own) }
      })
      .sort((a, b) => largestFirst(negate(a.total), negate(b.total)))

    return [
      // The heading of the favourites and their rows, as in the table.
      ...(top.length ? favourites.entries.slice(0, top.length + 1) : []),
      ...(spending.length
        ? [
            {
              type: 'group' as const,
              key: 'spending',
              label: 'Spending',
              summary: allOpen ? sum('spending', sumOf(spending)) : 'Tap a category for its items',
            },
          ]
        : []),
      ...groups.flatMap(({ category, own, total }): Entry<CashFlowLine>[] => {
        const open = allOpen || opened.includes(category)
        const all = whole ? negate(whole.spending) : '0'
        return [
          {
            type: 'fold',
            key: `fold:${category}`,
            label: category === UNCATEGORIZED ? 'No category' : category,
            value: sum('spending', total),
            share: Math.max(0, Math.min(percentOf(negate(total), all), 100)),
            open,
            onToggle: () =>
              setOpened((now) => (now.includes(category) ? now.filter((one) => one !== category) : [...now, category])),
          },
          ...(open ? own.map((line) => ({ type: 'row' as const, key: line.id, item: line, indent: true })) : []),
        ]
      }),
      ...(income.length
        ? [{ type: 'group' as const, key: 'income', label: 'Income', summary: sum('income', sumOf(income)) }]
        : []),
      ...income.map((line) => ({ type: 'row' as const, key: line.id, item: line })),
    ]
  }

  // With nothing in the currency there is still a figure, of nothing, with its graphs and its swipe.
  const nothing = !search && currency ? { currency, income: '0.00', spending: '0.00', net: '0.00' } : undefined
  const total = data?.totals.find((one) => one.currency === currency) ?? nothing
  const net = total && { amount: absolute(total.net), currency: total.currency }
  const negative = total !== undefined && signOf(total.net) < 0

  // A tap on the green area changes the graph; a swipe goes to another month and must not.
  const pressed = useRef<{ x: number; y: number } | null>(null)
  function tap(event: MouseEvent<HTMLDivElement>) {
    const from = pressed.current
    pressed.current = null
    const target = event.target as Element
    // Not from a sheet opened there, which stands elsewhere in the document, nor from a button.
    if (!event.currentTarget.contains(target) || target.closest('button, a')) return
    if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > TAP_SLOP) return
    setView(nextView)
  }

  const stale = isPlaceholderData ? styles.stale : ''
  const firstMonth = data?.firstMonth ?? month
  const canGoBack = data !== undefined && month > data.firstMonth
  const canGoOn = month < thisMonth
  const back = () => canGoBack && setMonth(addMonths(month, -1))
  const on = () => canGoOn && setMonth(addMonths(month, 1))

  return (
    <>
      <PageHeader
        title="Cash Flow"
        short={net && `${splitMoney(net).join('')} ${negative ? 'short' : 'kept'}`}
        choice={{
          label: 'Month',
          value: year === thisMonth.slice(0, 4) ? formatShortMonth(month) : formatMonth(month),
          title: 'Which month?',
          options: (close) => (
            <MonthChoice
              month={month}
              firstMonth={firstMonth < month ? firstMonth : month}
              thisMonth={thisMonth}
              currency={currency}
              categoryIds={categoryIds}
              onChoose={(one) => {
                setMonth(one)
                close()
              }}
            />
          ),
        }}
        search={{ label: 'Search items', value: text, onChange: setText, currency: choice }}
        filter={{
          active: options.filter(({ id }) => chosen.includes(id)).map(({ label }) => label),
          onClear: () => setChosen([]),
          children: (
            <Chips label="Category" allLabel="All categories" options={options} selected={chosen} onChange={setChosen} />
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
          <div
            className={`${styles.figure} ${stale}`}
            aria-busy={isPlaceholderData}
            onPointerDown={(event) => (pressed.current = { x: event.clientX, y: event.clientY })}
            onClick={tap}
          >
            <Hero
              expandable
              onSwipe={(by) => (by < 0 ? back() : on())}
              canSwipe={(by) => (by < 0 ? canGoBack : canGoOn)}
              at={Number(month.replace('-', ''))}
            >
              <Figure
                currencies={currencies}
                onCurrency={setCurrency}
                dots={false}
                figures={[{ money: net, words: negative ? 'more out than in' : 'kept' }]}
              />
              <CashFlowGraph
                view={view}
                onView={setView}
                total={total}
                lines={lines ?? []}
                month={month}
                thisMonth={thisMonth}
                firstMonth={data.firstMonth}
                months={months}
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
        <div className={`${styles.list} ${stale}`} aria-busy={isPlaceholderData}>
          {text ? (
            <p className={listStyles.count} aria-live="polite">
              {foundText(found, choice, ['item', 'items'])}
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
            stackedEntries={phoneEntries()}
            rowOf={rowOf}
            emptyText={data.lines.length && currency ? `Nothing in ${currency} this month.` : 'Nothing this month.'}
          />
        </div>
      ) : (
        <LoadState failed={isError} onRetry={() => void refetch()} />
      )}
    </>
  )
}
