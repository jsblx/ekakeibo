import { signOf, subtract } from '../app/data/money.ts'
import type { Seen } from '../app/data/transfer-types.ts'
import { Refusal } from './request.ts'

/**
 * Combines a save with what was changed elsewhere since the payment was opened. Three complete states of
 * one payment are compared: what the person saw (`base`), what they want (`mine`) and what is saved now
 * (`theirs`). What only one side changed is kept. Where both changed the same thing differently, the save
 * is refused and nothing is written.
 */

export type State = Seen
export type Row = State['rows'][number]

export const changed = () => new Refusal(409, 'changed')

/** The one that was changed; refused if both were, and not to the same. */
export function pick<T>(base: T, mine: T, theirs: T, same: (a: T, b: T) => boolean = Object.is): T {
  if (same(mine, base)) return theirs
  if (same(theirs, base) || same(mine, theirs)) return mine
  throw changed()
}

export const isSplit = (state: State) => state.rows.length > 1
const byId = (state: State) => new Map(state.rows.map((row) => [row.id, row]))

/** Amounts are compared by their value: "-5" and "-5.00" are one. */
export const sameAmount = (a: string, b: string) => signOf(subtract(a, b)) === 0
const sameChoice = (a: Row, b: Row) => a.categoryId === b.categoryId && a.note === b.note

function sameRows(a: State, b: State, same: (one: Row, other: Row) => boolean) {
  const others = byId(b)
  return (
    a.rows.length === b.rows.length &&
    a.rows.every((row) => {
      const other = others.get(row.id)
      return other !== undefined && sameAmount(row.amount, other.amount) && same(row, other)
    })
  )
}
/** How the payment is divided: which rows there are, with their amounts. Always one value. */
const sameDivision = (a: State, b: State) => sameRows(a, b, () => true)

export const sameState = (a: State, b: State) =>
  a.date === b.date &&
  a.description === b.description &&
  a.accountId === b.accountId &&
  a.note === b.note &&
  // One that does not say it is like the other.
  (a.isNote ?? b.isNote) === (b.isNote ?? a.isNote) &&
  sameRows(a, b, (one, other) => sameChoice(one, other) && one.transfer === other.transfer)

/** The payment with both changes in it. `currencyOf` gives that of an account, if it is still there. */
export function combine(
  base: State,
  mine: State,
  theirs: State,
  currencyOf: (account: string) => string | undefined,
): State {
  // An amount is never moved into another currency than the one that it was written in.
  const isMoved = (state: State) => currencyOf(state.accountId) !== currencyOf(base.accountId)
  if (isMoved(mine) || isMoved(theirs)) {
    pick(base, mine, theirs, (a, b) => a.accountId === b.accountId && sameDivision(a, b))
  }

  const [before, here, there] = [byId(base), byId(mine), byId(theirs)]
  const transferOf = (id: string) => {
    const [seen, to, now] = [before.get(id), here.get(id), there.get(id)]
    if (seen && to && now) return pick(seen.transfer, to.transfer, now.transfer)
    if (to && now && to.transfer !== now.transfer) throw changed()
    return (to ?? now)!.transfer
  }

  // Whether somebody split or joined it. Then what was chosen for a part is never taken for the whole.
  const isRedone = isSplit(mine) !== isSplit(base) || isSplit(theirs) !== isSplit(base)
  let note: string | null
  let rows: Row[]
  if (isRedone) {
    // Joining puts the notes of the parts into that of the payment.
    const withNote = isSplit(base)
    const all = pick(
      base,
      mine,
      theirs,
      (a, b) => sameRows(a, b, sameChoice) && (!withNote || a.note === b.note),
    )
    note = withNote ? all.note : pick(base.note, mine.note, theirs.note)
    rows = all.rows
  } else {
    note = pick(base.note, mine.note, theirs.note)
    rows = pick(base, mine, theirs, sameDivision).rows.map((row) => {
      const [seen, to, now] = [before.get(row.id), here.get(row.id), there.get(row.id)]
      if (seen && to && now) {
        return {
          ...row,
          categoryId: pick(seen.categoryId, to.categoryId, now.categoryId),
          note: pick(seen.note, to.note, now.note),
        }
      }
      if (to && now && !sameChoice(to, now)) throw changed()
      return row
    })
  }

  // What goes on one side must not have been changed on the other.
  const kept = new Set(rows.map((row) => row.id))
  for (const row of [...mine.rows, ...theirs.rows]) {
    if (kept.has(row.id)) continue
    const seen = before.get(row.id)
    if (row.transfer !== null && row.transfer !== seen?.transfer) throw changed()
    if (!isRedone && !(seen && sameChoice(row, seen))) throw changed()
  }

  // Whoever does not say whether it is a placeholder leaves that as it is saved.
  const isNote =
    mine.isNote === undefined ? theirs.isNote : pick(base.isNote ?? theirs.isNote, mine.isNote, theirs.isNote)

  return {
    date: pick(base.date, mine.date, theirs.date),
    description: pick(base.description, mine.description, theirs.description),
    accountId: pick(base.accountId, mine.accountId, theirs.accountId),
    note,
    ...(isNote === undefined ? {} : { isNote }),
    rows: rows.map((row) => ({ ...row, transfer: transferOf(row.id) })),
  }
}
