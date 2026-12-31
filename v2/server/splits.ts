import { createHash, randomUUID } from 'node:crypto'
import type { Hono } from 'hono'
import { counterpart, type Split, type SplitPart } from '../app/data/transfer-types.ts'
import { MOST_NOTE } from '../app/data/types.ts'
import type { PersonRoutes } from './api.ts'
import type { Query } from './database.ts'
import { readBody, readVersion, requireId } from './input.ts'
import { readParts, requireOwnCategories, totalOf } from './payments.ts'
import { notFound, Refusal } from './request.ts'

/**
 * A split transaction is several rows with the same split_id, on the same account and day and with
 * the same description and note. Each part can have a note of its own too. The routes here never change
 * what they add up to; that is done with the whole payment, by PATCH in books.ts.
 */

export interface PartRow extends Omit<SplitPart, 'transfer'> {
  splitId: string | null
  date: string
  description: string
  accountId: string
  accountName: string
  currency: string
  importId: string | null
  noteAuthor: string | null
  /** The note of the whole payment. */
  paymentNote: string | null
  paymentNoteAuthor: string | null
  /** A placeholder for what the bank has not sent yet: the same on all parts. */
  isNote: boolean
  /** The bank's amount was another, and the parts were not looked at since. */
  splitsToAdjust: boolean
  transferId: string | null
  /** The other side of its transfer, if it is one. */
  other: { date: string; accountName: string; amount: string; currency: string } | null
}

/**
 * All rows of the payment that this transaction of one's own is in, in the order of the parts. One
 * statement, so they are all of the same moment.
 */
export async function readRows(query: Query, me: string, transaction: string) {
  const { rows } = await query<PartRow>(
    `select t.id, t.split_id as "splitId", t.date::text, t.description, t.account_id as "accountId",
       a.name as "accountName", a.currency, t.amount::text, t.category_id as "categoryId",
       t.import_id as "importId", t.transfer_id as "transferId", t.transfer_id is not null as "isTransfer",
       t.part_note as note, t.part_note_author_id as "noteAuthor",
       t.note as "paymentNote", t.note_author_id as "paymentNoteAuthor",
       t.is_note as "isNote", t.splits_to_adjust as "splitsToAdjust", other.side as other
     from ekakeibo.transactions t join ekakeibo.accounts a on a.id = t.account_id
     left join lateral (
       select json_build_object('date', o.date, 'accountName', oa.name, 'amount', o.amount::text,
         'currency', oa.currency) as side
       from ekakeibo.transactions o join ekakeibo.accounts oa on oa.id = o.account_id
       where o.owner_id = $1 and o.transfer_id = t.transfer_id and o.id <> t.id
     ) other on true
     where t.owner_id = $1 and (t.id = $2 or t.split_id =
       (select x.split_id from ekakeibo.transactions x where x.id = $2 and x.owner_id = $1))
     order by t.seq`,
    [me, transaction],
  )
  if (!rows.length) throw notFound()
  return rows
}

/**
 * Names the state of a payment: any change to one of its rows, or a row more or less, makes another
 * one. It is made from the data, so nothing that changes a payment can forget to change it.
 */
export const versionOf = (rows: PartRow[]) =>
  createHash('sha256')
    .update(
      JSON.stringify(
        rows.map((row) => [
          row.id,
          row.splitId,
          row.accountId,
          row.date,
          row.description,
          row.amount,
          row.categoryId,
          row.paymentNote,
          row.paymentNoteAuthor,
          row.note,
          row.noteAuthor,
          row.transferId,
          row.isNote,
          row.splitsToAdjust,
        ]),
      ),
    )
    .digest('base64url')

/**
 * The rows of a payment, locked until the change is saved, if they are still as they were when the
 * person read `version`. Otherwise nothing may be written.
 */
export async function lockPayment(query: Query, me: string, transaction: string, version: unknown) {
  const rows = await lockRows(query, me, transaction)
  if (typeof version !== 'string' || !version) throw new Refusal(400, 'version_missing')
  if (version !== versionOf(rows)) throw new Refusal(409, 'changed')
  return rows
}

