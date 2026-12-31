import type { MouseEvent } from 'react'
import { formatShortMonth } from '../data/dates.ts'
import { barPlaces } from '../data/graph-scale.ts'
import {
  CURRENCIES,
  formatMoney,
  larger,
  negate,
  percentOf,
  signOf,
  symbolOf,
  type Currency,
  type Money as Value,
} from '../data/money.ts'
import type { Account, AccountSummary, CurrencySummary } from '../data/types.ts'
import styles from './AccountHeader.module.css'
import { NOT_IN_ACCOUNT, NOT_IN_ACCOUNT_LABEL } from './looseAccount.ts'
import { Money } from './Money.tsx'
import { AccountMore } from './AccountMore.tsx'
import { cutSaid, ScaleCut } from './ScaleCut.tsx'
import { Figure, GraphSwitch, Hero, HeroMore, HeroNote } from './Page.tsx'

/** What the graph under the balance shows. */
export type AccountView = 'flow' | 'months'

/** In the order in which currencies stand large: CAD if it is there. */
export function inOrder<T extends { currency: Currency }>(values: T[]): T[] {
  const rank = (currency: Currency) => (CURRENCIES.indexOf(currency) + 1 || CURRENCIES.length + 1)
  return [...values].sort((a, b) => rank(a.currency) - rank(b.currency))
}

/** The one that stands large. */
export const mainCurrency = ({ currencies }: AccountSummary): CurrencySummary | undefined => inOrder(currencies)[0]

const monthName = (year: string, index: number) => formatShortMonth(`${year}-${String(index + 1).padStart(2, '0')}`)

/** The twelve months by their first letter, with the one that is shown in full. */
function MonthLetters({ year, current, short }: { year: string; current: number; short?: boolean }) {
  return (
    <span className={styles.letters} aria-hidden="true">
      {Array.from({ length: 12 }, (_, i) => {
        const name = monthName(year, i)
        // With little room, only every third one and the current one.
        const text = short ? (i === current || i % 3 === 0 ? name[0] : '') : i === current ? name : name[0]
        return (
          <span key={i} className={i === current ? styles.current : undefined}>
            {text}
          </span>
        )
      })}
    </span>
  )
}

/**
 * One bar for each month, above the line for more and below it for less. Months that are all above
 * zero rise from a cut base instead, which is marked.
 */
export function Bars({ year, months, currency }: { year: string; months: string[]; currency: Currency }) {
  const places = barPlaces(months)
  const from = { amount: places.low, currency }
  const label = months
    .map((amount, i) => `${monthName(year, i)} ${formatMoney({ amount, currency }, { signed: true })}`)
    .join(', ')
  return (
    <span
      className={styles.bars}
      role="img"
      data-cut={places.cut || undefined}
      aria-label={`Change in each month of ${year}, in ${currency}: ${label}${places.cut ? `; ${cutSaid(from)}` : ''}`}
    >
      {Array.from({ length: 12 }, (_, i) => {
        const value = months[i]
        const { top, height, below } = value === undefined ? { top: 0, height: 0, below: false } : places.bar(value)
        return (
          <span key={i} className={i === months.length - 1 ? styles.current : undefined} data-bar>
            <i className={below ? styles.down : undefined} style={{ top: `${top}%`, height: `${height}%` }} />
          </span>
        )
      })}
      {places.cut ? <ScaleCut from={from} /> : <span className={styles.zero} data-zero style={{ top: `${places.zero}%` }} />}
    </span>
  )
}

/** The figure of a month that stands in the table or under a bar. Its currency is named beside it. */
const amountOf = (amount: string, currency: Currency, signed = false) => (
  <Money once signed={signed} money={{ amount, currency }} />
)

