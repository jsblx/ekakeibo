import { formatDay } from '../data/dates.ts'
import { formatMoney, signOf } from '../data/money.ts'
import type { LooseEntry } from '../data/types.ts'
import { EditIcon } from './Controls.tsx'
import controls from './Controls.module.css'
import type { Column, RowDetails } from './DataList.tsx'
import { Amount } from './Money.tsx'
import type { TransactionStart } from './PaymentDrawer.tsx'
import styles from './transactionLines.module.css'

/** Money that is in no account, as rows among Transactions: lent, owed or paid ahead. */

type OnOpen = (entry: LooseEntry, start: TransactionStart) => void

/** Without `onOpen`, nothing can be changed. */
export function looseColumns(onOpen?: OnOpen): Column<LooseEntry>[] {
  const columns: Column<LooseEntry>[] = [
    // On a phone, the day is the heading.
    { header: 'Date', width: '100px', phone: 'hidden', cell: (entry) => formatDay(entry.date) },
    { header: 'Description', width: 'minmax(0, 1fr)', phone: 'title', cell: (entry) => entry.description },
    {
      header: 'Category',
      width: '220px',
      phone: 'detail',
      cell: (entry) => (
        <>
          {entry.item ?? <span className={styles.missing}>No category</span>}
          {entry.note && ', with a note'}
        </>
      ),
    },
    {
      header: 'Amount',
      width: '190px',
      phone: 'value',
      end: true,
      cell: ({ money }) => (
        <strong>
          <Amount money={money} signed tone={signOf(money.amount) > 0 ? 'in' : undefined} />
        </strong>
      ),
    },
  ]
  if (!onOpen) return columns
  return [
    ...columns,
    {
      header: 'Actions',
      hideHeader: true,
      width: '44px',
      phone: 'action',
      cell: (entry) => (
        <button
          type="button"
          className={controls.iconButton}
          aria-label={`Edit ${entry.description}, ${formatDay(entry.date)}`}
          onClick={() => onOpen(entry, 'edit')}
        >
          <EditIcon />
        </button>
      ),
    },
  ]
}

export function looseDetails(entry: LooseEntry, onOpen?: OnOpen): RowDetails {
  return {
    name: entry.description,
    about: `${formatDay(entry.date)} · ${formatMoney(entry.money, { signed: true })}`,
    facts: [
      ['Date', formatDay(entry.date)],
      ['Account', 'none yet, so in no balance'],
      ['Seen by', 'only you'],
      ...(entry.note ? [['Note', entry.note] as [string, string]] : []),
    ],
    actions: onOpen
      ? [
          { label: 'Edit', onSelect: () => onOpen(entry, 'edit') },
          { label: 'Delete…', danger: true, onSelect: () => onOpen(entry, 'delete') },
        ]
      : [],
  }
}
