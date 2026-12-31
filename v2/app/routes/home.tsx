import { useId, useMemo, useState, type ComponentProps, type ReactNode } from 'react'
import { Link } from 'react-router'
import { BalanceLine, balancePoints } from '../components/BalanceGraph.tsx'
import graphNames from '../components/BudgetGraph.module.css'
import { leftColumn, leftWords, STATE_COLUMN, usageColumn, USED_COLUMN, useBudgetActions } from '../components/budgetRows.tsx'
import { keptOf, KeptBars } from '../components/CashFlowGraph.tsx'
import { useCurrencyChoice } from '../components/currency.ts'
import { DataList, type Column } from '../components/DataList.tsx'
import { EditIcon } from '../components/Controls.tsx'
import { HomeGraphPage } from '../components/HomeGraphPage.tsx'
import { FavouriteMark, RowButtons, useFavouriteLines } from '../components/favourites.tsx'
import { Icon } from '../components/Icon.tsx'
import { Amount, Money } from '../components/Money.tsx'
import { countText } from '../components/PagedList.tsx'
import { PaymentDrawer } from '../components/PaymentDrawer.tsx'
import { Figure, GraphSwitch, Hero, HeroMore, HeroNote, LoadState, PageHeader, Problem } from '../components/Page.tsx'
import controls from '../components/Controls.module.css'
import { spendingState } from '../data/budget-figures.ts'
import { addMonths, daysBetween, formatMonthName, formatShortMonth, monthEnd, today } from '../data/dates.ts'
import { absolute, compareShares, formatMoney, signOf, splitMoney, subtract, type Currency } from '../data/money.ts'
import {
  useAccountSummary,
  useAccounts,
  useBudgets,
  useCashFlow,
  useCashFlowMonths,
  useForecast,
  useAddsPayments,
  useSavesBooks,
  useTransactions,
} from '../data/queries.ts'
import { budgetTotals } from '../data/totals.ts'
import { useRuleSuggestions } from '../data/imports.ts'
import { MOST_SUGGESTED_PAIRS } from '../data/transfer-types.ts'
import { useTransferSuggestions } from '../data/transfers.ts'
import type { BudgetLine, CashFlowMonth, CurrencySummary } from '../data/types.ts'
import styles from './home.module.css'

/** How many budgets that are low or over Home names. */
const MOST_BUDGETS = 3

/** What Budgets and Cash Flow ask for without a search or a filter. */
const EVERY_LINE = { search: '', categoryIds: [] }

/** What Transactions asks for with only "No category" chosen. */
const WITHOUT_CATEGORY = { search: '', accountIds: [], categoryIds: ['none'] }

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
    const words = leftWords(lines)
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
      usageColumn(words),
      STATE_COLUMN,
      leftColumn(words),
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
  }, [lines, buttons, isFavourite, savesBooks, see, edit, remove])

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

const OVER = ['over']

/** The amount of a row, with its symbol small before the number. */
function RowAmount(props: Omit<ComponentProps<typeof Amount>, 'once'>) {
  return <Amount smallCode {...props} />
}

/** Asks again for one part of the green area. */
function Retry({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className={styles.retry} onClick={onClick}>
      Try again
    </button>
  )
}

/** The graphs under the large figure: the line of what was in the accounts, and what was kept. */
type GraphView = 'accounts' | 'kept'

/**
 * Under the large figure: what explains it, the graph, and the name with the dots that changes the graph. While
 * the line is read, what was in the accounts then stands where the explanation was, and with the bars, what
 * was kept does. Beside the name stands what is in the other currencies.
 */
