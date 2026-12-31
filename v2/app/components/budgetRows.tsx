import { useCallback, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { daysBetween, formatMonthName, monthEnd, today } from '../data/dates.ts'
import { absolute, decimalsOf, formatMoney, negate, percentDownText, shareDown, signOf } from '../data/money.ts'
import { useSavesBooks } from '../data/queries.ts'
import type { BudgetLine } from '../data/types.ts'
import { BudgetDialog } from './BookDialogs.tsx'
import styles from './budgetRows.module.css'
import { amountTone, progress, remainingWords } from './budgetState.ts'
import type { Column, RowAction, RowDetails } from './DataList.tsx'
import { LeftAmount } from './LeftAmount.tsx'
import { Amount, Money } from './Money.tsx'

/* A budget as a row of a list, for every page that lists them: its columns, details and actions. */

const remainingText = (kind: BudgetLine['kind'], remaining: string, currency: string) =>
  `${formatMoney({ amount: absolute(remaining), currency })} ${remainingWords(kind, remaining)}`

export const BUDGET_COLUMN: Column<BudgetLine> = {
  header: 'Budget',
  width: '150px',
  phone: 'hidden',
  cell: (line) => (
    <>
      <span className={styles.amount}>
        <Money money={{ amount: line.budget, currency: line.currency }} />
      </span>
      <span className={styles.of}>
        accrued <Money money={{ amount: line.accrued, currency: line.currency }} />
      </span>
    </>
  ),
}

export const USED_COLUMN: Column<BudgetLine> = {
  header: 'Used of budget to date',
  width: '160px',
  phone: 'hidden',
  end: true,
  cell: (line) => (
    <>
      <span className={styles.amount}>
        {/* Money out carries a minus. */}
        <Money
          money={{
            amount: line.kind === 'spending' && signOf(line.used) > 0 ? negate(line.used) : line.used,
            currency: line.currency,
          }}
        />
      </span>
      <span className={styles.of}>
        of <Money money={{ amount: line.budgetToDate, currency: line.currency }} />
      </span>
    </>
  ),
}

/** The words beside what is left in these lines: a list keeps room for the widest of them, and no more. */
export const leftWords = (lines: readonly BudgetLine[] = []) => [
  ...new Set(lines.map((line) => remainingWords(line.kind, line.remaining))),
]

export const usageColumn = (words: readonly string[]): Column<BudgetLine> => ({
  header: 'Usage and remaining',
  width: '210px',
  phone: 'hidden',
  cell: (line) => {
    const { percent, tone, state } = progress(line)
    return (
      <div className={styles.usage}>
        <span className={styles.progress}>
          <span className={styles.track} aria-hidden="true">
            <span className={`${styles.fill} ${styles[tone]}`} style={{ width: `${Math.min(Math.max(percent, 0), 100)}%` }} />
          </span>
          <span className={styles.percent}>
            {percent}%{state && ` · ${state}`}
          </span>
        </span>
        {/* At the right edge, with the room of the widest word: numbers and words stand under each other. */}
        <span className={`${styles.percent} ${styles.left}`}>
          <Amount
            money={{ amount: absolute(line.remaining), currency: line.currency }}
            unit={remainingWords(line.kind, line.remaining)}
            units={words}
          />
        </span>
      </div>
    )
  },
})

export const STATE_COLUMN: Column<BudgetLine> = {
  header: 'State',
  width: '0',
  phone: 'detail',
  stackedOnly: true,
  // Over, used up and extra income are already said by the amount.
  cell: (line) => (amountTone(line) === 'low' ? 'Running low' : ''),
}

/** Without `words`, each amount ends where its own word ends. */
export const leftColumn = (words?: readonly string[]): Column<BudgetLine> => ({
  header: 'Left',
  width: '0',
  phone: 'value',
  stackedOnly: true,
  cell: (line) => <LeftAmount smallCode line={line} units={words} />,
})

const ordinal = (day: number) =>
  `${day}${day % 10 === 1 && day !== 11 ? 'st' : day % 10 === 2 && day !== 12 ? 'nd' : day % 10 === 3 && day !== 13 ? 'rd' : 'th'}`

/** What a tap on a stacked row says: the exact share that is left, what was spent and a sum per day. */
function factsOf(line: BudgetLine, day: string): [string, ReactNode][] {
  const { kind, period, currency, used, budgetToDate, remaining, accrued } = line
  const show = (amount: string) => <Money money={{ amount, currency }} />
  const month = formatMonthName(day.slice(0, 7))
  const countsFor: [string, ReactNode] = ['Counts for', period === 'yearly' ? `the year, to ${month}` : month]
  const usedOf = (
    <>
      {show(kind === 'spending' && signOf(used) > 0 ? negate(used) : used)} of {show(budgetToDate)}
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

/**
 * What can be done with a budget: the entries of the menu of its row, after those for its favourite,
 * and the same for buttons. `dialog` goes into the page.
 */
export function useBudgetActions() {
  const [open, setOpen] = useState<{ budget?: BudgetLine; remove?: boolean } | null>(null)
  const savesBooks = useSavesBooks()
  const navigate = useNavigate()
  const add = useCallback(() => setOpen({}), [])
  const edit = useCallback((budget: BudgetLine) => setOpen({ budget }), [])
  const remove = useCallback((budget: BudgetLine) => setOpen({ budget, remove: true }), [])
  const see = useCallback(
    (line: BudgetLine) => {
      const query = new URLSearchParams({ category: line.categoryId, currency: line.currency })
      void navigate(`/transactions?${query}`)
    },
    [navigate],
  )

  const rowOf = (line: BudgetLine, favouriteActions: RowAction[]): RowDetails => ({
    name: line.item,
    about: remainingText(line.kind, line.remaining, line.currency),
    facts: factsOf(line, today()),
    actions: [
      ...favouriteActions,
      { label: 'See transactions', onSelect: () => see(line) },
      ...(savesBooks
        ? [
            { label: 'Edit budget', onSelect: () => edit(line) },
            { label: 'Delete budget…', danger: true, onSelect: () => remove(line) },
          ]
        : []),
    ],
  })

  const dialog: ReactNode = open && (
    <BudgetDialog budget={open.budget} startRemoving={open.remove} onClose={() => setOpen(null)} />
  )

  return { savesBooks, add, edit, remove, see, rowOf, dialog }
}
