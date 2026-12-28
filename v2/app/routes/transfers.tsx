import { useCallback, useMemo } from 'react'
import controls from '../components/Controls.module.css'
import { DataList, toEntries, type Column, type RowDetails } from '../components/DataList.tsx'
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

const nameOf = ({ out, in: into }: TransferSuggestion) =>
  `${formatMoney(into.money)} from ${out.accountName} to ${into.accountName}, ${formatDay(out.date)}`

export default function Transfers() {
  const { data, isError, refetch } = useTransferSuggestions()
  const save = useChange()
  const { mutate, isPending } = save
  const entries = useMemo(() => toEntries(data ?? []), [data])
  const dismiss = useCallback(
    ({ out, in: into }: TransferSuggestion) =>
      mutate({ method: 'POST', path: 'transfer-suggestions/dismiss', body: { outId: out.id, inId: into.id } }),
    [mutate],
  )
  const pair = useCallback(
    ({ out, in: into }: TransferSuggestion) =>
      mutate({ method: 'PUT', path: `transactions/${out.id}/transfer`, body: { transactionId: into.id } }),
    [mutate],
  )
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
        phone: 'action',
        end: true,
        cell: (suggestion) => {
          const name = nameOf(suggestion)
          return (
            <div className={buttons.row}>
              <button
                type="button"
                className={controls.quietButton}
                aria-label={`Not a transfer: ${name}`}
                disabled={isPending}
                onClick={() => dismiss(suggestion)}
              >
                Not a transfer
              </button>
              <button
                type="button"
                className={controls.button}
                aria-label={`Pair: ${name}`}
                disabled={isPending}
                onClick={() => pair(suggestion)}
              >
                Pair
              </button>
            </div>
          )
        },
      },
    ],
    [dismiss, pair, isPending],
  )

  const rowOf = (suggestion: TransferSuggestion): RowDetails => ({
    name: nameOf(suggestion),
    facts: [
      ['Out', `${formatDay(suggestion.out.date)} · ${suggestion.out.description}`],
      ['In', `${formatDay(suggestion.in.date)} · ${suggestion.in.description}`],
    ],
    actions: [
      { label: 'Pair as transfer', disabled: isPending, onSelect: () => pair(suggestion) },
      { label: 'Not a transfer', disabled: isPending, onSelect: () => dismiss(suggestion) },
    ],
  })

  return (
    <>
      <PageHeader title="Transfers" back={{ to: '/transactions', label: 'Back to Transactions' }} />
      <p className={styles.text}>
        <span className={list.phoneOnly}>Hold a pair to answer: a transfer, or not. </span>
        Money moved between your own accounts is neither spending nor income. Listed here are pairs in one currency with
        the same amount, at most three days apart. Between two currencies, or further apart, open one of the transactions
        and choose “Pair as transfer”.
      </p>
      <Problem error={save.error} />
      {data ? (
        <DataList
          label="Suggested transfers"
          columns={columns}
          entries={entries}
          rowOf={rowOf}
          emptyText="Nothing to suggest."
        />
      ) : (
        <LoadState failed={isError} onRetry={() => void refetch()} />
      )}
    </>
  )
}
