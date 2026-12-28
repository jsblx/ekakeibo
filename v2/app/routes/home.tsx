import { useId, useMemo, useState, type ComponentProps, type ReactNode } from 'react'
import { Link } from 'react-router'
import { LEFT_COLUMN, STATE_COLUMN, USAGE_COLUMN, USED_COLUMN, useBudgetActions } from '../components/budgetRows.tsx'
import { keptOf, KeptBars } from '../components/CashFlowGraph.tsx'
import { useCurrencyChoice } from '../components/currency.ts'
import { DataList, type Column } from '../components/DataList.tsx'
import { EditIcon } from '../components/Controls.tsx'
import { FavouriteMark, RowButtons, useFavouriteLines } from '../components/favourites.tsx'
import { Icon } from '../components/Icon.tsx'
import { Amount, Money } from '../components/Money.tsx'
import { PaymentDrawer } from '../components/PaymentDrawer.tsx'
import { Dots, Figure, Hero, HeroNote, LoadState, PageHeader, Problem } from '../components/Page.tsx'
import controls from '../components/Controls.module.css'
import { spendingState } from '../data/budget-figures.ts'
import { addMonths, daysBetween, formatMonthName, formatShortMonth, monthEnd, today } from '../data/dates.ts'
import { absolute, compareShares, formatMoney, negate, signOf, splitMoney, subtract, type Currency } from '../data/money.ts'
import { useAccountSummary, useAccounts, useBudgets, useCashFlow, useCashFlowMonths, useSavesBooks } from '../data/queries.ts'
import { budgetTotals } from '../data/totals.ts'
import type { BudgetLine, CashFlowMonth } from '../data/types.ts'
import styles from './home.module.css'

/** How many budgets that are low or over Home names. */
const MOST_BUDGETS = 3

/** What Budgets and Cash Flow ask for without a search or a filter. */
const EVERY_LINE = { search: '', categoryIds: [] }

/** The monthly budgets that are low or over, the one with the smallest share left first. */
function lowOrOver(lines: BudgetLine[]) {
  const nothing = (line: BudgetLine) => signOf(line.budgetToDate) <= 0
  return lines
    .filter(({ kind, period, used, budgetToDate }) => {
      const state = spendingState(used, budgetToDate)
      return kind === 'spending' && period === 'monthly' && (state === 'low' || state === 'over')
    })
    .sort(
      (a, b) =>
        // Spending without any budget so far is further over than all.
        Number(nothing(b)) - Number(nothing(a)) ||
        (nothing(a) ? 0 : compareShares(a.remaining, a.budgetToDate, b.remaining, b.budgetToDate)) ||
        a.item.localeCompare(b.item),
    )
    .slice(0, MOST_BUDGETS)
}

const currencyOf = (line: BudgetLine) => line.currency
const headingOf = (line: BudgetLine) => line.category
const noSummary = () => null

/**
 * The budgets that are low or over, as rows that behave as on Budgets: a tap shows the details,
 * holding offers the actions, and a table has buttons for them. Home keeps its own order.
 */
function LowOrOver({ lines, currency }: { lines: BudgetLine[]; currency: Currency }) {
  const { savesBooks, edit, remove, see, rowOf, dialog } = useBudgetActions()
  const { buttons, actions, isFavourite, error } = useFavouriteLines({
    list: 'budgets',
    lines,
    currencyOf,
    headingOf,
    summaryOf: noSummary,
    fixedOrder: true,
  })
  const columns = useMemo((): Column<BudgetLine>[] => {
    const button = (label: string, line: BudgetLine, onClick: (line: BudgetLine) => void, icon: ReactNode) => (
      <button
        type="button"
        className={controls.iconButton}
        aria-label={`${label}: ${line.item} (${line.currency})`}
        onClick={() => onClick(line)}
      >
        {icon}
      </button>
    )
    return [
      {
        header: 'Item',
        width: 'minmax(0, 1fr)',
        phone: 'title',
        cell: (line) => (
          <>
            {line.item}
            {isFavourite(line) && <FavouriteMark />}
          </>
        ),
      },
      // Not the column "Budget": of a monthly one, the budget to date says the same.
      USED_COLUMN,
      USAGE_COLUMN,
      STATE_COLUMN,
      LEFT_COLUMN,
      {
        header: 'Actions',
        hideHeader: true,
        width: '176px',
        phone: 'action',
        cell: (line) => (
          <RowButtons>
            {buttons(line)}
            {button('See transactions', line, see, <Icon name="list" />)}
            {savesBooks && (
              <>
                {button('Edit budget', line, edit, <EditIcon />)}
                {button('Delete budget', line, remove, <Icon name="remove" />)}
              </>
            )}
          </RowButtons>
        ),
      },
    ]
  }, [buttons, isFavourite, savesBooks, see, edit, remove])

  // Always in the page: the favourites are then not asked for again and again, and a dialog that is
  // open stays when its budget is no longer low.
  return (
    <>
      {lines.length ? (
        <>
          <Problem error={error} />
          <DataList
            label="Budgets low or over"
            columns={columns}
            entries={lines.map((line) => ({ type: 'row', key: line.id, item: line }))}
            rowOf={(line) => rowOf(line, actions(line))}
            // Lines stay inside a group, as between its other rows.
            classOf={(line) => (line === lines[0] ? undefined : styles.inset)}
            emptyText=""
          />
        </>
      ) : (
        <p className={styles.none}>None in {currency}</p>
      )}
      {dialog}
    </>
  )
}

