import { useState } from 'react'
import { Link } from 'react-router'
import { HoldingDialog } from '../components/HoldingDialog.tsx'
import { EmptyPage } from '../components/EmptyPage.tsx'
import { Money } from '../components/Money.tsx'
import { LoadState, PageHeader } from '../components/Page.tsx'
import { formatDay } from '../data/dates.ts'
import { negate, totalsByCurrency } from '../data/money.ts'
import { useNetWorth, useSavesHoldings } from '../data/queries.ts'
import type { Holding, HoldingKind } from '../data/types.ts'
import styles from './net-worth.module.css'

const GROUPS: { kind: HoldingKind; label: string }[] = [
  { kind: 'investment', label: 'Investments' },
  { kind: 'asset', label: 'Other assets' },
  { kind: 'loan', label: 'Loans' },
  { kind: 'liability', label: 'Other liabilities' },
]

const isOwed = (kind: HoldingKind) => kind === 'loan' || kind === 'liability'

/** As it is shown: what is owed stands with a minus, as an expenditure does. */
const shownMoney = ({ kind, value, currency }: Holding) => ({ amount: isOwed(kind) ? negate(value) : value, currency })

/** What is owned and owed beside the accounts. Each currency has its own sum. */
export default function NetWorthPage() {
  const netWorth = useNetWorth()
  const data = netWorth.data
  const saves = useSavesHoldings()
  /** The holding whose dialog is open, or 'new' for the one that adds. */
  const [open, setOpen] = useState<Holding | 'new' | null>(null)
  const onOpen = (holding: Holding) => setOpen(holding)

  if (data && !data.holdings.length && !data.currencies.length)
    return <EmptyPage title="Net worth" text="Net worth is only in the sample preview for now." />

  return (
    <>
      <PageHeader title="Net worth" back={{ to: '/more', label: 'Back to More' }} short="Owned and owed"
        add={saves ? { label: 'Add holding', onClick: () => setOpen('new') } : undefined}
      />
      {!data ? (
        <LoadState failed={netWorth.isError} onRetry={() => void netWorth.refetch()} />
      ) : (
        <>
          <div className={styles.summaries}>
            {data.currencies.map(({ currency, accounts, owned, owed, net }) => (
              <section key={currency} className={styles.summary} aria-label={`Net worth in ${currency}`}>
                <h2 className={styles.netLabel}>Net worth</h2>
                <p className={styles.net}>
                  <Money money={{ amount: net, currency }} />
                </p>
                <dl className={styles.lines}>
                  <div>
                    <dt>Accounts</dt>
                    <dd>
                      <Money money={{ amount: accounts, currency }} />
                    </dd>
                  </div>
                  <div>
                    <dt>Owned</dt>
                    <dd>
                      <Money money={{ amount: owned, currency }} />
                    </dd>
                  </div>
                  <div>
                    <dt>Owed</dt>
                    <dd>
                      <Money money={{ amount: negate(owed), currency }} />
                    </dd>
                  </div>
                </dl>
              </section>
            ))}
          </div>
          {GROUPS.map(({ kind, label }) => {
            const holdings = data.holdings.filter((holding) => holding.kind === kind)
            return (
              <section key={kind} aria-label={label}>
                <div className={styles.band}>
                  <h2>{label}</h2>
                  <span className={styles.sums}>
                    {totalsByCurrency(holdings.map(shownMoney)).map((sum) => (
                      <span key={sum.currency}>
                        <Money money={sum} />
                      </span>
                    ))}
                  </span>
                </div>
                {holdings.length ? (
                  <ul className={styles.list}>
                    {holdings.map((holding) => (
                      <li key={holding.id}>
                        <button type="button" className={styles.row} onClick={() => onOpen(holding)}>
                          <span className={styles.words}>
                            <span className={styles.name}>{holding.name}</span>
                            <span className={styles.detail}>
                              as of {formatDay(holding.asOf)}
                              {holding.note ? ` · ${holding.note}` : ''}
                            </span>
                          </span>
                          <span className={styles.amount}>
                            <Money money={shownMoney(holding)} />
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={styles.none}>None yet</p>
                )}
              </section>
            )
          })}
          <p className={styles.pointer}>
            Accounts with transactions are on <Link to="/transactions">Transactions</Link>
          </p>
        </>
      )}
      {open && <HoldingDialog holding={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}
    </>
  )
}