function History({
  view,
  onView,
  reading,
  onRead,
  cash,
  accountCount,
  currency,
  others,
  month,
  firstMonth,
  months,
  failed,
  onRetry,
}: {
  view: GraphView
  onView: (view: GraphView) => void
  /** The place on the line that was read last, if any. */
  reading: number | null
  onRead: (at: number) => void
  cash: CurrencySummary['cash']
  /** Undefined until the accounts are there. */
  accountCount: number | undefined
  currency: Currency
  /** What is in the other currencies, if there are any. */
  others: ReactNode
  /** This one. */
  month: string
  /** Undefined, as `months`, until it is there. */
  firstMonth: string | undefined
  months: CashFlowMonth[] | undefined
  /** Of what was kept. The line comes with the figure itself. */
  failed: boolean
  onRetry: () => void
}) {
  const points = balancePoints(cash, month)
  const last = points.length - 1
  const at = Math.min(reading ?? last, last)
  // By how much what is in the accounts changed, exchanges included: what the last step of the line is.
  const change = subtract(cash.months.at(-1)!, cash.months.at(-2) ?? cash.before)
  const before = addMonths(month, -1)
  const kept = (of: CashFlowMonth[], one: string) => (
    <Money once signed money={{ amount: keptOf(of, currency)(one), currency }} />
  )
  const names: [GraphView, string][] = [
    ['accounts', 'In the accounts'],
    ['kept', 'Monthly'],
  ]

  return (
    <>
      <HeroNote>
        {view === 'accounts' && reading !== null ? (
          <>
            <Money once money={{ amount: points[at]!.amount, currency }} /> {points[at]!.when}
          </>
        ) : view === 'kept' && months && firstMonth ? (
          <>
            {kept(months, month)} in {formatShortMonth(month)} so far
            {!month.endsWith('-01') && before >= firstMonth && (
              <>
                , {kept(months, before)} in {formatShortMonth(before)}
              </>
            )}
          </>
        ) : (
          <>
            {accountCount !== undefined && `in ${accountCount === 1 ? '1 account' : `${accountCount} accounts`}, `}
            <Money once signed money={{ amount: change, currency }} /> this month
          </>
        )}
      </HeroNote>
      <div className={styles.graph}>
        {view === 'accounts' ? (
          <BalanceLine points={points} currency={currency} year={month.slice(0, 4)} at={at} onRead={onRead} />
        ) : months && firstMonth ? (
          <KeptBars currency={currency} month={month} thisMonth={month} firstMonth={firstMonth} months={months} />
        ) : failed ? (
          <p className={styles.graphState} role="alert">
            The graph could not be loaded. <Retry onClick={onRetry} />
          </p>
        ) : (
          <p className={styles.graphState}>Loading…</p>
        )}
      </div>
      <div className={graphNames.names} role="group" aria-label="Graph">
        <GraphSwitch views={names} view={view} onView={onView} />
        {others ?? (
          <span className={graphNames.end}>
            <span aria-hidden="true">Tap to switch</span>
          </span>
        )}
      </div>
    </>
  )
}

/** A row that leads to the page with more about it. Without `to`, there is no such page to lead to. */
function Row({ to, name, about, children }: { to?: string; name: string; about?: ReactNode; children?: ReactNode }) {
  const content = (
    <>
      <span className={styles.name}>
        {name}
        {about && <small>{about}</small>}
      </span>
      {children && <span className={styles.value}>{children}</span>}
    </>
  )
  return (
    <li>
      {to ? (
        <Link to={to} className={styles.row}>
          {content}
          <Icon name="next" />
        </Link>
      ) : (
        <div className={styles.row}>{content}</div>
      )}
    </li>
  )
}