/** The amount of a row, with its code small before it. A screen reader finds the code in the amount. */
function RowAmount(props: Omit<ComponentProps<typeof Amount>, 'once'>) {
  return (
    <>
      <small aria-hidden="true">{props.money.currency}</small> <Amount once {...props} />
    </>
  )
}

/** Asks again for one part of the green area. */
function Retry({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className={styles.retry} onClick={onClick}>
      Try again
    </button>
  )
}

/**
 * What was kept in each month of the year, and the last two in figures. It is named in words, so that
 * nobody takes the bars for what is in the accounts.
 */
function MonthByMonth({
  currency,
  currencies,
  month,
  firstMonth,
  months,
  failed,
  onRetry,
}: {
  currency: Currency
  currencies: Currency[]
  /** This one. */
  month: string
  /** Undefined, as `months`, until it is there. */
  firstMonth: string | undefined
  months: CashFlowMonth[] | undefined
  failed: boolean
  onRetry: () => void
}) {
  const before = addMonths(month, -1)
  const kept = (of: CashFlowMonth[], one: string) => (
    <Money once signed money={{ amount: keptOf(of, currency)(one), currency }} />
  )

  return (
    <>
      <div className={styles.graph}>
        {months && firstMonth ? (
          <>
            <KeptBars currency={currency} month={month} thisMonth={month} firstMonth={firstMonth} months={months} />
            <p>
              {kept(months, month)} in {formatShortMonth(month)} so far
              {!month.endsWith('-01') && before >= firstMonth && (
                <>
                  , {kept(months, before)} in {formatShortMonth(before)}
                </>
              )}
            </p>
          </>
        ) : failed ? (
          <p className={styles.graphState} role="alert">
            The graph could not be loaded. <Retry onClick={onRetry} />
          </p>
        ) : (
          <p className={styles.graphState}>Loading…</p>
        )}
      </div>
      <p className={styles.graphName}>
        Month by month
        {currencies.length > 1 && <Dots all={currencies} current={currency} />}
      </p>
    </>
  )
}

/** A row that leads to the page with more about it. */
function Row({ to, name, about, children }: { to: string; name: string; about?: ReactNode; children?: ReactNode }) {
  return (
    <li>
      <Link to={to} className={styles.row}>
        <span className={styles.name}>
          {name}
          {about && <small>{about}</small>}
        </span>
        {children && <span className={styles.value}>{children}</span>}
        <Icon name="next" />
      </Link>
    </li>
  )
}

/**
 * A heading with its rows: links as `children`, or anything else as `body`. With neither it waits for
 * them, or says that they did not come.
 */
function Group({
  title,
  about,
  failed,
  onRetry,
  children,
  body,
}: {
  title: string
  about?: string
  failed?: boolean
  onRetry?: () => void
  children?: ReactNode
  body?: ReactNode
}) {
  const id = useId()
  return (
    <section className={styles.group} aria-labelledby={id}>
      <div className={styles.head}>
        <h2 id={id}>{title}</h2>
        {about && <span>{about}</span>}
      </div>
      {children && <ul>{children}</ul>}
      {body}
      {failed ? (
        <div className={styles.state} role="alert">
          <span>{children || body ? 'Not all of this could be loaded.' : 'This could not be loaded.'}</span>
          <button type="button" className={controls.quietButton} onClick={onRetry}>
            Try again
          </button>
        </div>
      ) : (
        !children && !body && <p className={styles.state}>Loading…</p>
      )}
    </section>
  )
}