/** The rows of a payment as they are now, locked until the change is saved. */
export async function lockRows(query: Query, me: string, transaction: string) {
  // All who save lock in this order, so that two never wait for each other.
  await query(
    `select from ekakeibo.transactions
     where owner_id = $1 and (id = $2 or split_id =
       (select x.split_id from ekakeibo.transactions x where x.id = $2 and x.owner_id = $1))
     order by seq for update`,
    [me, transaction],
  )
  // A new statement: it sees what a save wrote that this one waited for, new parts too.
  return readRows(query, me, transaction)
}

type Wanted = ReturnType<typeof readParts>

/**
 * Makes the parts the ones in `wanted`, all on this account and day and with this description. Those
 * that are in `known` stay the rows they are; the others are new, under their id if they have one, and
 * the rest of `known` go. Returns the id of one of them.
 */
export async function saveParts(
  query: Query,
  me: string,
  known: PartRow[],
  wanted: Wanted,
  { account, date, description }: { account: string; date: string; description: string },
) {
  const first = known[0]!
  const splitId = first.splitId ?? randomUUID()
  const kept = new Set(wanted.map((part) => part.id))
  const there = new Set<string | null>(known.map((part) => part.id))
  await query('delete from ekakeibo.transactions where owner_id = $1 and id = any ($2::uuid[])', [
    me,
    known.filter((part) => !kept.has(part.id)).map((part) => part.id),
  ])
  let saved = ''
  for (const part of wanted) {
    if (part.id && there.has(part.id)) {
      saved = part.id
      await query(
        `update ekakeibo.transactions
         set amount = $3, category_id = $4, split_id = $5, account_id = $6, date = $7, description = $8
         where id = $2 and owner_id = $1`,
        [me, part.id, part.amount, part.categoryId, splitId, account, date, description],
      )
      // Without one in the request, the part keeps its note. The same text keeps its author.
      if (part.note !== undefined) {
        await query(
          `update ekakeibo.transactions
           set part_note = $3::text, part_note_author_id = case when $3::text is not null then $1::uuid end
           where id = $2 and owner_id = $1 and part_note is distinct from $3::text`,
          [me, part.id, part.note],
        )
      }
    } else {
      // With the import of the first, so that undoing it still takes the whole transaction.
      const { rows } = await query<{ id: string }>(
        `insert into ekakeibo.transactions
           (owner_id, account_id, import_id, split_id, category_id, date, description, amount,
            note, note_author_id, part_note, part_note_author_id, id)
         values ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::text,
           case when $11::text is not null then $1::uuid end, coalesce($12::uuid, gen_random_uuid()))
         returning id`,
        [
          me,
          account,
          first.importId,
          splitId,
          part.categoryId,
          date,
          description,
          part.amount,
          first.paymentNote,
          first.paymentNoteAuthor,
          part.note ?? null,
          part.id,
        ],
      )
      saved = rows[0]!.id
    }
  }
  // New parts are placeholders if the others are. Saved like this, the parts have been looked at.
  await query(
    'update ekakeibo.transactions set is_note = $3, splits_to_adjust = false where owner_id = $1 and split_id = $2',
    [me, splitId, first.isNote],
  )
  return saved
}

/** Says of the whole payment that this transaction is in whether it is a placeholder. */
export async function setIsNote(query: Query, me: string, transaction: string, isNote: boolean) {
  await query(
    `update ekakeibo.transactions set is_note = $3
     where owner_id = $1 and (id = $2 or split_id =
       (select x.split_id from ekakeibo.transactions x where x.id = $2 and x.owner_id = $1))`,
    [me, transaction, isNote],
  )
}

/** The note that parts which become one have together: that of the payment, then their own. */
function notesTogether(me: string, parts: PartRow[]) {
  const notes = [{ text: parts[0]!.paymentNote, author: parts[0]!.paymentNoteAuthor }]
    .concat(parts.map((part) => ({ text: part.note, author: part.noteAuthor })))
    .filter(({ text }) => text !== null)
  // Written by one person, it stays theirs. Of several, it is from who puts them together.
  const [author = null, ...more] = [...new Set(notes.map((one) => one.author))]
  return { text: notes.map(({ text }) => text).join('; ') || null, author: more.length ? me : author }
}