/** All accounts: a line for each currency. Currencies are never added up. */
function AllAccounts({
  currencies,
  main,
  view,
  month,
}: {
  currencies: CurrencySummary[]
  main: Currency
  view: AccountView
  month: string
}) {
  const year = month.slice(0, 4)
  const name = formatShortMonth(month)
  return (
    <table className={styles.accounts}>
      <thead>
        <tr>
          <th scope="col">Without transfers</th>
          {view === 'months' ? (
            <>
              <th scope="col" className={styles.graphCell}>
                <span className={styles.unseen}>Monthly</span>
                <MonthLetters year={year} current={Number(month.slice(5)) - 1} short />
              </th>
              <th scope="col">{name}</th>
            </>
          ) : (
            <>
              <th scope="col">In {name}</th>
              <th scope="col">Out {name}</th>
            </>
          )}
        </tr>
      </thead>
      <tbody>
        {currencies.map((line) => (
          <tr key={line.currency}>
            <th scope="row">
              {line.currency === main ? (
                symbolOf(line.currency)
              ) : (
                <b>{formatMoney({ amount: line.balance, currency: line.currency })}</b>
              )}
            </th>
            {view === 'months' ? (
              <>
                <td className={styles.graphCell}>
                  <Bars year={year} months={line.months} currency={line.currency} />
                </td>
                <td>{amountOf(line.months.at(-1)!, line.currency, true)}</td>
              </>
            ) : (
              <>
                <td>{amountOf(line.in, line.currency)}</td>
                {/* What went out carries a minus. */}
                <td>{amountOf(negate(line.out), line.currency)}</td>
              </>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** One account: what came in and went out, or by how much it changed in each month. */
function OneAccount({ line, view, month }: { line: CurrencySummary; view: AccountView; month: string }) {
  const year = month.slice(0, 4)
  const name = formatShortMonth(month)
  const { currency, months } = line
  if (view === 'months') {
    const before = months.at(-2)
    return (
      <>
        <Bars year={year} months={months} currency={currency} />
        <MonthLetters year={year} current={months.length - 1} />
        <p className={styles.under}>
          {amountOf(months.at(-1)!, currency, true)} in {name} so far
          {before !== undefined && (
            <>
              , {amountOf(before, currency, true)} in {monthName(year, months.length - 2)}
            </>
          )}
        </p>
      </>
    )
  }
  const most = larger(line.in, line.out)
  return (
    <div className={styles.flow}>
      {[
        ['In', line.in, styles.in],
        ['Out', line.out, styles.out],
      ].map(([word, amount, colour]) => (
        <p key={word}>
          <span>
            {word} {name}
          </span>{' '}
          {/* What went out carries a minus. The bar keeps the amount as it is. */}
          <span>{amountOf(word === 'Out' ? negate(amount!) : amount!, currency)}</span>
          <i className={colour} style={{ width: `${signOf(most) === 0 ? 0 : percentOf(amount!, most)}%` }} />
        </p>
      ))}
    </div>
  )
}

/** What is in no account: a sum for each currency, and in no balance. */
function NoAccount({ totals }: { totals: Value[] | undefined }) {
  if (!totals) return <HeroNote>Loading…</HeroNote>
  return (
    <>
      {totals.length > 0 && (
        <Figure figures={inOrder(totals).map((money) => ({ money, signed: true, words: 'in no account' }))} />
      )}
      <HeroNote>
        {totals.length > 0 ? 'Lent, owed or paid ahead. In no balance.' : 'Nothing is lent, owed or paid ahead.'}
      </HeroNote>
    </>
  )
}

interface Props {
  /** The sums of what is in no account. Undefined while they are on their way. */
  loose: Value[] | undefined
  /** Undefined while it is on its way. */
  summary: AccountSummary | undefined
  /** "YYYY-MM". */
  month: string
  accounts: Account[]
  /** Empty is all accounts, and NOT_IN_ACCOUNT is what is in none. */
  accountId: string
  /** The account last asked for, which may still be loading: turns count from it. */
  chosenId: string
  onAccount: (accountId: string) => void
  view: AccountView
  onView: (view: AccountView) => void
}

/**
 * The balance of the chosen account or of all of them, with a graph. A swipe goes to the next
 * account, a tap switches the graph; the account in the title and the name of the graph do the same.
 */
export function AccountHeader({ loose, summary, month, accounts, accountId, chosenId, onAccount, view, onView }: Props) {
  const ids = ['', ...accounts.map(({ id }) => id), NOT_IN_ACCOUNT]
  const isLoose = accountId === NOT_IN_ACCOUNT
  const at = Math.max(ids.indexOf(accountId), 0)
  const turn = (by: -1 | 1) => onAccount(ids[(Math.max(ids.indexOf(chosenId), 0) + by + ids.length) % ids.length]!)
  const main = summary && mainCurrency(summary)
  const name = isLoose
    ? NOT_IN_ACCOUNT_LABEL
    : (accounts.find(({ id }) => id === accountId)?.name ?? 'All accounts')

  function tap(event: MouseEvent) {
    // There are no months of what is in no account.
    if (isLoose) return
    // A button does what it says. A sheet opened from here stands elsewhere in the document.
    const target = event.target as Element
    if (!event.currentTarget.contains(target) || target.closest('a, button')) return
    onView(view === 'flow' ? 'months' : 'flow')
  }

  return (
    <Hero expandable onSwipe={turn} at={at}>
      <div className={styles.header} onClick={tap}>
        {isLoose ? (
          <NoAccount totals={loose} />
        ) : !summary ? (
          <div className={styles.view}>
            <HeroNote>Loading…</HeroNote>
          </div>
        ) : !main ? (
          <HeroNote>No accounts yet.</HeroNote>
        ) : (
          <>
            <Figure figures={[{ money: { amount: main.balance, currency: main.currency }, words: 'now' }]} />
            <div className={styles.view}>
              {accountId ? (
                <OneAccount line={main} view={view} month={month} />
              ) : (
                <AllAccounts
                  currencies={[...summary.currencies].sort((a, b) =>
                    a === main ? -1 : b === main ? 1 : a.currency.localeCompare(b.currency),
                  )}
                  main={main.currency}
                  view={view}
                  month={month}
                />
              )}
            </div>
          </>
        )}
        <div className={styles.switch}>
          {!isLoose && (
            <GraphSwitch
              views={
                [
                  ['flow', 'In and out'],
                  ['months', 'Monthly'],
                ] as const
              }
              view={view}
              onView={onView}
            />
          )}
          <span className={styles.dots} role="img" aria-label={`${name}, ${at + 1} of ${ids.length}`}>
            {ids.map((id) => (
              <i key={id} className={id === accountId ? styles.on : undefined} />
            ))}
          </span>
        </div>
      </div>
      {!isLoose && summary && main && (
        <HeroMore>
          <AccountMore lines={accountId ? [main] : inOrder(summary.currencies)} month={month} oneAccount={accountId !== ''} />
        </HeroMore>
      )}
    </Hero>
  )
}
