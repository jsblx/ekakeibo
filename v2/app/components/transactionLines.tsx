import { formatDay } from '../data/dates.ts'
import { absolute, formatMoney, formatPercent, percentText, signOf, type Money as Value } from '../data/money.ts'
import { withNotes } from '../data/note-places.ts'
import type { Note, Transaction } from '../data/types.ts'
import type { Column, RowDetails } from './DataList.tsx'
import controls from './Controls.module.css'
import { editColumn } from './editColumn.tsx'
import { Icon } from './Icon.tsx'
import { Amount, Money } from './Money.tsx'
import type { TransactionStart } from './PaymentDrawer.tsx'
import styles from './transactionLines.module.css'
import { categoryText } from './transactionText.ts'

/**
 * One row of the list of transactions. A payment that is split stays one line of the bank statement,
 * with its parts in rows of their own under it.
 */
export type Line =
  | PaymentLine
  /** Written for an account before notes were on payments. */
  | { id: string; kind: 'note'; note: Note }

type PaymentLine =
  | { id: string; kind: 'one'; t: Transaction }
  /** `t` is one of its parts, which has the day, account, description and note of all. */
  | { id: string; kind: 'bank'; t: Transaction; parts: Transaction[] }
  | { id: string; kind: 'part'; t: Transaction; isLast: boolean }

export const dateOf = (line: Line) => (line.kind === 'note' ? line.note.date : line.t.date)

/** The transactions as they come, newest first, with the parts of each split together and the old notes on their day. */
export function toLines(items: Transaction[], notes: Note[] = []): Line[] {
  return withNotes(
    paymentLines(items).map((line) => ({ date: line.t.date, line })),
    notes.map((note) => ({ date: note.date, line: { id: `note:${note.id}`, kind: 'note' as const, note } })),
  ).map(({ line }) => line)
}

function paymentLines(items: Transaction[]): PaymentLine[] {
  const lines: PaymentLine[] = []
  for (let i = 0; i < items.length; ) {
    const t = items[i]!
    if (!t.splitId || !t.split) {
      lines.push({ id: t.id, kind: 'one', t })
      i++
      continue
    }
    let end = i + 1
    while (items[end]?.splitId === t.splitId) end++
    // In the order in which they were saved.
    const parts = items.slice(i, end).reverse()
    lines.push({ id: `split:${t.splitId}`, kind: 'bank', t, parts })
    for (const [at, part] of parts.entries()) {
      lines.push({ id: part.id, kind: 'part', t: part, isLast: at === parts.length - 1 })
    }
    i = end
  }
  return lines
}

/** The amount of the bank line: of all the parts, also those that are filtered out. */
const wholeOf = (t: Transaction): Value => ({ amount: t.split!.amount, currency: t.money.currency })

const hasCategory = (t: Transaction) => t.item !== null || t.transfer !== undefined

interface Options {
  /** One account is chosen: the header names its currency, and each line has the balance after it. */
  once: boolean
  /** The transactions that look like one side of a transfer and are not paired. */
  suggested: ReadonlySet<string>
  /** Without it, nothing can be changed. */
  onOpen?: (transaction: Transaction, start: TransactionStart) => void
  /** Asks whether to delete an old note, which is all that can be done with one. */
  onDeleteNote?: (note: Note) => void
}

/** Under the name: what the payment is filed under. */
function categoryLine(line: Line, suggested: ReadonlySet<string>) {
  if (line.kind === 'note') return `${line.note.item ?? 'No category'}, note only`
  const { t } = line
  const note = t.note ? ', with a note' : ''
  if (line.kind === 'bank') {
    const all = t.split!.parts
    if (line.parts.length < all) return `Split in ${all}, ${line.parts.length} shown${note}`
    return `Split in ${all}: ${[...new Set(line.parts.map(categoryText))].join(', ')}${note}`
  }
  const text = !t.transfer && suggested.has(t.id) ? 'Looks like a transfer' : categoryText(t)
  const shown = hasCategory(t) || suggested.has(t.id) ? text : <span className={styles.missing}>{text}</span>
  return line.kind === 'part' ? (
    shown
  ) : (
    <>
      {shown}
      {note}
    </>
  )
}

/** What the payment was for, which is the main text: of a part its own note, if it has one. */
function titleOf(line: Line) {
  if (line.kind === 'note') return line.note.description
  return line.kind === 'part' ? (line.t.partNote ?? line.t.description) : line.t.description
}

