import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { BudgetDialog } from '../components/BookDialogs.tsx'
import { foundText, useCurrencyChoice } from '../components/currency.ts'
import { EditIcon, useSearch } from '../components/Controls.tsx'
import controls from '../components/Controls.module.css'
import { DataList, type Column, type RowDetails } from '../components/DataList.tsx'
import { RowButtons, useFavouriteLines } from '../components/favourites.tsx'
import { useCategoryChoices } from '../components/filters.ts'
import { Amount, Money, type Tone } from '../components/Money.tsx'
import { Figure, Hero, LoadState, PageHeader, Problem } from '../components/Page.tsx'
import listStyles from '../components/PagedList.module.css'
import { Chips } from '../components/Sheet.tsx'
import { formatMonth, today } from '../data/dates.ts'
import {
  absolute,
  compareToPercent,
  formatMoney,
  percentOf,
  signOf,
  splitMoney,
  subtract,
} from '../data/money.ts'
import { useBudgets, useSavesBooks } from '../data/queries.ts'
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
  signOf(remaining) < 0 ? (kind === 'income' ? 'above target' : 'over') : kind === 'income' ? 'to come' : 'left'

const remainingText = (kind: BudgetLine['kind'], remaining: string, currency: string) =>
  `${formatMoney({ amount: absolute(remaining), currency })} ${remainingWords(kind, remaining)}`

const COLUMNS: Column<BudgetLine>[] = [
  {
    header: 'Item',
    width: 'minmax(0, 1fr)',
    phone: 'title',
    cell: (line) => (
      <>
        {line.item} <span className={styles.period}>{line.period === 'yearly' ? 'Yearly' : 'Monthly'}</span>
      </>
    ),
  },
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
  { header: 'State', width: '0', phone: 'detail', stackedOnly: true, cell: (line) => progress(line).state },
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

/** In a heading or under the figure. The currency is in the header, so the code is not repeated. */
const totalText = ({ currency, used, budgetToDate }: BudgetTotal) => (
  <span key={`${currency} ${used} ${budgetToDate}`}>
    <Money once money={{ amount: used, currency }} /> of <Money once money={{ amount: budgetToDate, currency }} />
  </span>
)

const currencyOf = (line: BudgetLine) => line.currency
const headingOf = (line: BudgetLine) => line.category
const summaryOf = (lines: BudgetLine[]) => (
  <span>{budgetTotals(lines).flatMap((total, i) => (i ? [' · ', totalText(total)] : [totalText(total)]))}</span>
)

/** What a tap on a stacked row says: what the table says in its columns. */
function factsOf(line: BudgetLine): [string, string][] {
  const show = (amount: string) => formatMoney({ amount, currency: line.currency })
  const month = formatMonth(today().slice(0, 7))
  return [
    [line.kind === 'income' ? 'Received' : 'Spent', `${show(line.used)} of ${show(line.budgetToDate)}`],
    ['Used', `${percentOf(line.used, line.budgetToDate)}%`],
    [line.period === 'yearly' ? 'Budget for a year' : 'Budget for a month', show(line.budget)],
    ['Built up until today', show(line.accrued)],
    ['Counts for', line.period === 'yearly' ? `the year, to ${month}` : month],
  ]
}

export default function Budgets() {
  const { text, setText, search } = useSearch()
  const [categoryIds, setCategoryIds] = useState<string[]>([])
  const [periods, setPeriods] = useState<string[]>([])
  const [open, setOpen] = useState<{ budget?: BudgetLine; remove?: boolean } | null>(null)
  const savesBooks = useSavesBooks()
  const categories = useCategoryChoices()
  const { data, isError, refetch } = useBudgets({ search, categoryIds })
  // In all currencies. The type comes before the currency, so that only one with such budgets is shown.
  const matching = useMemo(
    () => data?.lines.filter((line) => !periods.length || periods.includes(line.period)),
    [data, periods],
  )
  const available = matching?.map(currencyOf) ?? []
  const choice = useCurrencyChoice(available)
  const { currency, currencies, setCurrency, turn } = choice
  const lines = useMemo(() => matching?.filter((line) => line.currency === currency), [matching, currency])
  const favourites = useFavouriteLines({ list: 'budgets', lines, currencyOf, headingOf, summaryOf })
  const { buttons, actions, reordering } = favourites
  const edit = useCallback((budget: BudgetLine) => setOpen({ budget }), [])

  const columns = useMemo(
    (): Column<BudgetLine>[] => [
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
    [buttons, reordering, savesBooks, edit],
  )

  const rowOf = (line: BudgetLine): RowDetails => ({
    name: line.item,
    about: remainingText(line.kind, line.remaining, line.currency),
    facts: factsOf(line),
    actions: [
      ...actions(line),
      ...(savesBooks
        ? [
            { label: 'Edit budget', onSelect: () => edit(line) },
            { label: 'Delete budget…', danger: true, onSelect: () => setOpen({ budget: line, remove: true }) },
          ]
        : []),
    ],
  })

  // The figure is what there is left to spend. Income is not left to spend, so it only explains.
  const totals = budgetTotals(lines ?? [])
  const spending = totals.find((total) => total.kind === 'spending')
  const income = totals.find((total) => total.kind === 'income')
  const total = spending ?? income
  const remaining = total && subtract(total.budgetToDate, total.used)
  const left = total && remaining !== undefined ? { amount: absolute(remaining), currency: total.currency } : undefined
  const words = total && remaining !== undefined ? remainingWords(total.kind, remaining) : ''
  const short = left && `${splitMoney(left).join('')} ${words}`
  const chosen = [
    ...categories.filter(({ id }) => categoryIds.includes(id)).map(({ label }) => label),
    ...periods.map((period) => (period === 'yearly' ? 'Yearly' : 'Monthly')),
  ]
  const filtered = Boolean(search || categoryIds.length || periods.length)

  return (
    <>
      <PageHeader
        title="Budgets"
        short={short}
        search={{ label: 'Search items', value: text, onChange: setText, currency: choice }}
        filter={{
          active: chosen,
          onClear: () => {
            setCategoryIds([])
            setPeriods([])
          },
          children: (
            <>
              <Chips label="Category" allLabel="All categories" options={categories} selected={categoryIds} onChange={setCategoryIds} />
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
        {lines && !text && total && left && (
          <Hero onSwipe={turn}>
            <Figure
              currencies={currencies}
              onCurrency={setCurrency}
              figures={[
                {
                  money: left,
                  words,
                  lines: [
                    ...[spending, income].flatMap((one): [string, ReactNode][] =>
                      one ? [[one.kind === 'income' ? 'Received' : 'Spent', totalText(one)]] : [],
                    ),
                  ],
                },
              ]}
            />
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
