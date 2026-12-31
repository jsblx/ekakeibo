import type { Money } from './money.ts'

/**
 * A note as it was before it became a transaction tagged as a placeholder. No server sends one any
 * more; the list still knows how to show it until its pages are redone.
 */
export interface Note {
  id: string
  date: string
  description: string
  item: string | null
  money: Money
  accountId: string
  accountName: string
  authorName: string | null
  canDelete: boolean
}

/**
 * Where old notes stand among the payments: on their day, after its payments. The server, the sample
 * data and the list all ask here, so that a note can be neither skipped nor shown twice between pages.
 */
const comesFirst = (note: { date: string }, payment: { date: string } | undefined) =>
  !payment || note.date > payment.date

/** Payments and notes, each newest first, as one list. */
export function withNotes<P extends { date: string }, N extends { date: string }>(payments: P[], notes: N[]): (P | N)[] {
  const all: (P | N)[] = []
  let n = 0
  for (const payment of payments) {
    while (n < notes.length && comesFirst(notes[n]!, payment)) all.push(notes[n++]!)
    all.push(payment)
  }
  return [...all, ...notes.slice(n)]
}

type Row = { date: string; splitId?: string | null }

/**
 * The first `size` of both together, and a few more where that would end between the parts of a split.
 * `last` is the one that the next page goes on after, or null if there is none.
 */
export function firstPage<T extends Row, N extends Pick<Note, 'date'>>(rows: T[], notes: N[], size: number) {
  let r = 0
  let n = 0
  let last: { row: T } | { note: N } | null = null
  while (r < rows.length || n < notes.length) {
    const row = rows[r]
    const note = notes[n]
    const isNote = note !== undefined && comesFirst(note, row)
    const splitId = isNote ? undefined : row?.splitId
    if (r + n >= size && !(splitId && last && 'row' in last && last.row.splitId === splitId)) {
      return { rows: rows.slice(0, r), notes: notes.slice(0, n), last }
    }
    if (isNote) {
      last = { note }
      n++
    } else {
      last = { row: row! }
      r++
    }
  }
  return { rows, notes, last: null }
}

/**
 * The place after which a page goes on: "date|place" after a payment, "date|note|place" after a note.
 */
export const cursorAfterNote = (date: string, place: string) => `${date}|note|${place}`
