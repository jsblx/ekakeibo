import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { BudgetDialog } from '../components/BookDialogs.tsx'
import { BudgetGraph, type BudgetView } from '../components/BudgetGraph.tsx'
import { foundText, useCurrencyChoice } from '../components/currency.ts'
import { EditIcon, useSearch } from '../components/Controls.tsx'
import controls from '../components/Controls.module.css'
import { DataList, type Column, type RowDetails } from '../components/DataList.tsx'
import { FavouriteMark, RowButtons, useFavouriteLines } from '../components/favourites.tsx'
import { Amount, Money, type Tone } from '../components/Money.tsx'
import { Figure, Hero, LoadState, PageHeader, Problem } from '../components/Page.tsx'
import listStyles from '../components/PagedList.module.css'
import { Chips } from '../components/Sheet.tsx'
import { addMonths, daysBetween, formatMonthName, monthEnd, monthsFrom, today } from '../data/dates.ts'
import {
  absolute,
  compareToPercent,
  decimalsOf,
  formatMoney,
  negate,
  percentDownText,
  percentOf,
  shareDown,
  signOf,
  splitMoney,
  subtract,
} from '../data/money.ts'
import { useBudgetMonths, useBudgets, useSavesBooks } from '../data/queries.ts'
import { budgetTotals } from '../data/totals.ts'
import type { BudgetLine, BudgetTotal } from '../data/types.ts'
import styles from './budgets.module.css'

/**
 * The colour follows the state, and the words say it too. Both come from the exact amounts; only the
 * number shown is rounded, so 99.8% reads "100%" but is not yet the whole. Spending runs low with
 * less than a quarter of the budget to date left.
 */
function progress({ kind, used, budgetToDate }: BudgetLine) {
  const percent = percentOf(used, budgetToDate)
  const compareTo = (limit: number) => compareToPercent(used, budgetToDate, limit)
  // Nothing received or spent reaches no limit, also where the budget so far is zero.
  const started = compareTo(0) > 0
  if (kind === 'income') {
    if (started && compareTo(100) >= 0) return { percent, tone: styles.good, state: 'Target reached' }
    return { percent, tone: started && compareTo(50) >= 0 ? styles.warning : styles.bad, state: 'Below target' }
  }
  if (!started) return { percent, tone: styles.good, state: '' }
  if (compareTo(100) > 0) return { percent, tone: styles.bad, state: 'Over budget' }
  if (compareTo(100) === 0) return { percent, tone: styles.done, state: 'Fully used' }
  if (compareTo(75) > 0) return { percent, tone: styles.warning, state: 'Running low' }
  return { percent, tone: styles.good, state: '' }
}

/** The colour of what is left in a stacked row. Income is not something to run out of. */
function amountTone(line: BudgetLine): Tone | undefined {
  if (signOf(line.remaining) === 0) return 'done'
  if (line.kind === 'income') return undefined
  const { tone } = progress(line)
  return tone === styles.bad ? 'over' : tone === styles.warning ? 'low' : undefined
}

/** What remains of the budget to date, in words instead of a sign. */
const remainingWords = (kind: BudgetLine['kind'], remaining: string) =>
  signOf(remaining) < 0 ? (kind === 'income' ? 'above plan' : 'over') : kind === 'income' ? 'to come' : 'left'

const remainingText = (kind: BudgetLine['kind'], remaining: string, currency: string) =>
  `${formatMoney({ amount: absolute(remaining), currency })} ${remainingWords(kind, remaining)}`

