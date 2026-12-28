import { randomUUID } from 'node:crypto'
import type { Hono } from 'hono'
import { addAmounts, signOf } from '../app/data/money.ts'
import { MOST_SUGGESTED_PAIRS, type TransferSide, type TransferSuggestion } from '../app/data/transfer-types.ts'
import type { PersonRoutes } from './api.ts'
import type { Query } from './database.ts'
import { readBody, readVersion, requireId, requireUuid } from './input.ts'
import { notFound, Refusal } from './request.ts'
import { once } from './saved-requests.ts'
import { lockPayment } from './splits.ts'

/**
 * Transfers between a person's own accounts. Both sides are transactions that are there already; they
 * get the same transfer_id. Only the owner pairs them: a member changes categories and notes only.
 */

/** How many days apart the two sides may be to be offered, and to be suggested without being asked. */
const OFFERED_DAYS = 14
const SUGGESTED_DAYS = 3
const MOST_OFFERED = 100

interface SideRow {
  id: string
  date: string
  description: string
  accountName: string
  amount: string
  currency: string
}

/** The columns of one side, from the transaction `t` and its account `a`. */
const side = (t: string, a: string) =>
  `json_build_object('id', ${t}.id, 'date', ${t}.date, 'description', ${t}.description,
     'accountName', ${a}.name, 'amount', ${t}.amount::text, 'currency', ${a}.currency)`

const toSide = ({ amount, currency, ...row }: SideRow): TransferSide => ({ ...row, money: { amount, currency } })

/** Locks two transactions of the person, so that they stay as they are checked. */
async function readOwnPair(query: Query, me: string, one: string, other: string) {
  const { rows } = await query<{
    id: string
    accountId: string
    amount: string
    currency: string
    transferId: string | null
  }>(
    `select t.id, t.account_id as "accountId", t.amount::text, a.currency, t.transfer_id as "transferId"
     from ekakeibo.transactions t join ekakeibo.accounts a on a.id = t.account_id
     where t.owner_id = $1 and t.id in ($2, $3) order by t.id for update of t`,
    [me, one, other],
  )
  return rows
}

