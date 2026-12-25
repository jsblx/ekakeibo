import { useCallback, useMemo, useState } from 'react'
import { BudgetDialog } from '../components/BookDialogs.tsx'
import { ChoiceField } from '../components/ChoiceField.tsx'
import { EditIcon, SearchField, SelectField, Toolbar, useSearch } from '../components/Controls.tsx'
import controls from '../components/Controls.module.css'
import { DataList, type Column } from '../components/DataList.tsx'
import { RowButtons, useFavouriteLines } from '../components/favourites.tsx'
import { useCategoryChoices } from '../components/filters.ts'
import { LoadState, PageHeader, Problem, Summary } from '../components/Page.tsx'
import listStyles from '../components/PagedList.module.css'
import { absolute, compareToPercent, formatMoney, percentOf, signOf, subtract } from '../data/money.ts'
import { useBudgets, useSavesBooks } from '../data/queries.ts'
import { budgetTotals } from '../data/totals.ts'
import type { BudgetLine, BudgetTotal, Period } from '../data/types.ts'
import styles from './budgets.module.css'

/**
 * The colour follows the state, and the words say it too. Both come from the exact amounts; only the
 * number shown is rounded, so 99.8% reads "100%" but is not yet the whole.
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
  if (compareTo(100) === 0) return { percent, tone: styles.bad, state: 'Fully used' }
  if (compareTo(75) >= 0) return { percent, tone: styles.warning, state: 'Near limit' }
  return { percent, tone: styles.good, state: '' }
}

/** What remains of the budget to date, in words instead of a sign. */
function remainingText(kind: BudgetLine['kind'], remaining: string, currency: string) {
  const amount = formatMoney({ amount: absolute(remaining), currency })
  if (signOf(remaining) < 0) return `${amount} ${kind === 'income' ? 'above target' : 'over'}`
  return `${amount} ${kind === 'income' ? 'to come' : 'left'}`
}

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
    phone: 'detail',
    cell: (line) => (
      <>
        <span className={styles.amount}>{formatMoney({ amount: line.budget, currency: line.currency })}</span>
        <span className={styles.of}>accrued {formatMoney({ amount: line.accrued, currency: line.currency })}</span>
      </>
    ),
  },
  {
    header: 'Used of budget to date',
    width: '160px',
    phone: 'value',
    end: true,
    cell: (line) => (
      <>
        <strong className={styles.amount}>{formatMoney({ amount: line.used, currency: line.currency })}</strong>
        <span className={styles.of}>of {formatMoney({ amount: line.budgetToDate, currency: line.currency })}</span>
      </>
    ),
  },
  {
    header: 'Usage and remaining',
    width: '210px',
    phone: 'wide',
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
          <span className={styles.percent}>{remainingText(line.kind, line.remaining, line.currency)}</span>
        </div>
      )
    },
  },
]

const totalText = ({ currency, used, budgetToDate }: BudgetTotal) =>
  `${formatMoney({ amount: used, currency })} of ${formatMoney({ amount: budgetToDate, currency })}`

const currencyOf = (line: BudgetLine) => line.currency
const headingOf = (line: BudgetLine) => line.category
const summaryOf = (lines: BudgetLine[]) => <span>{budgetTotals(lines).map(totalText).join(' · ')}</span>

export default function Budgets() {
  const { text, setText, search } = useSearch()
  const [categoryIds, setCategoryIds] = useState<string[]>([])
  const [period, setPeriod] = useState<Period | ''>('')
  const [open, setOpen] = useState<'new' | BudgetLine | null>(null)
  const savesBooks = useSavesBooks()
  const categories = useCategoryChoices()
  const { data, isError, refetch } = useBudgets({ search, categoryIds })
  const lines = useMemo(() => data?.lines.filter((line) => !period || line.period === period), [data, period])
  const favourites = useFavouriteLines({ list: 'budgets', lines, currencyOf, headingOf, summaryOf })
  const { buttons, reordering } = favourites
  const edit = useCallback((line: BudgetLine) => setOpen(line), [])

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

  const totals = budgetTotals(lines ?? [])
  const cards = [...new Set(totals.map((total) => total.currency))].sort().map((currency) => ({
    key: currency,
    figures: totals
      .filter((total) => total.currency === currency)
      .flatMap((total): [string, string][] => [
        [total.kind === 'income' ? 'Received' : 'Spent', totalText(total)],
        [
          total.kind === 'income' ? 'Income' : 'Budget',
          remainingText(total.kind, subtract(total.budgetToDate, total.used), currency),
        ],
      ]),
  }))
  const filtered = Boolean(search || categoryIds.length || period)

  return (
    <>
      <PageHeader title="Budgets">
        {savesBooks && (
          <button type="button" className={controls.button} onClick={() => setOpen('new')}>
            Add budget
          </button>
        )}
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
        <SelectField
          label="Type"
          value={period}
          onChange={(value) => setPeriod(value === 'monthly' || value === 'yearly' ? value : '')}
        >
          <option value="">Monthly and yearly</option>
          <option value="monthly">Monthly</option>
          <option value="yearly">Yearly</option>
        </SelectField>
      </Toolbar>
      <Problem error={favourites.error} />
      {lines ? (
        <>
          <Summary cards={cards} />
          <p className={listStyles.count}>
            {lines.length} {lines.length === 1 ? 'budget' : 'budgets'}. Accrued is what has built up day by day until
            today. The budget to date runs to the end of this month.
          </p>
          <DataList
            label="Budgets"
            columns={columns}
            entries={favourites.entries}
            emptyText={filtered ? 'No budgets match.' : 'No budgets yet.'}
          />
        </>
      ) : (
        <LoadState failed={isError} onRetry={() => void refetch()} />
      )}
      {open && <BudgetDialog budget={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}
    </>
  )
}
