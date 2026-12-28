import type { Hono } from 'hono'
import { MOST_NOTE, type LooseEntry, type LooseEntryPage } from '../app/data/types.ts'
import type { PersonRoutes } from './api.ts'
import { PAGE_SIZE, readCategoryFilter, readCursor, toPage } from './books.ts'
import {
  optionalUuid,
  readBody,
  readNote,
  readSearch,
  requireAmount,
  requireCurrency,
  requireDate,
  requireDescription,
  requireId,
  requireUuid,
} from './input.ts'
import { addPayment, currencyOfOwn, requireOwnCategories } from './payments.ts'
import { notFound, Refusal } from './request.ts'

/**
 * Money that is not in an account: lent, owed or paid ahead. Nobody but its owner sees it, and no
 * balance, budget or report counts it, because none reads this table.
 */

function readEntry(body: Record<string, unknown>) {
  const currency = requireCurrency(body.currency)
  return {
    category: optionalUuid(body.categoryId),
    date: requireDate(body.date),
    description: requireDescription(body.description),
    amount: requireAmount(body.amount, currency),
    currency,
    /** Undefined if nothing was sent, which leaves a note as it is. */
    note: readNote(body.note, MOST_NOTE),
  }
}

export function addLooseEntryRoutes(app: Hono, { asPerson, changeOne }: PersonRoutes) {
  app.get('/api/loose-entries', async (c) => {
    const search = readSearch(c)
    const categories = readCategoryFilter(c)
    const asked = c.req.query('currency')
    const currency = asked === undefined ? null : requireCurrency(asked)
    const cursor = readCursor(c)
    const page = await asPerson(c, async ({ personId, query }): Promise<LooseEntryPage> => {
      const matching = `
        from ekakeibo.loose_entries e
        where e.owner_id = $1
          and ($2 = '' or position(lower($2) in lower(concat_ws(E'\\n', e.description, e.note))) > 0)
          and ((cardinality($3::uuid[]) = 0 and not $4::boolean)
            or e.category_id = any ($3::uuid[]) or ($4::boolean and e.category_id is null))
          and ($5::text is null or e.currency = $5::text)`
      const filter = [personId, search, categories.ids, categories.none, currency]
      const { rows: sums } = await query<{ currency: string; amount: string; count: number }>(
        `select e.currency, sum(e.amount)::text as amount, count(*)::int as count
         ${matching} group by e.currency order by e.currency`,
        filter,
      )
      const { rows } = await query<Omit<LooseEntry, 'money'> & { seq: string; amount: string; currency: string }>(
        `with page as materialized (
           select e.* ${matching} and ($6::date is null or (e.date, e.seq) < ($6::date, $7::bigint))
           order by e.date desc, e.seq desc limit ${PAGE_SIZE + 1}
         )
         select page.id, page.seq::text, page.date::text, page.description, page.category_id as "categoryId",
           c.item, page.amount::text, page.currency, page.note
         from page left join ekakeibo.categories c on c.id = page.category_id
         order by page.date desc, page.seq desc`,
        [...filter, cursor.date, cursor.seq],
      )
      return {
        ...toPage<LooseEntry>(
          rows.map(({ amount, currency: of, ...row }) => ({ ...row, money: { amount, currency: of } })),
          sums.reduce((count, sum) => count + sum.count, 0),
        ),
        totals: sums.map((sum) => ({ amount: sum.amount, currency: sum.currency })),
      }
    })
    return c.json(page)
  })

  app.post('/api/loose-entries', async (c) => {
    const entry = readEntry(await readBody(c))
    const id = await asPerson(c, async ({ personId, query }) => {
      await requireOwnCategories(query, personId, [entry.category])
      const { rows } = await query<{ id: string }>(
        `insert into ekakeibo.loose_entries (owner_id, category_id, date, description, amount, currency, note)
         values ($1, $2, $3, $4, $5, $6, $7) returning id`,
        [personId, entry.category, entry.date, entry.description, entry.amount, entry.currency, entry.note ?? null],
      )
      return rows[0]!.id
    })
    return c.json({ id }, 201)
  })

  app.patch('/api/loose-entries/:entry', async (c) => {
    const id = requireId(c, 'entry')
    const entry = readEntry(await readBody(c))
    await asPerson(c, async ({ personId, query }) => {
      await requireOwnCategories(query, personId, [entry.category])
      const { rowCount } = await query(
        `update ekakeibo.loose_entries
         set category_id = $3, date = $4, description = $5, amount = $6, currency = $7,
           note = case when $8::boolean then $9 else note end
         where id = $2 and owner_id = $1`,
        [
          personId,
          id,
          entry.category,
          entry.date,
          entry.description,
          entry.amount,
          entry.currency,
          entry.note !== undefined,
          entry.note ?? null,
        ],
      )
      if (!rowCount) throw notFound()
    })
    return c.body(null, 204)
  })

  app.delete('/api/loose-entries/:entry', (c) => {
    const id = requireId(c, 'entry')
    return changeOne(c, 'delete from ekakeibo.loose_entries where id = $2 and owner_id = $1', (me) => [me, id])
  })

  // The money is there: the entry becomes a payment on an account, and counts from then on. What is
  // sent with the account replaces what the entry says; anything else stays.
  app.post('/api/loose-entries/:entry/move', async (c) => {
    const id = requireId(c, 'entry')
    const body = await readBody(c)
    const account = requireUuid(body.accountId)
    const payment = await asPerson(c, async ({ personId, query }) => {
      // Deleted first, so that of two moves at the same moment only one finds it. If anything below
      // is refused, this is undone too.
      const { rows } = await query<{ currency: string } & Record<string, unknown>>(
        `delete from ekakeibo.loose_entries where id = $2 and owner_id = $1
         returning date::text, description, amount::text, currency, category_id as "categoryId", note`,
        [personId, id],
      )
      if (!rows[0]) throw notFound()
      const { currency, ...entry } = rows[0]
      // The same figure in another currency is other money.
      if ((await currencyOfOwn(query, personId, account)) !== currency) throw new Refusal(400, 'invalid_currency')
      return addPayment(query, personId, { ...entry, ...body })
    })
    return c.json({ id: payment }, 201)
  })
}