export default function Home() {
  const day = today()
  const month = day.slice(0, 7)
  const savesBooks = useSavesBooks()
  // The currency that was on the screen when the drawer was opened, as long as it is open.
  const [adding, setAdding] = useState<Currency | null>(null)

  const accounts = useAccounts()
  const summary = useAccountSummary({ month })
  // Only for the first month with data: the sums of this month are those of the bars too.
  const flow = useCashFlow({ month, ...EVERY_LINE, hideZero: true })
  const history = useCashFlowMonths({ from: `${month.slice(0, 4)}-01`, until: month })
  // Budgets are answered for the day on which they are asked. The month is in the question only so
  // that the answer of the month before is not taken for that of this one.
  const ofThisMonth = { ...EVERY_LINE, month }
  const budgets = useBudgets(ofThisMonth)

  // Not those of another month, which stay while the ones asked for are on their way.
  const have = summary.isPlaceholderData ? undefined : summary.data?.currencies
  const months = history.isPlaceholderData ? undefined : history.data
  const firstMonth = flow.isPlaceholderData ? undefined : flow.data?.firstMonth
  const allLines = budgets.isPlaceholderData ? undefined : budgets.data?.lines
  const { currency, currencies, setCurrency, turn } = useCurrencyChoice(have?.map((one) => one.currency) ?? [])
  // The balance as the other pages have it, with every payment entered, also one dated later.
  const balance = have?.find((one) => one.currency === currency)?.balance

  const accountCount = accounts.data?.filter((account) => account.currency === currency).length
  const amount = (value: string) => currency && <Money once money={{ amount: value, currency }} />

  // Cash Flow of this month. Without anything in the currency, it is nothing.
  const none = { income: '0.00', spending: '0.00', net: '0.00' }
  const total = months && (months.find((one) => one.month === month && one.currency === currency) ?? none)

  const lines = allLines?.filter((line) => line.currency === currency)
  const low = useMemo(
    () => allLines && lowOrOver(allLines.filter((line) => line.currency === currency)),
    [allLines, currency],
  )
  const spending = lines && budgetTotals(lines).find((one) => one.kind === 'spending')
  const left = spending && subtract(spending.budgetToDate, spending.used)
  const over = left !== undefined && signOf(left) < 0
  const days = daysBetween(day, monthEnd(month)) - 1

  const to = (page: string) => `${page}?${new URLSearchParams({ currency: currency ?? '' })}`
  const retry = () => {
    void summary.refetch()
    void accounts.refetch()
  }

  return (
    <>
      <PageHeader
        title="Home"
        shortTitle="What we have"
        short={balance !== undefined && currency ? formatMoney({ amount: balance, currency }) : undefined}
        add={savesBooks && currency ? { label: 'Add transaction', onClick: () => setAdding(currency) } : undefined}
      >
        {have && balance !== undefined && currency && (
          <Hero onSwipe={turn}>
            <Figure
              currencies={currencies}
              onCurrency={setCurrency}
              figures={[{ money: { amount: balance, currency }, words: 'in the accounts', wordsUnseen: true }]}
              // Beside the name of the graph instead.
              dots={false}
            />
            {accountCount !== undefined ? (
              <HeroNote>in {accountCount === 1 ? '1 account' : `${accountCount} accounts`}</HeroNote>
            ) : (
              accounts.isError && (
                <div role="alert">
                  <HeroNote>
                    The accounts could not be counted. <Retry onClick={() => void accounts.refetch()} />
                  </HeroNote>
                </div>
              )
            )}
            <MonthByMonth
              currency={currency}
              currencies={currencies}
              month={month}
              firstMonth={firstMonth}
              months={months}
              failed={history.isError || flow.isError}
              onRetry={() => {
                void history.refetch()
                void flow.refetch()
              }}
            />
            {currencies.length > 1 && (
              <ul className={styles.also} aria-label="In other currencies">
                {have
                  .filter((one) => one.currency !== currency)
                  .sort((a, b) => currencies.indexOf(a.currency) - currencies.indexOf(b.currency))
                  .map((one) => {
                    const [sign, code, number] = splitMoney({ amount: one.balance, currency: one.currency })
                    return (
                      <li key={one.currency}>
                        <small>{code.trim()}</small> {sign}
                        {number}
                      </li>
                    )
                  })}
              </ul>
            )}
          </Hero>
        )}
      </PageHeader>

      {balance === undefined || !currency ? (
        have && !currency ? (
          <p className={styles.empty}>
            No accounts yet. <Link to="/sharing">Add an account</Link>
          </p>
        ) : (
          <LoadState failed={summary.isError} onRetry={retry} />
        )
      ) : (
        <div className={styles.groups}>
          <Group
            title={`${formatMonthName(month)} so far`}
            failed={history.isError || budgets.isError}
            onRetry={() => {
              void history.refetch()
              void budgets.refetch()
            }}
          >
            {(total || lines) && (
              <>
                {total && (
                  <Row
                    to={to('/cash-flow')}
                    name="Kept"
                    about={
                      <>
                        {amount(total.income)} in, {amount(negate(total.spending))} out
                      </>
                    }
                  >
                    <RowAmount signed money={{ amount: total.net, currency }} />
                  </Row>
                )}
                {lines && (
                  <Row
                    to={to('/budgets')}
                    name={over ? 'Over the budgets' : 'Left in the budgets'}
                    about={
                      left === undefined
                        ? // There may be some for income, which is not left to spend.
                          `No ${currency} spending budgets yet`
                        : `All ${currency} budgets together`
                    }
                  >
                    {left !== undefined && (
                      <RowAmount
                        money={{ amount: absolute(left), currency }}
                        tone={over ? 'over' : undefined}
                        unit={over ? 'over' : undefined}
                      />
                    )}
                  </Row>
                )}
              </>
            )}
          </Group>

          <Group
            title="Budgets low or over"
            about={`monthly, ${days === 0 ? 'the last day' : `${days} ${days === 1 ? 'day' : 'days'} to go`}`}
            failed={budgets.isError}
            onRetry={() => void budgets.refetch()}
            body={low && <LowOrOver lines={low} currency={currency} />}
          />
        </div>
      )}
      {adding && <PaymentDrawer currency={adding} onClose={() => setAdding(null)} />}
    </>
  )
}
