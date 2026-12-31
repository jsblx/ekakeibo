import { addAmounts, signOf } from '../app/data/money.ts'
import { counterpart, MOST_PARTS, type Wanted } from '../app/data/transfer-types.ts'
import { MOST_NOTE, MOST_PART_NOTE } from '../app/data/types.ts'
import { sameAmount, type State } from './combine.ts'
import { optionalUuid, readFlag, readNote, requireAmount, requireDate, requireDescription, requireUuid } from './input.ts'
import { Refusal } from './request.ts'
import type { PartRow } from './splits.ts'

/** The complete state of a payment, as a drawer sends it and as it is saved. Nothing is ever left out. */

const invalid = () => new Refusal(400, 'invalid_body')

function record(value: unknown) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalid()
  return value as Record<string, unknown>
}

/** Half of a character, as a cut text can end with, cannot be saved. */
const whole = (value: unknown) => (typeof value === 'string' ? value.replace(/\p{Cs}/gu, '\uFFFD') : value)

/** A note, which has to be there: null says that there is none. */
export function requireNote(value: unknown, most: number): string | null {
  const note = readNote(whole(value), most)
  if (note === undefined) throw invalid()
  return note
}

function readTransfer(value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== 'string' || value.length > 500 || /\p{Cc}/u.test(value)) throw invalid()
  return whole(value) as string
}

/**
 * A state from the client, checked like everything that it sends. Whose the account and the categories
 * are is checked where they are written; `currencyOf` refuses an account that is not one's own.
 */
function readState(value: unknown, currencyOf: (account: string) => string, isSeen: boolean): State {
  const state = record(value)
  const accountId = requireUuid(state.accountId).toLowerCase()
  const currency = currencyOf(accountId)
  if (!Array.isArray(state.rows) || !state.rows.length || state.rows.length > MOST_PARTS) throw invalid()
  const isSplit = state.rows.length > 1
  const rows = state.rows.map((one: unknown) => {
    const row = record(one)
    if (row.categoryId === undefined) throw invalid()
    const note = requireNote(row.note, MOST_PART_NOTE)
    // Only a part has one of its own.
    if (!isSplit && note !== null) throw invalid()
    return {
      id: requireUuid(row.id).toLowerCase(),
      amount: requireAmount(row.amount, currency),
      categoryId: optionalUuid(row.categoryId)?.toLowerCase() ?? null,
      note,
      transfer: isSeen ? readTransfer(row.transfer) : null,
    }
  })
  if (new Set(rows.map((row) => row.id)).size !== rows.length) throw invalid()
  const total = requireAmount(addAmounts('0', ...rows.map((row) => row.amount)), currency)
  if (isSplit && rows.some(({ amount }) => signOf(amount) === 0 || signOf(amount) !== signOf(total))) {
    throw new Refusal(400, 'invalid_parts')
  }
  const isNote = readFlag(state.isNote)
  return {
    date: requireDate(state.date),
    description: requireDescription(whole(state.description)),
    accountId,
    note: requireNote(state.note, MOST_NOTE),
    ...(isNote === undefined ? {} : { isNote }),
    rows,
  }
}

/** What the drawer showed when it opened. */
export const readSeen = (value: unknown, currencyOf: (account: string) => string) => readState(value, currencyOf, true)

/** What becomes of a transfer is not said by the client: it stays only while the amount and the account do. */
export const withTransfers = (wanted: Wanted, seen: State): State => ({
  ...wanted,
  rows: wanted.rows.map((row) => {
    const before = seen.rows.find(({ id }) => id === row.id)
    const stays = before && wanted.accountId === seen.accountId && sameAmount(before.amount, row.amount)
    return { ...row, transfer: stays ? before.transfer : null }
  }),
})

/** What the drawer shows now, and so is to be saved. */
export function readWanted(value: unknown, seen: State, currencyOf: (account: string) => string): State {
  const { note, rows } = record(value)
  // As joinParts says it, which would put the same note together.
  const joins = seen.rows.length > 1 && Array.isArray(rows) && rows.length === 1
  if (joins && typeof note === 'string' && note.trim().length > MOST_NOTE) throw new Refusal(409, 'notes_too_long')
  return withTransfers(readState(value, currencyOf, false), seen)
}

/** The payment as it is saved, from all of its rows. */
export const stateOf = (rows: PartRow[]): State => ({
  date: rows[0]!.date,
  description: rows[0]!.description,
  accountId: rows[0]!.accountId,
  note: rows[0]!.paymentNote,
  isNote: rows[0]!.isNote,
  rows: rows.map((row) => ({
    id: row.id,
    amount: row.amount,
    categoryId: row.categoryId,
    note: row.note,
    transfer: row.transferId === null ? null : row.other ? counterpart(row.other) : '',
  })),
})
