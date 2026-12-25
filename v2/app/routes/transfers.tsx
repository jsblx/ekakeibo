import { useMemo } from 'react'
import { Link } from 'react-router'
import controls from '../components/Controls.module.css'
import { DataList, toEntries, type Column } from '../components/DataList.tsx'
import styles from '../components/ImportReview.module.css'
import { LoadState, PageHeader, Problem } from '../components/Page.tsx'
import list from '../components/PagedList.module.css'
import buttons from '../components/TransferDialogs.module.css'
import { formatDay } from '../data/dates.ts'
import { formatMoney } from '../data/money.ts'
import { useChange } from '../data/sharing.ts'
import type { TransferSide, TransferSuggestion } from '../data/transfer-types.ts'
import { useTransferSuggestions } from '../data/transfers.ts'

const sideText = (side: TransferSide) => (
  <span className={list.small}>
    {formatDay(side.date)} · {side.description}
  </span>
)

export default function Transfers() {
  const { data, isError, refetch } = useTransferSuggestions()
  const save = useChange()
  const { mutate, isPending } = save
  const entries = useMemo(() => toEntries(data ?? []), [data])
  const columns = useMemo(
    (): Column<TransferSuggestion>[] => [
      {
        header: 'From',
        width: 'minmax(0, 1fr)',
        phone: 'title',
        cell: ({ out }) => (
          <>
            From {out.accountName}
            {sideText(out)}
          </>
        ),
      },
      {
        header: 'To',
        width: 'minmax(0, 1fr)',
        phone: 'detail',
        cell: (pair) => (
          <>
            To {pair.in.accountName}
            {sideText(pair.in)}
          </>
        ),
      },
      {
        header: 'Amount',
        width: '140px',
        phone: 'value',
        end: true,
        cell: (pair) => <strong className={list.amount}>{formatMoney(pair.in.money)}</strong>,
      },
      {
        header: 'Actions',
        hideHeader: true,
        width: '230px',
        phone: 'wide',
        end: true,
        cell: ({ out, in: into }) => {
          const name = `${formatMoney(into.money)} from ${out.accountName} to ${into.accountName}, ${formatDay(out.date)}`
          return (
            <div className={buttons.row}>
              <button
                type="button"
                className={controls.quietButton}
                aria-label={`Not a transfer: ${name}`}
                disabled={isPending}
                onClick={() =>
                  mutate({ method: 'POST', path: 'transfer-suggestions/dismiss', body: { outId: out.id, inId: into.id } })
                }
              >
                Not a transfer
              </button>
              <button
                type="button"
                className={controls.button}
                aria-label={`Pair: ${name}`}
                disabled={isPending}
                onClick={() =>
                  mutate({ method: 'PUT', path: `transactions/${out.id}/transfer`, body: { transactionId: into.id } })
                }
              >
                Pair
              </button>
            </div>
          )
        },
      },
    ],
    [mutate, isPending],
  )

  return (
    <>
      <Link className={list.open} to="/transactions">
        Transactions
      </Link>
      <PageHeader title="Transfers" />
      <p className={styles.text}>
        Money moved between your own accounts is neither spending nor income. Listed here are pairs in one currency with
        the same amount, at most three days apart. Between two currencies, or further apart, open one of the transactions
        and choose “Pair as transfer”.
      </p>
      <Problem error={save.error} />
      {data ? (
        <DataList label="Suggested transfers" columns={columns} entries={entries} emptyText="Nothing to suggest." />
      ) : (
        <LoadState failed={isError} onRetry={() => void refetch()} />
      )}
    </>
  )
}
