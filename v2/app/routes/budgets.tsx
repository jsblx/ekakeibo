import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { BudgetGraph, type BudgetView } from '../components/BudgetGraph.tsx'
import {
  BUDGET_COLUMN,
  LEFT_COLUMN,
  STATE_COLUMN,
  USAGE_COLUMN,
  USED_COLUMN,
  useBudgetActions,
} from '../components/budgetRows.tsx'
import { remainingWords } from '../components/budgetState.ts'
import { foundText, useCurrencyChoice } from '../components/currency.ts'
import { EditIcon, useSearch } from '../components/Controls.tsx'
import controls from '../components/Controls.module.css'
import { DataList, type Column } from '../components/DataList.tsx'
import { FavouriteMark, RowButtons, useFavouriteLines } from '../components/favourites.tsx'
import { Money } from '../components/Money.tsx'
import { Figure, Hero, LoadState, PageHeader, Problem } from '../components/Page.tsx'
import listStyles from '../components/PagedList.module.css'
import { Chips } from '../components/Sheet.tsx'
import { addMonths, formatMonthName, monthsFrom, today } from '../data/dates.ts'
import {
  absolute,
  CURRENCIES,
  negate,
  signOf,
  splitMoney,
  subtract,
} from '../data/money.ts'
import { useBudgetMonths, useBudgets } from '../data/queries.ts'
import { budgetTotals } from '../data/totals.ts'
import type { BudgetLine, BudgetTotal } from '../data/types.ts'
import styles from './budgets.module.css'

/** The columns after the name. */
const COLUMNS = [BUDGET_COLUMN, USED_COLUMN, USAGE_COLUMN, STATE_COLUMN, LEFT_COLUMN]

/** In a heading of the table. The currency is in the header, so the code is not repeated. */
const totalText = ({ kind, currency, used, budgetToDate }: BudgetTotal) => (
  <span key={`${currency} ${used} ${budgetToDate}`}>
    {/* Money out carries a minus. */}
    <Money once money={{ amount: kind === 'spending' && signOf(used) > 0 ? negate(used) : used, currency }} /> of{' '}
    <Money once money={{ amount: budgetToDate, currency }} />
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

/** For the figure and its graph, which are of all budgets. The list is filtered, they are not. */
const EVERY_BUDGET = { search: '', categoryIds: [] }
/** How many months the graph shows, the current one included. */
const MONTHS = 12

export default function Budgets() {
  const { text, setText, search } = useSearch()
  /** Of the headings of the list. */
  const [groups, setGroups] = useState<string[]>([])
  const [periods, setPeriods] = useState<string[]>([])
  const [view, setView] = useState<BudgetView>('months')
  const { savesBooks, add, edit, rowOf, dialog } = useBudgetActions()
  // Home leads here with the currency that it shows.
  const [asked] = useSearchParams()
  const first = CURRENCIES.find((known) => known === asked.get('currency'))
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
  const offered = available.length || text ? available : (everything.data?.lines.map(currencyOf) ?? [])
  // The currency that led here stays also without a budget in it, unless something is searched or filtered.
  const narrowed = Boolean(text || chosenGroups.length || periods.length)
  const choice = useCurrencyChoice(first && !narrowed ? [...offered, first] : offered, first)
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

  // The figure is what there is left to spend, of all budgets in the currency. Income is not left to
  // spend: it is the figure only where there is nothing else.
  const all = everything.data?.lines.filter((line) => line.currency === currency) ?? []
  const spent = all.filter((line) => line.kind === 'spending')
  const totals = budgetTotals(all)
  const total = totals.find((one) => one.kind === 'spending') ?? totals[0]
  const remaining = total && subtract(total.budgetToDate, total.used)
  // Without any budget in the currency, the figure says so, and the currency can be changed there.
  const none = everything.data && currency && !total ? { amount: '0.00', currency } : undefined
  const left = total && remaining !== undefined ? { amount: absolute(remaining), currency: total.currency } : none
  const words = total && remaining !== undefined ? remainingWords(total.kind, remaining) : 'budgeted'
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
        add={savesBooks ? { label: 'Add budget', onClick: add } : undefined}
      >
        {lines && !text && currency && left && (
          <Hero
            expandable
            onSwipe={turn}
            canSwipe={() => currencies.length > 1}
            at={currencies.indexOf(currency)}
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
            rowOf={(line) => rowOf(line, actions(line))}
            emptyText={filtered ? 'No budgets match.' : 'No budgets yet.'}
          />
        </>
      ) : (
        <LoadState failed={isError} onRetry={() => void refetch()} />
      )}
      {dialog}
    </>
  )
}