export function addTransferRoutes(app: Hono, { asPerson }: PersonRoutes) {
  app.put('/api/transactions/:transaction/transfer', async (c) => {
    const transaction = requireId(c, 'transaction')
    const other = requireUuid((await readBody(c)).transactionId).toLowerCase()
    await asPerson(c, ({ personId, query }) => once(c, query, personId, async () => {
      if (other === transaction.toLowerCase()) throw new Refusal(400, 'not_a_transfer')
      const pair = await readOwnPair(query, personId, transaction, other)
      const [a, b] = pair
      if (!a || !b) throw notFound()
      if (a.transferId || b.transferId) throw new Refusal(409, 'already_paired')
      const fits =
        a.accountId !== b.accountId &&
        signOf(a.amount) * signOf(b.amount) === -1 &&
        // In one currency nothing can get lost on the way. A fee is a part of its own.
        (a.currency !== b.currency || signOf(addAmounts(a.amount, b.amount)) === 0)
      if (!fits) throw new Refusal(400, 'not_a_transfer')
      await query(
        'update ekakeibo.transactions set transfer_id = $4 where owner_id = $1 and id in ($2, $3)',
        [personId, transaction, other, randomUUID()],
      )
    }))
    return c.body(null, 204)
  })

  // Both sides stay, each as spending or income again.
  app.delete('/api/transactions/:transaction/transfer', async (c) => {
    const transaction = requireId(c, 'transaction').toLowerCase()
    const version = await readVersion(c)
    await asPerson(c, ({ personId, query }) => once(c, query, personId, async () => {
      const rows = await lockPayment(query, personId, transaction, version)
      const transfer = rows.find((row) => row.id === transaction)?.transferId
      if (!transfer) throw notFound()
      await query('update ekakeibo.transactions set transfer_id = null where owner_id = $1 and transfer_id = $2', [
        personId,
        transfer,
      ])
    }))
    return c.body(null, 204)
  })

  /** What could be the other side, the closest day first. */
  app.get('/api/transactions/:transaction/transfer-candidates', async (c) => {
    const transaction = requireId(c, 'transaction')
    const asked = c.req.query('account')
    const account = asked === undefined ? null : requireUuid(asked)
    const candidates = await asPerson(c, async ({ personId, query }) => {
      const mine = await query('select 1 from ekakeibo.transactions where id = $2 and owner_id = $1', [
        personId,
        transaction,
      ])
      if (!mine.rowCount) throw notFound()
      const { rows } = await query<{ side: SideRow }>(
        `select ${side('o', 'oa')} as side
         from ekakeibo.transactions t
         join ekakeibo.accounts ta on ta.id = t.account_id
         join ekakeibo.transactions o on o.owner_id = $1 and o.account_id <> t.account_id
         join ekakeibo.accounts oa on oa.id = o.account_id
         where t.id = $2 and t.owner_id = $1 and t.transfer_id is null and o.transfer_id is null
           and sign(o.amount) * sign(t.amount) = -1
           and (oa.currency <> ta.currency or o.amount = -t.amount)
           and o.date between t.date - ${OFFERED_DAYS} and t.date + ${OFFERED_DAYS}
           and ($3::uuid is null or o.account_id = $3::uuid)
         order by abs(o.date - t.date), o.date desc, o.seq desc limit ${MOST_OFFERED}`,
        [personId, transaction, account],
      )
      return rows.map((row) => toSide(row.side))
    })
    return c.json(candidates)
  })

  // Only within one currency: between two, no amount says which belong together.
  app.get('/api/transfer-suggestions', async (c) => {
    const suggestions = await asPerson(c, async ({ personId, query }) => {
      const { rows } = await query<{ out: SideRow; in: SideRow }>(
        `select ${side('o', 'oa')} as out, ${side('i', 'ia')} as "in"
         from ekakeibo.transactions o
         join ekakeibo.accounts oa on oa.id = o.account_id
         join ekakeibo.transactions i
           on i.owner_id = $1 and i.transfer_id is null and i.amount = -o.amount and i.account_id <> o.account_id
           and i.date between o.date - ${SUGGESTED_DAYS} and o.date + ${SUGGESTED_DAYS}
         join ekakeibo.accounts ia on ia.id = i.account_id and ia.currency = oa.currency
         where o.owner_id = $1 and o.transfer_id is null and o.amount < 0
           and not exists (select from ekakeibo.dismissed_suggestions d
             where d.owner_id = $1 and d.kind = 'transfer' and d.key = o.id || ' ' || i.id)
         order by abs(i.date - o.date), o.date desc, o.seq desc, i.seq desc limit ${MOST_SUGGESTED_PAIRS * 20}`,
        [personId],
      )
      // Each transaction in one suggestion only, the closest.
      const taken = new Set<string>()
      const found: TransferSuggestion[] = []
      for (const row of rows) {
        if (found.length === MOST_SUGGESTED_PAIRS || taken.has(row.out.id) || taken.has(row.in.id)) continue
        taken.add(row.out.id).add(row.in.id)
        found.push({ id: `${row.out.id} ${row.in.id}`, out: toSide(row.out), in: toSide(row.in) })
      }
      return found.sort((a, b) => b.out.date.localeCompare(a.out.date))
    })
    return c.json(suggestions)
  })

  app.post('/api/transfer-suggestions/dismiss', async (c) => {
    const body = await readBody(c)
    const out = requireUuid(body.outId).toLowerCase()
    const into = requireUuid(body.inId).toLowerCase()
    await asPerson(c, async ({ personId, query }) => {
      if (out === into || (await readOwnPair(query, personId, out, into)).length !== 2) throw notFound()
      await query(
        `insert into ekakeibo.dismissed_suggestions (owner_id, kind, key) values ($1, 'transfer', $2)
         on conflict do nothing`,
        [personId, `${out} ${into}`],
      )
    })
    return c.body(null, 204)
  })
}