/**
 * Makes the parts one transaction again, the first of them, of this account, day, description and
 * amount. Without a `note`, it gets the notes of all of them; null takes them away.
 */
export async function joinParts(
  query: Query,
  me: string,
  parts: PartRow[],
  to: { account: string; date: string; description: string; amount: string; category: string | null },
  note?: string | null,
) {
  const [first, ...others] = parts
  const together = notesTogether(me, parts)
  const text = note === undefined ? together.text : note
  if (text && text.length > MOST_NOTE) throw new Refusal(409, 'notes_too_long')
  await query('delete from ekakeibo.transactions where owner_id = $1 and id = any ($2::uuid[])', [
    me,
    others.map((part) => part.id),
  ])
  await query(
    `update ekakeibo.transactions
     set account_id = $3, date = $4, description = $5, amount = $6, category_id = $7, split_id = null,
       note = $8, note_author_id = $9, part_note = null, part_note_author_id = null, splits_to_adjust = false
     where id = $2 and owner_id = $1`,
    [
      me,
      first!.id,
      to.account,
      to.date,
      to.description,
      to.amount,
      to.category,
      text,
      text === null ? null : text === together.text ? together.author : me,
    ],
  )
}

export function addSplitRoutes(app: Hono, { asPerson }: PersonRoutes) {
  app.get('/api/transactions/:transaction/split', async (c) => {
    const transaction = requireId(c, 'transaction')
    const split = await asPerson(c, async ({ personId, query }): Promise<Split> => {
      const parts = await readRows(query, personId, transaction)
      const { date, description, accountId, accountName, currency, paymentNote, isNote, other } = parts[0]!
      return {
        version: versionOf(parts),
        // Of a payment that is not split. A part that is a side of a transfer only says that it is one.
        other:
          parts.length === 1 && other
            ? { date: other.date, accountName: other.accountName, money: { amount: other.amount, currency: other.currency } }
            : null,
        date,
        description,
        accountId,
        accountName,
        money: { amount: totalOf(parts), currency },
        note: paymentNote,
        isNote,
        splitsToAdjust: parts.some((part) => part.splitsToAdjust),
        parts: parts.map(({ id, amount, categoryId, note, isTransfer, other: side }) => ({
          id,
          amount,
          categoryId,
          note,
          isTransfer,
          ...(parts.length > 1 && side ? { transfer: counterpart(side) } : {}),
        })),
      }
    })
    return c.json(split)
  })

  // Splits it, or changes the parts.
  app.put('/api/transactions/:transaction/split', async (c) => {
    const transaction = requireId(c, 'transaction')
    const body = await readBody(c)
    await asPerson(c, async ({ personId, query }) => {
      const known = await lockPayment(query, personId, transaction, body.version)
      const wanted = readParts(body.parts, {
        total: totalOf(known),
        currency: known[0]!.currency,
        known: known.map((part) => part.id),
      })
      await requireOwnCategories(query, personId, wanted.map((part) => part.categoryId))

      const { accountId: account, date, description } = known[0]!
      await saveParts(query, personId, known, wanted, { account, date, description })
    })
    return c.body(null, 204)
  })

  // Joins the parts into one transaction again. It keeps their category only if all had the same, and
  // the notes of all of them, after its own.
  app.delete('/api/transactions/:transaction/split', async (c) => {
    const transaction = requireId(c, 'transaction')
    const version = await readVersion(c)
    await asPerson(c, async ({ personId, query }) => {
      const parts = await lockPayment(query, personId, transaction, version)
      const [first, ...others] = parts
      if (!first?.splitId) throw notFound()
      const category = others.every((part) => part.categoryId === first.categoryId) ? first.categoryId : null
      const { accountId: account, date, description } = first
      await joinParts(query, personId, parts, { account, date, description, amount: totalOf(parts), category })
    })
    return c.body(null, 204)
  })
}