/**
 * A heading with its rows: lines of a list as `children`, or anything else as `body`. With neither it waits for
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
  const addsPayments = useAddsPayments()
  // The currency that was on the screen when the drawer was opened, as long as it is open.
  const [adding, setAdding] = useState<Currency | null>(null)
  const [view, setView] = useState<GraphView>('accounts')
  const [reading, setReading] = useState<number | null>(null)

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
  // What is in the accounts at the end of this month: a payment dated later is not in it yet.
  const cash = have?.find((one) => one.currency === currency)?.cash
  const balance = cash?.months.at(-1)
  const forecast = useForecast(currency)
  // Each is asked for on its own, so that one can fail alone.
  const pairSuggestions = useTransferSuggestions()
  const ruleSuggestions = useRuleSuggestions()
  const uncategorized = useTransactions(WITHOUT_CATEGORY)

  // Another currency or graph starts again at the present.
  const chooseCurrency = (next: Currency) => {
    setReading(null)
    setCurrency(next)
  }
  const show = (next: GraphView) => {
    setReading(null)
    setView(next)
  }
  const swipe = (by: -1 | 1) => {
    setReading(null)
    turn(by)
  }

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
  // With "over" beside one amount, the others keep its room, so that the numbers end on one line.
  const overRoom = over ? OVER : undefined
  const days = daysBetween(day, monthEnd(month)) - 1

  const to = (page: string) => `${page}?${new URLSearchParams({ currency: currency ?? '' })}`
  const year = month.slice(0, 4)
  // Undefined while on its way and after a failure, which is not the same as none.
  const pairs = pairSuggestions.data?.length
  const rules = ruleSuggestions.data?.length
  // Of all currencies, and counted by whatever serves the data: the list behind it comes in pages.
  const withoutCategory = uncategorized.data?.pages[0]?.payments ?? 0
  const toLookAt = withoutCategory > 0 || !!pairs || !!rules
  const lookFailed = pairSuggestions.isError || ruleSuggestions.isError || uncategorized.isError
  // Only a figure of the currency and the year that are asked for is shown under their names. The sample
  // data is not asked for a year: it answers for its own day.
  const answer = forecast.data
  const ahead =
    answer && answer.currency === currency && (!savesBooks || answer.year === Number(year)) ? answer : undefined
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
        add={addsPayments && currency ? { label: 'Add transaction', onClick: () => setAdding(currency) } : undefined}
      >
        {have && cash && balance !== undefined && currency && (
          <Hero expandable onSwipe={swipe} canSwipe={() => currencies.length > 1} at={currencies.indexOf(currency)} onTap={() => show(view === 'accounts' ? 'kept' : 'accounts')}>
            <Figure
              currencies={currencies}
              onCurrency={chooseCurrency}
              figures={[{ money: { amount: balance, currency }, words: 'in the accounts', wordsUnseen: true }]}
              // Beside the names of the graphs instead.
              dots={false}
            />
            {accountCount === undefined && accounts.isError && (
              <div role="alert">
                <HeroNote>
                  The accounts could not be counted. <Retry onClick={() => void accounts.refetch()} />
                </HeroNote>
              </div>
            )}
            <History
              view={view}
              onView={show}
              reading={reading}
              onRead={setReading}
              cash={cash}
              accountCount={accountCount}
              currency={currency}
              others={
                currencies.length > 1 ? (
                  <ul className={styles.also} aria-label="In other currencies">
                    {have
                      .filter((one) => one.currency !== currency)
                      .sort((a, b) => currencies.indexOf(a.currency) - currencies.indexOf(b.currency))
                      .map((one) => {
                        const [sign, code, number] = splitMoney({ amount: one.cash.months.at(-1)!, currency: one.currency })
                        return (
                          <li key={one.currency}>
                            {sign}
                            <small>{code.trim()}</small>
                            {number}
                          </li>
                        )
                      })}
                  </ul>
                ) : undefined
              }
              month={month}
              firstMonth={firstMonth}
              months={months}
              failed={history.isError || flow.isError}
              onRetry={() => {
                void history.refetch()
                void flow.refetch()
              }}
            />
            {/* Under the graph while it fills the page. */}
            <HeroMore>
              <HomeGraphPage
                view={view}
                cash={cash}
                currency={currency}
                month={month}
                firstMonth={firstMonth}
                months={months}
                accounts={accounts.data}
                balances={summary.data?.balances ?? []}
              />
            </HeroMore>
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
                        {amount(total.income)} in, {amount(total.spending)} out
                      </>
                    }
                  >
                    <RowAmount signed money={{ amount: total.net, currency }} units={overRoom} />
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
                        units={overRoom}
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

          <Group title="Where this is going" failed={forecast.isError} onRetry={() => void forecast.refetch()}>
            {ahead && (
              <Row
                to={to('/reports/forecast')}
                name={`${currency} at the end of ${year}`}
                about={
                  !ahead.basedOn
                    ? 'No complete month to go by yet'
                    : month.endsWith('-12')
                      ? 'If December goes on like the months before'
                      : 'If the rest of the year goes like the months before'
                }
              >
                {/* Without a month to go by, it would only say what is there now once more. */}
                {ahead.basedOn > 0 && <RowAmount money={{ amount: ahead.cashAtYearEnd, currency }} units={overRoom} />}
              </Row>
            )}
          </Group>

          {/* Nothing to look at: no group at all. */}
          {(lookFailed || toLookAt) && (
            <Group
              title="To look at"
              failed={lookFailed}
              onRetry={() => {
                for (const query of [uncategorized, pairSuggestions, ruleSuggestions]) {
                  if (query.isError) void query.refetch()
                }
              }}
            >
              {toLookAt && (
                <>
                  {withoutCategory > 0 && (
                    <Row
                      to="/transactions?category=none"
                      name={countText(withoutCategory, [
                        'transaction without a category',
                        'transactions without a category',
                      ])}
                    />
                  )}
                  {!!pairs && (
                    <Row
                      to="/transfers"
                      name={
                        pairs === 1
                          ? '1 pair that looks like a transfer'
                          : `${pairs}${pairs === MOST_SUGGESTED_PAIRS ? ' or more' : ''} pairs that look like transfers`
                      }
                    />
                  )}
                  {!!rules && (
                    <Row
                      to="/category-rules"
                      name={rules === 1 ? '1 category rule suggested' : `${rules} category rules suggested`}
                    />
                  )}
                </>
              )}
            </Group>
          )}
        </div>
      )}
      {adding && <PaymentDrawer currency={adding} onClose={() => setAdding(null)} />}
    </>
  )
}
