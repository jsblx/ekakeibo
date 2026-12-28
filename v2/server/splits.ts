import { randomUUID } from 'node:crypto'
import type { Hono } from 'hono'
import type { Split, SplitPart } from '../app/data/transfer-types.ts'
import { MOST_NOTE } from '../app/data/types.ts'
import type { PersonRoutes } from './api.ts'
import type { Query } from './database.ts'
import { readBody, requireId } from './input.ts'
import { readParts, requireOwnCategories, totalOf } from './payments.ts'
import { notFound, Refusal } from './request.ts'

/**
 * A split transaction is several rows with the same split_id, on the same account and day and with
 * the same description and note. Each part can have a note of its own too. Splitting never changes what
 * they add up to.
 */

interface PartRow extends SplitPart {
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
}

/**
 * The transaction with all of its parts, locked until the change is saved. The one that was asked
 * for is locked first, so that a second change waits for the first and then sees all of its parts.
 */
async function lockParts(query: Query, me: string, transaction: string) {
  const { rows: found } = await query<{ splitId: string | null }>(
    'select split_id as "splitId" from ekakeibo.transactions where id = $2 and owner_id = $1 for update',
    [me, transaction],
  )
  if (!found[0]) throw notFound()
  const { rows } = await query<PartRow>(
    `select t.id, t.split_id as "splitId", t.date::text, t.description, t.account_id as "accountId",
       a.name as "accountName", a.currency, t.amount::text, t.category_id as "categoryId",
       t.import_id as "importId", t.transfer_id is not null as "isTransfer",
       t.part_note as note, t.part_note_author_id as "noteAuthor",
       t.note as "paymentNote", t.note_author_id as "paymentNoteAuthor"
     from ekakeibo.transactions t join ekakeibo.accounts a on a.id = t.account_id
     where t.owner_id = $1 and (t.id = $2 or t.split_id = $3::uuid)
     order by t.seq for update of t`,
    [me, transaction, found[0].splitId],
  )
  return rows
}

export function addSplitRoutes(app: Hono, { asPerson }: PersonRoutes) {
  app.get('/api/transactions/:transaction/split', async (c) => {
    const transaction = requireId(c, 'transaction')
    const split = await asPerson(c, async ({ personId, query }): Promise<Split> => {
      const parts = await lockParts(query, personId, transaction)
      const { date, description, accountName, currency, paymentNote } = parts[0]!
      return {
        date,
        description,
        accountName,
        money: { amount: totalOf(parts), currency },
        note: paymentNote,
        parts: parts.map(({ id, amount, categoryId, note, isTransfer }) => ({ id, amount, categoryId, note, isTransfer })),
      }
    })
    return c.json(split)
  })

  // Splits it, or changes the parts.
  app.put('/api/transactions/:transaction/split', async (c) => {
    const transaction = requireId(c, 'transaction')
    const body = await readBody(c)
    await asPerson(c, async ({ personId, query }) => {
      const known = await lockParts(query, personId, transaction)
      const wanted = readParts(body.parts, {
        total: totalOf(known),
        currency: known[0]!.currency,
        known: known.map((part) => part.id),
      })
      await requireOwnCategories(query, personId, wanted.map((part) => part.categoryId))

      const first = known[0]!
      const splitId = first.splitId ?? randomUUID()
      const kept = new Set(wanted.map((part) => part.id))
      await query('delete from ekakeibo.transactions where owner_id = $1 and id = any ($2::uuid[])', [
        personId,
        known.filter((part) => !kept.has(part.id)).map((part) => part.id),
      ])
      for (const part of wanted) {
        if (part.id) {
          await query(
            `update ekakeibo.transactions set amount = $3, category_id = $4, split_id = $5
             where id = $2 and owner_id = $1`,
            [personId, part.id, part.amount, part.categoryId, splitId],
          )
          // Without one in the request, the part keeps its note. The same text keeps its author.
          if (part.note !== undefined) {
            await query(
              `update ekakeibo.transactions
               set part_note = $3::text, part_note_author_id = case when $3::text is not null then $1::uuid end
               where id = $2 and owner_id = $1 and part_note is distinct from $3::text`,
              [personId, part.id, part.note],
            )
          }
        } else {
          // With the import of the first, so that undoing it still takes the whole transaction.
          await query(
            `insert into ekakeibo.transactions
               (owner_id, account_id, import_id, split_id, category_id, date, description, amount,
                note, note_author_id, part_note, part_note_author_id)
             values ($1::uuid, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::text,
               case when $11::text is not null then $1::uuid end)`,
            [
              personId,
              first.accountId,
              first.importId,
              splitId,
              part.categoryId,
              first.date,
              first.description,
              part.amount,
              first.paymentNote,
              first.paymentNoteAuthor,
              part.note ?? null,
            ],
          )
        }
      }
    })
    return c.body(null, 204)
  })

  // Joins the parts into one transaction again. It keeps their category only if all had the same, and
  // the notes of all of them, after its own.
  app.delete('/api/transactions/:transaction/split', async (c) => {
    const transaction = requireId(c, 'transaction')
    await asPerson(c, async ({ personId, query }) => {
      const parts = await lockParts(query, personId, transaction)
      const [first, ...others] = parts
      if (!first?.splitId) throw notFound()
      const category = others.every((part) => part.categoryId === first.categoryId) ? first.categoryId : null
      const notes = [{ text: first.paymentNote, author: first.paymentNoteAuthor }]
        .concat(parts.map((part) => ({ text: part.note, author: part.noteAuthor })))
        .filter(({ text }) => text !== null)
      const note = notes.map(({ text }) => text).join('; ') || null
      if (note && note.length > MOST_NOTE) throw new Refusal(409, 'notes_too_long')
      // Written by one person, it stays theirs. Of several, it is from who puts them together.
      const [author = null, ...more] = [...new Set(notes.map((one) => one.author))]
      await query('delete from ekakeibo.transactions where owner_id = $1 and id = any ($2::uuid[])', [
        personId,
        others.map((part) => part.id),
      ])
      await query(
        `update ekakeibo.transactions
         set amount = $3, category_id = $4, split_id = null, note = $5, note_author_id = $6,
           part_note = null, part_note_author_id = null
         where id = $2 and owner_id = $1`,
        [personId, first.id, totalOf(parts), category, note, more.length ? personId : author],
      )
    })
    return c.body(null, 204)
  })
}
