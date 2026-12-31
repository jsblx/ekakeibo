import { subtract } from '../app/data/money.ts'
import type { BankRow } from '../app/data/import-types.ts'
import { sameAmount } from './combine.ts'
import type { Query } from './database.ts'
import { totalOf } from './payments.ts'
import { notFound, Refusal } from './request.ts'
import { lockRows } from './splits.ts'

/**
 * Merges what the bank says into a note placeholder of the person's own on this account: the
 * transaction takes the bank's day and description and is no placeholder any more. One that is not
 * split takes the bank's amount too. The parts of a split stay as they were entered; if they do not add
 * up to the bank's amount, the difference becomes one more part without a category, and the payment is
 * marked as one whose splits are to be adjusted. Knows nothing of where the bank's row comes from, and
 * runs in the database transaction of whoever calls it. The import that the transaction belongs to, if
 * any, stays what it is.
 */
export async function mergeIntoNote(query: Query, me: string, account: string, note: string, bank: BankRow) {
  // Locked, and refused if it is not one's own.
  const parts = await lockRows(query, me, note)
  const first = parts[0]!
  if (first.accountId !== account) throw notFound()
  if (!first.isNote) throw new Refusal(409, 'not_a_note')
  if (!first.splitId) {
    await query(
      `update ekakeibo.transactions set date = $3, description = $4, amount = $5, is_note = false
       where owner_id = $1 and id = $2`,
      [me, first.id, bank.date, bank.description, bank.amount],
    )
    return
  }
  const total = totalOf(parts)
  const differs = !sameAmount(total, bank.amount)
  await query(
    `update ekakeibo.transactions set date = $3, description = $4, is_note = false, splits_to_adjust = $5
     where owner_id = $1 and split_id = $2`,
    [me, first.splitId, bank.date, bank.description, differs],
  )
  if (!differs) return
  await query(
    // The last part, with what all parts have in common.
    `insert into ekakeibo.transactions
       (owner_id, account_id, split_id, date, description, amount, note, note_author_id, splits_to_adjust)
     values ($1, $2, $3, $4, $5, $6, $7, $8, true)`,
    [
      me,
      account,
      first.splitId,
      bank.date,
      bank.description,
      subtract(bank.amount, total),
      first.paymentNote,
      first.paymentNoteAuthor,
    ],
  )
}
