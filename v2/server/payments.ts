import { randomUUID } from 'node:crypto'
import { addAmounts, signOf, subtract } from '../app/data/money.ts'
import { MOST_PARTS } from '../app/data/transfer-types.ts'
import { MOST_NOTE, MOST_PART_NOTE } from '../app/data/types.ts'
import type { Query } from './database.ts'
import { optionalUuid, readNote, requireAmount, requireDate, requireDescription, requireUuid } from './input.ts'
import { notFound, Refusal } from './request.ts'

/** What adding, changing and splitting a payment, and moving an entry into an account, have in common. */

export async function requireOwnCategories(query: Query, me: string, categories: (string | null)[]) {
  const { rowCount } = await query(
    `select 1 from unnest($2::uuid[]) as w (id)
     where w.id is not null and not exists (select from ekakeibo.categories c where c.id = w.id and c.owner_id = $1)
     limit 1`,
    [me, [...new Set(categories)]],
  )
  if (rowCount) throw notFound()
}

/** Only an account of one's own, also if somebody else's is shared. */
export async function currencyOfOwn(query: Query, me: string, account: string) {
  const { rows } = await query<{ currency: string }>(
    'select currency from ekakeibo.accounts where id = $2 and owner_id = $1',
    [me, account],
  )
  if (!rows[0]) throw notFound()
  return rows[0].currency
}

/** Checks what belongs together: the account is one's own, and the amount fits its currency. */
export async function readPayment(query: Query, me: string, body: Record<string, unknown>) {
  const account = requireUuid(body.accountId)
  const currency = await currencyOfOwn(query, me, account)
  return {
    account,
    currency,
    date: requireDate(body.date),
    description: requireDescription(body.description),
    amount: requireAmount(body.amount, currency),
    /** Undefined if nothing was sent, which leaves a note as it is. */
    note: readNote(body.note, MOST_NOTE),
  }
}

export const totalOf = (parts: { amount: string }[]) => addAmounts('0', ...parts.map((part) => part.amount))

/**
 * The parts as they are to be, which have to add up to `total` exactly. Those with an id are there
 * already; `known` has all that may be named.
 */
export function readParts(value: unknown, { total, currency, known }: { total: string; currency: string; known: string[] }) {
  if (!Array.isArray(value) || value.length < 2 || value.length > MOST_PARTS) throw new Refusal(400, 'invalid_parts')
  const ids = new Set(known)
  const wanted = (value as unknown[]).map((part) => {
    const { id: asked, amount, categoryId, note } = (part ?? {}) as Record<string, unknown>
    const id = optionalUuid(asked)?.toLowerCase() ?? null
    // Each part of this transaction once, and no other.
    if (id && !ids.delete(id)) throw notFound()
    const exact = requireAmount(amount, currency)
    if (signOf(exact) === 0 || signOf(exact) !== signOf(total)) throw new Refusal(400, 'invalid_parts')
    return {
      id,
      amount: exact,
      categoryId: optionalUuid(categoryId),
      note: readNote(note, MOST_PART_NOTE),
    }
  })
  if (signOf(subtract(total, totalOf(wanted))) !== 0) throw new Refusal(400, 'parts_do_not_add_up')
  return wanted
}

/**
 * Saves a new payment, whole or already split: all of it or nothing. With `parts`, each has its own
 * category and that of the payment is not looked at. Returns its id, or that of its first part.
 */
export async function addPayment(query: Query, me: string, body: Record<string, unknown>): Promise<string> {
  const { account, currency, date, description, amount, note = null } = await readPayment(query, me, body)
  const isSplit = body.parts !== undefined && body.parts !== null
  const parts = isSplit
    ? readParts(body.parts, { total: amount, currency, known: [] })
    : [{ amount, categoryId: optionalUuid(body.categoryId), note: null }]
  await requireOwnCategories(query, me, parts.map((part) => part.categoryId))
  const { rows } = await query<{ id: string }>(
    // In the order of the parts, which becomes their order within the day.
    `insert into ekakeibo.transactions
       (owner_id, account_id, date, description, note, note_author_id, split_id,
        category_id, amount, part_note, part_note_author_id)
     select $1::uuid, $2::uuid, $3::date, $4::text, $5::text, case when $5::text is not null then $1::uuid end, $6::uuid,
       p.category_id, p.amount, p.note, case when p.note is not null then $1::uuid end
     from unnest($7::uuid[], $8::numeric[], $9::text[]) with ordinality as p (category_id, amount, note, n)
     order by p.n
     returning id`,
    [
      me,
      account,
      date,
      description,
      note,
      isSplit ? randomUUID() : null,
      parts.map((part) => part.categoryId),
      parts.map((part) => part.amount),
      parts.map((part) => part.note ?? null),
    ],
  )
  return rows[0]!.id
}