/** The columns after the name. */
const COLUMNS: Column<BudgetLine>[] = [
  {
    header: 'Budget',
    width: '150px',
    phone: 'hidden',
    cell: (line) => (
      <>
        <span className={styles.amount}>
          <Money once money={{ amount: line.budget, currency: line.currency }} />
        </span>
        <span className={styles.of}>
          accrued <Money once money={{ amount: line.accrued, currency: line.currency }} />
        </span>
      </>
    ),
  },
  {
    header: 'Used of budget to date',
    width: '160px',
    phone: 'hidden',
    end: true,
    cell: (line) => (
      <>
        <strong className={styles.amount}>
          <Money once money={{ amount: line.used, currency: line.currency }} />
        </strong>
        <span className={styles.of}>
          of <Money once money={{ amount: line.budgetToDate, currency: line.currency }} />
        </span>
      </>
    ),
  },
  {
    header: 'Usage and remaining',
    width: '210px',
    phone: 'hidden',
    cell: (line) => {
      const { percent, tone, state } = progress(line)
      return (
        <div className={styles.usage}>
          <span className={styles.progress}>
            <span className={styles.track} aria-hidden="true">
              <span className={`${styles.fill} ${tone}`} style={{ width: `${Math.min(Math.max(percent, 0), 100)}%` }} />
            </span>
            <span className={styles.percent}>
              {percent}%{state && ` · ${state}`}
            </span>
          </span>
          <span className={styles.percent}>
            <Money once money={{ amount: absolute(line.remaining), currency: line.currency }} />{' '}
            {remainingWords(line.kind, line.remaining)}
          </span>
        </div>
      )
    },
  },
  {
    header: 'State',
    width: '0',
    phone: 'detail',
    stackedOnly: true,
    // Over, used up and above plan are already said by the amount.
    cell: (line) => (amountTone(line) === 'low' ? 'Running low' : ''),
  },
  {
    header: 'Left',
    width: '0',
    phone: 'value',
    stackedOnly: true,
    cell: (line) => (
      <Amount
        once
        money={{ amount: absolute(line.remaining), currency: line.currency }}
        tone={amountTone(line)}
        unit={remainingWords(line.kind, line.remaining)}
      />
    ),
  },
]

/** In a heading of the table. The currency is in the header, so the code is not repeated. */
const totalText = ({ currency, used, budgetToDate }: BudgetTotal) => (
  <span key={`${currency} ${used} ${budgetToDate}`}>
    <Money once money={{ amount: used, currency }} /> of <Money once money={{ amount: budgetToDate, currency }} />
  </span>
)

const currencyOf = (line: BudgetLine) => line.currency
/** Income comes last, under one heading: it is not something left to spend. */
const headingOf = (line: BudgetLine) => (line.kind === 'income' ? 'Income' : line.category)
const incomeLast = (a: BudgetLine, b: BudgetLine) => Number(a.kind === 'income') - Number(b.kind === 'income')
const summaryOf = (lines: BudgetLine[]) => (
  <>
    <span className={styles.sums}>
      {budgetTotals(lines).flatMap((total, i) => (i ? [' · ', totalText(total)] : [totalText(total)]))}
    </span>
    {lines.every((line) => line.kind === 'income') && (
      <span className={styles.expected}>expected in {formatMonthName(today().slice(0, 7))}</span>
    )}
  </>
)

const ordinal = (day: number) =>
  `${day}${day % 10 === 1 && day !== 11 ? 'st' : day % 10 === 2 && day !== 12 ? 'nd' : day % 10 === 3 && day !== 13 ? 'rd' : 'th'}`

/** What a tap on a stacked row says: the exact share that is left, what was spent and a sum per day. */
function factsOf(line: BudgetLine, day: string): [string, ReactNode][] {
  const { kind, period, currency, used, budgetToDate, remaining, accrued } = line
  const show = (amount: string) => <Money once money={{ amount, currency }} />
  const month = formatMonthName(day.slice(0, 7))
  const countsFor: [string, ReactNode] = ['Counts for', period === 'yearly' ? `the year, to ${month}` : month]
  const usedOf = (
    <>
      {show(used)} of {show(budgetToDate)}
    </>
  )
  if (kind === 'income') return [['Received', usedOf], ...(period === 'yearly' ? [countsFor] : [])]

  const sign = signOf(remaining)
  const percent = percentDownText(sign < 0 ? negate(remaining) : remaining, budgetToDate)
  const low = amountTone(line) === 'low' ? ' (low is under 25%)' : ''
  // The days after today in this month.
  const end = monthEnd(day.slice(0, 7))
  const days = daysBetween(day, end) - 1
  const facts: [string, ReactNode][] = [['Spent', usedOf]]
  if (percent !== null) facts.push([sign < 0 ? 'Over by' : 'Left', `${percent}%${low}`])
  facts.push(countsFor)
  if (sign > 0 && days > 0) {
    const last = daysBetween(`${day.slice(0, 7)}-01`, end)
    facts.push([`A day until the ${ordinal(last)}`, show(shareDown(remaining, days, decimalsOf(currency)))])
  }
  if (sign !== 0) facts.push(['On an even pace', <>{show(accrued)} by today</>])
  return facts
}

