import { formatDay } from '../data/dates.ts'
import { formatMoney, signOf } from '../data/money.ts'
import type { Transaction } from '../data/types.ts'
import type { RowDetails } from './DataList.tsx'
import type { TransactionStart } from './PaymentDrawer.tsx'
import { categoryText } from './transactionText.ts'

/**
 * What the row of a transaction opens: its details on a tap, and on a hold what can be done with it,
 * which `onOpen` does. Without `onOpen` nothing can be changed.
 */
export function transactionRow(
  t: Transaction,
  onOpen?: (transaction: Transaction, start: TransactionStart) => void,
): RowDetails {
  const balance = formatMoney({ amount: t.balance, currency: t.money.currency })
  const to = (label: string, start: TransactionStart, danger?: boolean) => ({
    label,
    danger,
    onSelect: () => onOpen!(t, start),
  })
  const moves = signOf(t.money.amount) !== 0
  return {
    name: t.description,
    about: `${formatDay(t.date)} · ${formatMoney(t.money, { signed: true })}`,
    facts: [
      ['Date', formatDay(t.date)],
      ['Account', t.accountName],
      ['Category', `${categoryText(t)}${t.splitId ? ', part of a split' : ''}`],
      ['Balance after it', balance],
      ...(t.note ? [['Note', t.note] as [string, string]] : []),
      ...(t.partNote ? [['Note on this part', t.partNote] as [string, string]] : []),
    ],
    actions: !onOpen
      ? []
      : !t.isMine
        ? // On somebody else's account, only the category and the notes may be changed.
          [to('Category and note', 'edit')]
        : t.splitId
          ? [to('Change the parts', 'edit')]
          : [
              to('Edit', 'edit'),
              // A transfer is one payment on each side.
              ...(moves && !t.transfer ? [to('Split into parts…', 'split')] : []),
              ...(moves && !t.transfer ? [to('Pair as transfer…', 'pair')] : []),
              to('Delete…', 'delete', true),
            ],
  }
}
