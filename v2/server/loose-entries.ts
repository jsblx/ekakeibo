import type { Hono } from 'hono'
import { MOST_NOTE, type LooseEntry, type LooseEntryPage } from '../app/data/types.ts'
import type { PersonRoutes } from './api.ts'
import { PAGE_SIZE, readCategoryFilter, readCursor, toPage } from './books.ts'
import {
  optionalUuid,
  readBody,
  readNote,
  readSearch,
  readVersion,
  requireAmount,
  requireCurrency,
  requireDate,
  requireDescription,
  requireId,
  requireMonth,
  requireUuid,
} from './input.ts'
import type { Query } from './database.ts'
import { addPayment, currencyOfOwn, requireOwnCategories } from './payments.ts'
import { notFound, Refusal } from './request.ts'
import { once } from './saved-requests.ts'

/**
 * Money that is not in an account: lent, owed or paid ahead. Nobody but its owner sees it, and no
 * balance, budget or report counts it, because none reads this table.
 */

/**
 * Names the state of the entry `e`: any change to it makes another one. It is made from the data, so
 * nothing that changes an entry can forget to change it.
 */
const VERSION = `md5(jsonb_build_array(e.category_id, e.date, e.description, e.amount::text, e.currency, e.note)::text)`

/** An entry with its category, from `page`, which is one or more rows of the table and their version. */
const SELECT = `
  select page.id, page.seq::text, page.date::text, page.description, page.category_id as "categoryId",
    c.item, page.amount::text, page.currency, page.note, page.version
  from page left join ekakeibo.categories c on c.id = page.category_id
  order by page.date desc, page.seq desc`

type EntryRow = Omit<LooseEntry, 'money'> & { seq: string; amount: string; currency: string }
const toEntry = ({ amount, currency, ...row }: EntryRow) => ({ ...row, money: { amount, currency } })

/** Holds the entry until the end, if it is still as the person read `version`. Otherwise nothing may be written. */
async function lockEntry(query: Query, me: string, id: string, version: unknown) {
  const { rows } = await query<{ version: string }>(
    `select ${VERSION} as version from ekakeibo.loose_entries e where e.id = $2 and e.owner_id = $1 for update`,
    [me, id],
  )
  if (!rows[0]) throw notFound()
  if (typeof version !== 'string' || !version) throw new Refusal(400, 'version_missing')
  if (version !== rows[0].version) throw new Refusal(409, 'changed')
}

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

export function addLooseEntryRoutes(app: Hono, { asPerson }: PersonRoutes) {
  app.get('/api/loose-entries', async (c) => {
    const search = readSearch(c)
    const categories = readCategoryFilter(c)
    const asked = c.req.query('currency')
    const currency = asked === undefined ? null : requireCurrency(asked)
    const inMonth = c.req.query('month')
    const month = inMonth === undefined ? null : `${requireMonth(inMonth)}-01`
    const cursor = readCursor(c)
    const page = await asPerson(c, async ({ personId, query }): Promise<LooseEntryPage> => {
      const matching = `
        from ekakeibo.loose_entries e
        where e.owner_id = $1
          and ($2 = '' or position(lower($2) in lower(concat_ws(E'\\n', e.description, e.note))) > 0)
          and ((cardinality($3::uuid[]) = 0 and not $4::boolean)
            or e.category_id = any ($3::uuid[]) or ($4::boolean and e.category_id is null))
          and ($5::text is null or e.currency = $5::text)
          and ($6::date is null or (e.date >= $6::date and e.date < $6::date + interval '1 month'))`
      const filter = [personId, search, categories.ids, categories.none, currency, month]
      const { rows: sums } = await query<{ currency: string; amount: string; count: number }>(
        `select e.currency, sum(e.amount)::text as amount, count(*)::int as count
         ${matching} group by e.currency order by e.currency`,
        filter,
      )
      const { rows } = await query<EntryRow>(
        `with page as materialized (
           select e.*, ${VERSION} as version ${matching}
             and ($7::date is null or (e.date, e.seq) < ($7::date, $8::bigint))
           order by e.date desc, e.seq desc limit ${PAGE_SIZE + 1}
         ) ${SELECT}`,
        [...filter, cursor.date, cursor.seq],
      )
      return {
        ...toPage<LooseEntry>(
          rows.map(toEntry),
          sums.reduce((count, sum) => count + sum.count, 0),
        ),
        totals: sums.map((sum) => ({ amount: sum.amount, currency: sum.currency })),
      }
    })
    return c.json(page)
  })

  /** One of them as it is now, to change it. */
  app.get('/api/loose-entries/:entry', async (c) => {
    const id = requireId(c, 'entry')
    const entry = await asPerson(c, async ({ personId, query }) => {
      const { rows } = await query<EntryRow>(
        `with page as (
           select e.*, ${VERSION} as version from ekakeibo.loose_entries e where e.id = $2 and e.owner_id = $1
         ) ${SELECT}`,
        [personId, id],
      )
      if (!rows[0]) throw notFound()
      return { ...toEntry(rows[0]), seq: undefined } satisfies LooseEntry & { seq: undefined }
    })
    return c.json(entry)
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
    const body = await readBody(c)
    const entry = readEntry(body)
    await asPerson(c, ({ personId, query }) => once(c, query, personId, async () => {
      await lockEntry(query, personId, id, body.version)
      await requireOwnCategories(query, personId, [entry.category])
      await query(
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
    }))
    return c.body(null, 204)
  })

  app.delete('/api/loose-entries/:entry', async (c) => {
    const id = requireId(c, 'entry')
    const version = await readVersion(c)
    await asPerson(c, ({ personId, query }) => once(c, query, personId, async () => {
      await lockEntry(query, personId, id, version)
      await query('delete from ekakeibo.loose_entries where id = $2 and owner_id = $1', [personId, id])
    }))
    return c.body(null, 204)
  })

  // The money is there: the entry becomes a payment on an account, and counts from then on. What is
  // sent with the account replaces what the entry says; anything else stays. Sent again after it was
  // saved, it is not done twice and not refused, although the entry is gone.
  app.post('/api/loose-entries/:entry/move', async (c) => {
    const id = requireId(c, 'entry')
    const body = await readBody(c)
    const account = requireUuid(body.accountId)
    let payment = ''
    await asPerson(c, ({ personId, query }) => once(c, query, personId, async () => {
      // Of two moves at the same moment only one finds it. If anything below is refused, the
      // deletion is undone too.
      await lockEntry(query, personId, id, body.version)
      const { rows } = await query<{ currency: string } & Record<string, unknown>>(
        `delete from ekakeibo.loose_entries where id = $2 and owner_id = $1
         returning date::text, description, amount::text, currency, category_id as "categoryId", note`,
        [personId, id],
      )
      const { currency, ...entry } = rows[0]!
      // The same figure in another currency is other money.
      if ((await currencyOfOwn(query, personId, account)) !== currency) throw new Refusal(400, 'invalid_currency')
      payment = await addPayment(query, personId, { ...entry, ...body })
    }))
    return payment ? c.json({ id: payment }, 201) : c.body(null, 204)
  })
}