/** For the figure and its graph, which are of all budgets. The list is filtered, they are not. */
const EVERY_BUDGET = { search: '', categoryIds: [] }
/** How many months the graph shows, the current one included. */
const MONTHS = 12

export default function Budgets() {
  const { text, setText, search } = useSearch()
  /** Of the headings of the list. */
  const [groups, setGroups] = useState<string[]>([])
  const [periods, setPeriods] = useState<string[]>([])
  const [open, setOpen] = useState<{ budget?: BudgetLine; remove?: boolean } | null>(null)
  const [view, setView] = useState<BudgetView>('months')
  const savesBooks = useSavesBooks()
  const navigate = useNavigate()
  const day = today()
  const month = day.slice(0, 7)
  const from = addMonths(month, 1 - MONTHS)
  const history = useBudgetMonths({ from, until: month })
  const everything = useBudgets(EVERY_BUDGET)
  // The headings that the list has without filters, in the same order. Each stands for all its budgets.
  const headings = useMemo(
    () => [...new Set([...(everything.data?.lines ?? [])].sort(incomeLast).map(headingOf))],
    [everything.data],
  )
  const chosenGroups = headings.filter((heading) => groups.includes(heading))
  const categoryIds = [
    ...new Set(
      everything.data?.lines.filter((line) => chosenGroups.includes(headingOf(line))).map((line) => line.categoryId),
    ),
  ]
  const { data, isError, refetch } = useBudgets({ search, categoryIds })
  // In all currencies. The type comes before the currency, so that only one with such budgets is shown.
  const matching = useMemo(
    () => data?.lines.filter((line) => !periods.length || periods.includes(line.period)),
    [data, periods],
  )
  const available = matching?.map(currencyOf) ?? []
  // Where the filters match nothing, the figure still stays, in any currency that has budgets.
  const choice = useCurrencyChoice(
    available.length || text ? available : (everything.data?.lines.map(currencyOf) ?? []),
  )
  const { currency, currencies, setCurrency, turn } = choice
  const lines = useMemo(
    () =>
      matching
        ?.filter((line) => line.currency === currency)
        .sort(incomeLast),
    [matching, currency],
  )
  const favourites = useFavouriteLines({ list: 'budgets', lines, currencyOf, headingOf, summaryOf })
  const { buttons, actions, isFavourite, reordering } = favourites
  const edit = useCallback((budget: BudgetLine) => setOpen({ budget }), [])

  const columns = useMemo(
    (): Column<BudgetLine>[] => [
      {
        header: 'Item',
        width: 'minmax(0, 1fr)',
        phone: 'title',
        cell: (line) => (
          <>
            {line.item}
            {isFavourite(line) && <FavouriteMark />}{' '}
            <span className={styles.period}>{line.period === 'yearly' ? 'Yearly' : 'Monthly'}</span>
          </>
        ),
      },
      ...COLUMNS,
      {
        header: 'Actions',
        hideHeader: true,
        width: '88px',
        phone: 'action',
        cell: (line) => (
          <RowButtons>
            {buttons(line)}
            {savesBooks && !reordering && (
              <button
                type="button"
                className={controls.iconButton}
                aria-label={`Edit budget: ${line.item} (${line.currency})`}
                onClick={() => edit(line)}
              >
                <EditIcon />
              </button>
            )}
          </RowButtons>
        ),
      },
    ],
    [buttons, isFavourite, reordering, savesBooks, edit],
  )

  const rowOf = (line: BudgetLine): RowDetails => ({
    name: line.item,
    about: remainingText(line.kind, line.remaining, line.currency),
    facts: factsOf(line, day),
    actions: [
      ...actions(line),
      {
        label: 'See transactions',
        onSelect: () => {
          const query = new URLSearchParams({ category: line.categoryId, currency: line.currency })
          void navigate(`/transactions?${query}`)
        },
      },
      ...(savesBooks
        ? [
            { label: 'Edit budget', onSelect: () => edit(line) },
            { label: 'Delete budget…', danger: true, onSelect: () => setOpen({ budget: line, remove: true }) },
          ]
        : []),
    ],
  })

  // The figure is what there is left to spend, of all budgets in the currency. Income is not left to
  // spend: it is the figure only where there is nothing else.
  const all = everything.data?.lines.filter((line) => line.currency === currency) ?? []
  const spent = all.filter((line) => line.kind === 'spending')
  const totals = budgetTotals(all)
  const total = totals.find((one) => one.kind === 'spending') ?? totals[0]
  const remaining = total && subtract(total.budgetToDate, total.used)
  const left = total && remaining !== undefined ? { amount: absolute(remaining), currency: total.currency } : undefined
  const words = total && remaining !== undefined ? remainingWords(total.kind, remaining) : ''
  const short = left && `${splitMoney(left).join('')} ${words}`
  const months =
    history.data &&
    (history.data.find((one) => one.currency === currency)?.months ??
      monthsFrom(from, MONTHS).map((each) => ({ month: each, spent: '0', budget: null })))
  const chosen = [
    ...chosenGroups,
    ...periods.map((period) => (period === 'yearly' ? 'Yearly' : 'Monthly')),
  ]
  const filtered = Boolean(search || chosenGroups.length || periods.length)

  return (
    <>
      <PageHeader
        title="Budgets"
        short={short}
        search={{ label: 'Search items', value: text, onChange: setText, currency: choice }}
        filter={{
          active: chosen,
          onClear: () => {
            setGroups([])
            setPeriods([])
          },
          children: (
            <>
              <Chips
                label="Category"
                allLabel="All categories"
                options={headings.map((heading) => ({ id: heading, label: heading }))}
                selected={chosenGroups}
                onChange={setGroups}
              />
              <Chips
                label="Type"
                allLabel="Monthly and yearly"
                options={[
                  { id: 'monthly', label: 'Monthly' },
                  { id: 'yearly', label: 'Yearly' },
                ]}
                selected={periods}
                onChange={setPeriods}
              />
            </>
          ),
        }}
        add={savesBooks ? { label: 'Add budget', onClick: () => setOpen({}) } : undefined}
      >
        {lines && !text && currency && left && (
          <Hero
            onSwipe={turn}
            onTap={spent.length ? () => setView(view === 'months' ? 'used' : 'months') : undefined}
          >
            <Figure
              currencies={currencies}
              onCurrency={setCurrency}
              figures={[{ money: left, words }]}
              // Beside the names of the graph instead, where there is one.
              dots={!spent.length}
            />
            {spent.length > 0 && (
              <BudgetGraph
                view={view}
                onView={setView}
                currency={currency}
                currencies={currencies}
                lines={spent}
                months={months}
                failed={history.isError}
                onRetry={() => void history.refetch()}
                today={day}
              />
            )}
          </Hero>
        )}
      </PageHeader>
      <Problem error={favourites.error} />
      {lines ? (
        <>
          {text && (
            <p className={listStyles.count} aria-live="polite">
              {foundText(available, choice, ['budget', 'budgets'])}
            </p>
          )}
          {/* For the table, whose columns it explains. On a phone, the rows say it when tapped. */}
          <p className={`${listStyles.count} ${listStyles.wideOnly}`}>
            {!text && `${lines.length} ${lines.length === 1 ? 'budget' : 'budgets'}. `}Accrued is what has built up day
            by day until today. The budget to date runs to the end of this month.
          </p>
          <DataList
            label="Budgets"
            columns={columns}
            entries={favourites.entries}
            rowOf={rowOf}
            emptyText={filtered ? 'No budgets match.' : 'No budgets yet.'}
          />
        </>
      ) : (
        <LoadState failed={isError} onRetry={() => void refetch()} />
      )}
      {open && <BudgetDialog budget={open.budget} startRemoving={open.remove} onClose={() => setOpen(null)} />}
    </>
  )
}
