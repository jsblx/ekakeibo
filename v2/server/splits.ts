import { randomUUID } from 'node:crypto'
import type { Hono } from 'hono'
import { addAmounts, signOf, subtract } from '../app/data/money.ts'
import { MOST_PARTS, type Split, type SplitPart } from '../app/data/transfer-types.ts'
import type { PersonRoutes } from './api.ts'
import type { Query } from './database.ts'
import { optionalUuid, readBody, requireAmount, requireId } from './input.ts'
import { notFound, Refusal } from './request.ts'

/**
 * A split transaction is several rows with the same split_id, on the same account and day and with
 * the same description. Splitting never changes what they add up to.
 */

interface PartRow extends SplitPart {
  splitId: string | null
  date: string
  description: string
  accountId: string
  accountName: string
  currency: string
  importId: string | null
}

/**
 * The transaction with all of its parts, locked until the change is saved. The one that was asked
 * for is locked first, so that a second change waits for the first and then sees all of its parts.
 */
async function readParts(query: Query, me: string, transaction: string) {
  const { rows: found } = await query<{ splitId: string | null }>(
    'select split_id as "splitId" from ekakeibo.transactions where id = $2 and owner_id = $1 for update',
    [me, transaction],
  )
  if (!found[0]) throw notFound()
  const { rows } = await query<PartRow>(
    `select t.id, t.split_id as "splitId", t.date::text, t.description, t.account_id as "accountId",
       a.name as "accountName", a.currency, t.amount::text, t.category_id as "categoryId",
       t.import_id as "importId", t.transfer_id is not null as "isTransfer"
     from ekakeibo.transactions t join ekakeibo.accounts a on a.id = t.account_id
     where t.owner_id = $1 and (t.id = $2 or t.split_id = $3::uuid)
     order by t.seq for update of t`,
    [me, transaction, found[0].splitId],
  )
  return rows
}

const totalOf = (parts: { amount: string }[]) => addAmounts('0', ...parts.map((part) => part.amount))

/** The parts as they are to be. Those with an id are there already. */
function readWanted(value: unknown, known: PartRow[]) {
  if (!Array.isArray(value) || value.length < 2 || value.length > MOST_PARTS) throw new Refusal(400, 'invalid_parts')
  const { currency } = known[0]!
  const total = totalOf(known)
  const ids = new Set(known.map((part) => part.id))
  const wanted = (value as unknown[]).map((part) => {
    const { id: asked, amount, categoryId } = (part ?? {}) as Record<string, unknown>
    const id = optionalUuid(asked)?.toLowerCase() ?? null
    // Each part of this transaction once, and no other.
    if (id && !ids.delete(id)) throw notFound()
    const exact = requireAmount(amount, currency)
    if (signOf(exact) === 0 || signOf(exact) !== signOf(total)) throw new Refusal(400, 'invalid_parts')
    return { id, amount: exact, categoryId: optionalUuid(categoryId) }
  })
  if (signOf(subtract(total, totalOf(wanted))) !== 0) throw new Refusal(400, 'parts_do_not_add_up')
  return wanted
}

export function addSplitRoutes(app: Hono, { asPerson }: PersonRoutes) {
  app.get('/api/transactions/:transaction/split', async (c) => {
    const transaction = requireId(c, 'transaction')
    const split = await asPerson(c, async ({ personId, query }): Promise<Split> => {
      const parts = await readParts(query, personId, transaction)
      const { date, description, accountName, currency } = parts[0]!
      return {
        date,
        description,
        accountName,
        money: { amount: totalOf(parts), currency },
        parts: parts.map(({ id, amount, categoryId, isTransfer }) => ({ id, amount, categoryId, isTransfer })),
      }
    })
    return c.json(split)
  })

  // Splits it, or changes the parts.
  app.put('/api/transactions/:transaction/split', async (c) => {
    const transaction = requireId(c, 'transaction')
    const body = await readBody(c)
    await asPerson(c, async ({ personId, query }) => {
      const known = await readParts(query, personId, transaction)
      const wanted = readWanted(body.parts, known)
      const categories = [...new Set(wanted.map((part) => part.categoryId))]
      const { rowCount: foreign } = await query(
        `select 1 from unnest($2::uuid[]) as w (id)
         where w.id is not null and not exists (select from ekakeibo.categories c where c.id = w.id and c.owner_id = $1)
         limit 1`,
        [personId, categories],
      )
      if (foreign) throw notFound()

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
        } else {
          // With the import of the first, so that undoing it still takes the whole transaction.
          await query(
            `insert into ekakeibo.transactions
               (owner_id, account_id, import_id, split_id, category_id, date, description, amount)
             values ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [personId, first.accountId, first.importId, splitId, part.categoryId, first.date, first.description, part.amount],
          )
        }
      }
    })
    return c.body(null, 204)
  })

  // Joins the parts into one transaction again. It keeps their category only if all had the same.
  app.delete('/api/transactions/:transaction/split', async (c) => {
    const transaction = requireId(c, 'transaction')
    await asPerson(c, async ({ personId, query }) => {
      const parts = await readParts(query, personId, transaction)
      const [first, ...others] = parts
      if (!first?.splitId) throw notFound()
      const category = others.every((part) => part.categoryId === first.categoryId) ? first.categoryId : null
      await query('delete from ekakeibo.transactions where owner_id = $1 and id = any ($2::uuid[])', [
        personId,
        others.map((part) => part.id),
      ])
      await query(
        `update ekakeibo.transactions set amount = $3, category_id = $4, split_id = null
         where id = $2 and owner_id = $1`,
        [personId, first.id, totalOf(parts), category],
      )
    })
    return c.body(null, 204)
  })
}