export function lineColumns({ once, suggested, onOpen, onDeleteNote }: Options): Column<Line>[] {
  const columns: Column<Line>[] = [
    // On a phone, the day is the heading and the account is in the details.
    {
      header: 'Date',
      width: '100px',
      phone: 'hidden',
      cell: (line) => (line.kind === 'part' ? null : formatDay(dateOf(line))),
    },
    {
      header: 'Description',
      width: 'minmax(0, 1fr)',
      phone: 'title',
      cell: (line) => (
        <span className={line.kind === 'part' ? styles.partTitle : undefined}>
          {titleOf(line)}
          {line.kind === 'part' && <span className={styles.unseen}>, part of {line.t.description}</span>}
        </span>
      ),
    },
    { header: 'Category', width: '120px', phone: 'detail', cell: (line) => categoryLine(line, suggested) },
    {
      header: 'Account',
      width: '140px',
      phone: 'hidden',
      cell: (line) => {
        if (line.kind === 'note') return `${line.note.accountName}${line.note.authorName ? `, by ${line.note.authorName}` : ''}`
        return line.kind === 'part' ? null : line.t.accountName
      },
    },
    {
      header: 'Amount and balance',
      width: '190px',
      phone: 'value',
      end: true,
      cell: (line) => {
        if (line.kind === 'note') {
          return (
            <>
              <Amount once={once} money={line.note.money} signed tone="done" />
              <span className={once ? styles.balance : `${styles.balance} ${styles.tableOnly}`}>Not in the balance</span>
            </>
          )
        }
        const { t } = line
        const money = line.kind === 'bank' ? wholeOf(t) : t.money
        const balance = line.kind === 'bank' ? t.split!.balance : t.balance
        return (
          <>
            <strong>
              <Amount once={once} money={money} signed tone={signOf(money.amount) > 0 ? 'in' : undefined} />
            </strong>
            {line.kind !== 'part' && (
              // With all accounts the lines mix them, so a phone shows no running balance.
              <span className={once ? styles.balance : `${styles.balance} ${styles.tableOnly}`}>
                Balance{' '}
                <span className={styles.amount}>
                  <Money once={once} money={{ amount: balance, currency: t.money.currency }} />
                </span>
              </span>
            )}
          </>
        )
      },
    },
  ]
  if (!onOpen) return columns
  const edit = editColumn((transaction) => onOpen(transaction, 'edit'))
  return [
    ...columns,
    {
      ...edit,
      // The owner changes a split at its bank line; somebody else sets the category and the note of each part.
      cell: (line) => {
        if (line.kind === 'note') return onDeleteNote && line.note.canDelete && deleteButton(line.note, onDeleteNote)
        return line.kind === 'one' || (line.kind === 'bank') === line.t.isMine ? edit.cell(line.t) : null
      },
    },
  ]
}

const deleteButton = (note: Note, onDelete: (note: Note) => void) => (
  <button
    type="button"
    className={controls.iconButton}
    aria-label={`Delete note: ${note.description}, ${formatDay(note.date)}`}
    onClick={() => onDelete(note)}
  >
    <Icon name="remove" />
  </button>
)

/** Which account, or for a transfer from which to which. */
function accountText({ accountName, money, transfer }: Transaction) {
  const other = transfer?.other?.accountName
  if (!other) return accountName
  return signOf(money.amount) < 0 ? `${accountName} to ${other}` : `${other} to ${accountName}`
}

/** What a tap on a row opens, and what a hold offers. */
export function lineDetails(line: Line, { onOpen, onDeleteNote }: Options): RowDetails {
  if (line.kind === 'note') {
    const { note } = line
    return {
      name: note.description,
      about: `${formatDay(note.date)} · ${formatMoney(note.money, { signed: true })}`,
      facts: [
        ['Date', formatDay(note.date)],
        ['Account', note.accountName],
        ...(note.authorName ? [['Written by', note.authorName] as [string, string]] : []),
        ['Counts in', 'no balance and no budget'],
        ['Seen by', `everybody on ${note.accountName}`],
      ],
      actions:
        onDeleteNote && note.canDelete
          ? [{ label: 'Delete note…', danger: true, onSelect: () => onDeleteNote(note) }]
          : [],
    }
  }
  const { t } = line
  const to = (label: string, start: TransactionStart, danger?: boolean) => ({
    label,
    danger,
    onSelect: () => onOpen!(t, start),
  })
  const signed = (money: Value) => formatMoney(money, { signed: true })
  const note: [string, string][] = t.note ? [['Note', t.note]] : []
  const when: [string, string][] = [
    ['Date', formatDay(t.date)],
    ['Account', accountText(t)],
  ]

  if (line.kind === 'part') {
    const share = percentText(absolute(t.money.amount), absolute(t.split!.amount))
    return {
      name: `${t.partNote ?? categoryText(t)}, part of ${t.description}`,
      about: `${formatDay(t.date)} · ${signed(t.money)}`,
      facts: [
        ['Part of', `${t.description}, ${signed(wholeOf(t))}`],
        ['Share', formatPercent(share)],
        ['Counts in', t.transfer ? 'no category, it is a transfer' : (t.item ?? 'no category yet')],
      ],
      actions: !onOpen ? [] : t.isMine ? [to('Change the parts', 'edit')] : [to('Category and note', 'edit')],
    }
  }

  if (line.kind === 'bank') {
    const whole = wholeOf(t)
    return {
      name: t.description,
      about: `${formatDay(t.date)} · ${signed(whole)}`,
      facts: [
        ...when,
        ['On the statement', `one line, ${signed(whole)}`],
        [
          line.parts.length < t.split!.parts ? 'Parts shown' : 'Its parts',
          line.parts
            .map((part) => formatMoney({ amount: absolute(part.money.amount), currency: part.money.currency }))
            .join(' + '),
        ],
        ...note,
      ],
      actions: onOpen && t.isMine ? [to('Change the parts', 'edit')] : [],
    }
  }

  const moves = signOf(t.money.amount) !== 0
  return {
    name: t.description,
    about: `${formatDay(t.date)} · ${signed(t.money)}`,
    facts: [...when, ...note],
    actions: !onOpen
      ? []
      : !t.isMine
        ? // On somebody else's account, only the category and the notes may be changed.
          [to('Category and note', 'edit')]
        : [
            to('Edit', 'edit'),
            // A transfer is one payment on each side.
            ...(moves && !t.transfer ? [to('Split into parts…', 'split')] : []),
            ...(moves && !t.transfer ? [to('Pair as transfer…', 'pair')] : []),
            to('Delete…', 'delete', true),
          ],
  }
}

/** The classes that tie the parts to their bank line. */
export function lineClass(line: Line) {
  if (line.kind === 'bank') return styles.bank
  if (line.kind === 'part') return line.isLast ? styles.part : `${styles.part} ${styles.inner}`
  return undefined
}
