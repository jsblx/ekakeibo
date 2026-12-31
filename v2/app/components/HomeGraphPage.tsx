import { formatShortMonth, monthsFrom } from '../data/dates.ts'
import {
  addAmounts,
  formatPercent,
  larger,
  negate,
  percentOf,
  percentText,
  signOf,
  subtract,
  type Currency,
} from '../data/money.ts'
import type { Account, AccountSummary, CashFlowMonth, CurrencySummary } from '../data/types.ts'
import { keptOf } from './CashFlowGraph.tsx'
import { AmountRows, KeyFigures, Section } from './GraphPage.tsx'
import styles from './HomeGraphPage.module.css'
import { Money } from './Money.tsx'

/**
 * What Home shows under its graph on the full page: the key figures of the year, the numbers behind
 * the graph that shows, and where the money is, account by account.
 */

/** By how much an amount changed, and how many percent of what it was that is. Null without something to start from. */
export function changeOf(from: string, to: string): { amount: string; percent: string | null } {
  const amount = subtract(to, from)
  return { amount, percent: signOf(from) > 0 ? percentText(amount, from) : null }
}

/** What was in the accounts at the end of each month of the year, with the change from the month before. */
export function monthEnds(cash: CurrencySummary['cash'], month: string) {
  return monthsFrom(`${month.slice(0, 4)}-01`, cash.months.length).map((one, i) => ({
    month: one,
    amount: cash.months[i]!,
    change: subtract(cash.months[i]!, cash.months[i - 1] ?? cash.before),
  }))
}

/** What was kept in each month from `from` to `until`, with the sum of the months up to it. */
export function runningKept(months: CashFlowMonth[], currency: Currency, from: string, until: string) {
  const keptIn = keptOf(months, currency)
  let total = '0.00'
  return monthsFrom(`${until.slice(0, 4)}-01`, 12)
    .filter((one) => one >= from && one <= until)
    .map((one) => {
      const kept = keptIn(one)
      total = addAmounts(total, kept)
      return { month: one, kept, total }
    })
}

/**
 * The accounts of one currency with what is on each, the largest first. `share` is how many percent
 * of all that is held it is; a debt has none, since it is no part of what is held.
 */
export function accountShares(accounts: Account[], balances: AccountSummary['balances'], currency: Currency) {
  const of = accounts
    .filter((account) => account.currency === currency)
    .map(({ id, name }) => ({ id, name, balance: balances.find((one) => one.accountId === id)?.balance ?? '0.00' }))
  const held = addAmounts('0.00', ...of.filter((one) => signOf(one.balance) > 0).map((one) => one.balance))
  return of
    .sort((a, b) => signOf(subtract(b.balance, a.balance)) || a.name.localeCompare(b.name))
    .map((one) => ({ ...one, share: signOf(one.balance) > 0 ? percentOf(one.balance, held) : null }))
}

/** The one with the largest amount, or with the smallest. The earlier of two that are the same. */
function extreme<T>(of: T[], amountOf: (one: T) => string, lowest = false) {
  const value = (one: T) => (lowest ? negate(amountOf(one)) : amountOf(one))
  const most = of.map(value).reduce(larger)
  return of.find((one) => value(one) === most)!
}

export function HomeGraphPage({
  view,
  cash,
  currency,
  month,
  firstMonth,
  months,
  accounts,
  balances,
}: {
  view: 'accounts' | 'kept'
  cash: CurrencySummary['cash']
  currency: Currency
  /** This one. */
  month: string
  /** Undefined, as `months` and `accounts`, until it is there. */
  firstMonth: string | undefined
  months: CashFlowMonth[] | undefined
  accounts: Account[] | undefined
  balances: AccountSummary['balances']
}) {
  const money = (amount: string) => ({ amount, currency })
  const now = cash.months.at(-1)!
  const ends = monthEnds(cash, month)
  const kept = months && firstMonth ? runningKept(months, currency, firstMonth, month) : undefined
  const year = month.slice(0, 4)
  const shares = accounts && accountShares(accounts, balances, currency)
  const named = (label: string, one: { month: string }) => `${label}, ${formatShortMonth(one.month)}`

  let figures
  if (view === 'accounts') {
    const change = changeOf(cash.before, now)
    const high = extreme(ends, (one) => one.amount)
    const low = extreme(ends, (one) => one.amount, true)
    figures = [
      [
        { label: 'Now', money: money(now) },
        {
          label: `Change in ${year}${change.percent === null ? '' : ` (${formatPercent(change.percent, { signed: true })})`}`,
          money: money(change.amount),
        },
      ],
      [
        { label: named('Highest', high), money: money(high.amount) },
        { label: named('Lowest', low), money: money(low.amount) },
      ],
    ]
  } else if (kept?.length) {
    const best = extreme(kept, (one) => one.kept)
    const worst = extreme(kept, (one) => one.kept, true)
    figures = [
      [
        { label: 'Now', money: money(now) },
        { label: `Kept in ${year}`, money: money(kept.at(-1)!.total) },
      ],
      [
        { label: named('Best month', best), money: money(best.kept) },
        { label: named('Worst month', worst), money: money(worst.kept) },
      ],
    ]
  }

  return (
    <>
      {figures && (
        <Section title={`${year} so far`}>
          <div className={styles.figures}>
            {figures.map((row, i) => (
              <KeyFigures key={i} figures={row} />
            ))}
          </div>
        </Section>
      )}
      {shares && shares.length > 0 && (
        <Section title="Where it is now">
          <ul className={styles.accounts} aria-label={`${currency} accounts`}>
            {shares.map((one) => (
              <li key={one.id}>
                <span>{one.name}</span>
                <small>{one.share === null ? (signOf(one.balance) < 0 ? 'owed' : '') : `${one.share}%`}</small>
                <b>
                  <Money money={money(one.balance)} />
                </b>
                {one.share !== null && <i style={{ width: `${one.share}%` }} aria-hidden="true" />}
              </li>
            ))}
          </ul>
        </Section>
      )}
      {view === 'accounts' ? (
        <Section title="At the end of each month">
          <AmountRows
            columns={['In the accounts', 'Change']}
            rows={ends.map((one) => ({
              label: formatShortMonth(one.month),
              amounts: [money(one.amount), money(one.change)],
              on: one.month === month,
            }))}
          />
        </Section>
      ) : (
        kept && (
          <Section title="Kept each month">
            <AmountRows
              columns={['Kept', 'Total so far']}
              rows={kept.map((one) => ({
                label: formatShortMonth(one.month),
                amounts: [money(one.kept), money(one.total)],
                on: one.month === month,
              }))}
            />
          </Section>
        )
      )}
    </>
  )
}
