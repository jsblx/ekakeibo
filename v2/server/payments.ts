import { randomUUID } from 'node:crypto'
import { addAmounts, signOf, subtract } from '../app/data/money.ts'
import { MOST_PARTS } from '../app/data/transfer-types.ts'
import { MOST_NOTE, MOST_PART_NOTE } from '../app/data/types.ts'
import type { Query } from './database.ts'
import { optionalUuid, readFlag, readNote, requireAmount, requireDate, requireDescription, requireUuid } from './input.ts'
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

/** The categories of `owner`: the person, or somebody who shares an account with them. */
async function requireCategoriesOf(query: Query, me: string, owner: string, categories: (string | null)[]) {
  if (owner === me) return requireOwnCategories(query, me, categories)
  const { rowCount } = await query(
    `select 1 from unnest($3::uuid[]) as w (id)
     where w.id is not null and not exists (
       select from ekakeibo.categories c where c.id = w.id and c.owner_id = $2
         and exists (select from ekakeibo.account_shares s where s.owner_id = c.owner_id and s.person_id = $1))
     limit 1`,
    [me, owner, [...new Set(categories)]],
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

/** An account of one's own, or one that is shared with the person. Says whose it is. */
async function accountToAddTo(query: Query, me: string, account: string) {
  const { rows } = await query<{ currency: string; owner: string }>(
    `select a.currency, a.owner_id as owner from ekakeibo.accounts a
     where a.id = $2 and (a.owner_id = $1 or exists (
       select from ekakeibo.account_shares s where s.account_id = a.id and s.person_id = $1))`,
    [me, account],
  )
  if (!rows[0]) throw notFound()
  return rows[0]
}

/**
 * Checks what belongs together: the account is one's own, and the amount fits its currency. With
 * `orShared`, as for adding, the account may also be one that is shared with the person.
 */
export async function readPayment(query: Query, me: string, body: Record<string, unknown>, orShared = false) {
  const account = requireUuid(body.accountId)
  const { currency, owner } = orShared
    ? await accountToAddTo(query, me, account)
    : { currency: await currencyOfOwn(query, me, account), owner: me }
  return {
    account,
    currency,
    /** Whose account it is: the person, or with `orShared` maybe somebody who shares it with them. */
    owner,
    date: requireDate(body.date),
    description: requireDescription(body.description),
    amount: requireAmount(body.amount, currency),
    /** Undefined if nothing was sent, which leaves a note as it is. */
    note: readNote(body.note, MOST_NOTE),
    /** A placeholder for what the bank has not sent yet. Undefined if nothing was sent, which leaves it as it is. */
    isNote: readFlag(body.isNote),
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
  const { account, currency, owner, date, description, amount, note = null, isNote = false } = await readPayment(query, me, body, true)
  const isSplit = body.parts !== undefined && body.parts !== null
  // On an account of somebody else, a plain payment only.
  if (isSplit && owner !== me) throw new Refusal(403, 'not_the_owner')
  const parts = isSplit
    ? readParts(body.parts, { total: amount, currency, known: [] })
    : [{ amount, categoryId: optionalUuid(body.categoryId), note: null }]
  // The categories of the account's owner, which the person sees because the account is shared with them.
  await requireCategoriesOf(query, me, owner, parts.map((part) => part.categoryId))
  const { rows } = await query<{ id: string }>(
    // In the order of the parts, which becomes their order within the day. $10 is the owner of the
    // account, named again with the person $1 so that nobody adds to an account they do not see.
    `insert into ekakeibo.transactions
       (owner_id, author_id, account_id, date, description, note, note_author_id, split_id,
        category_id, amount, part_note, part_note_author_id, is_note)
     select a.owner_id, case when a.owner_id <> $1::uuid then $1::uuid end, a.id, $3::date, $4::text, $5::text,
       case when $5::text is not null then $1::uuid end, $6::uuid,
       p.category_id, p.amount, p.note, case when p.note is not null then $1::uuid end, $11::boolean
     from unnest($7::uuid[], $8::numeric[], $9::text[]) with ordinality as p (category_id, amount, note, n)
     join ekakeibo.accounts a on a.id = $2::uuid and a.owner_id = $10::uuid
       and (a.owner_id = $1::uuid or exists (
         select from ekakeibo.account_shares s where s.account_id = a.id and s.person_id = $1::uuid))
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
      owner,
      isNote,
    ],
  )
  if (!rows[0]) throw notFound()
  return rows[0].id
}
