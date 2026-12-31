import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { addMonths } from '../app/data/dates.ts'
import { fromMinorUnits } from '../app/data/money.ts'
import { ACCOUNTS, budgetSteps, makeRecords, OPENING, RULES } from '../app/data/sample/records.ts'

/** Five years, which is more than V1 could read from its sheet. */
const MONTHS = 60

/** Who the made-up data is for. The first one owns it and shares an account with the second. */
export const [OWNER, MEMBER] = ['alex@example.com', 'sam@example.com'] as const

/** They have records already, which nobody asked to replace. */
export class HasRecords extends Error {}

/**
 * Fills the books of the two made-up people, as the owner of the tables. The same day always gives
 * the same records. With `replace`, everything of these two people goes first.
 */
export async function addMadeUpBooks(pool: Pool, { today, replace = false }: { today: string; replace?: boolean }) {
  return inTransaction(pool, async (client) => {
    await client.query(
      'insert into ekakeibo.allowed_emails (email) select unnest($1::text[]) on conflict do nothing',
      [[OWNER, MEMBER]],
    )
    return fill(client, today, replace)
  })
}

/** Every other record belongs to one of these. */
const RECORDS = ['accounts', 'categories', 'projects', 'notes', 'loose_entries', 'groups', 'dismissed_suggestions', 'budget_months'].map(
  (table) => `ekakeibo.${table}`,
)

/**
 * The same, but only if nobody at all has records; otherwise it changes nothing and returns
 * undefined. It leaves the list of who may sign in alone, which somebody may have changed.
 */
export async function fillEmptyDatabase(pool: Pool, { today }: { today: string }) {
  return inTransaction(pool, async (client) => {
    // Another copy of the app may be running: nothing may be added between looking and filling.
    await client.query(`lock table ${RECORDS.join(', ')} in share row exclusive mode`)
    const { rows } = await client.query<{ used: boolean }>(
      `select ${RECORDS.map((table) => `exists (select from ${table})`).join(' or ')} as used`,
    )
    return rows[0]!.used ? undefined : fill(client, today, false)
  })
}

async function inTransaction<T>(pool: Pool, work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('begin')
    const result = await work(client)
    await client.query('commit')
    // So that the first queries are as fast as later ones.
    if (result) await client.query('vacuum analyze ekakeibo.transactions, ekakeibo.accounts, ekakeibo.categories')
    return result
  } catch (error) {
    await client.query('rollback').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

async function fill(client: PoolClient, today: string, replace: boolean) {
  const emails = [OWNER, MEMBER]
  await client.query(
    `insert into ekakeibo.people (email, display_name) select e, split_part(e, '@', 1) from unnest($1::text[]) e
     on conflict (email) do nothing`,
    [emails],
  )
  const idOf = async (email: string) =>
    (await client.query<{ id: string }>('select id from ekakeibo.people where email = $1', [email])).rows[0]!.id
  const [owner, member] = [await idOf(OWNER), await idOf(MEMBER)]

  const owned = [
    ['accounts', 'owner_id'],
    ['categories', 'owner_id'],
    ['projects', 'owner_id'],
    ['notes', 'author_id'],
    ['loose_entries', 'owner_id'],
    // After the categories: deleting a budget still adds to it.
    ['budget_months', 'owner_id'],
  ] as const
  for (const [table, column] of owned) {
    const values = [[owner, member]]
    if (replace) await client.query(`delete from ekakeibo.${table} where ${column} = any ($1)`, values)
    else if ((await client.query(`select 1 from ekakeibo.${table} where ${column} = any ($1) limit 1`, values)).rowCount) {
      throw new HasRecords(
        `${OWNER} or ${MEMBER} already has records. "pnpm db:seed --replace" deletes everything of these two first.`,
      )
    }
  }

  // One group with both. An old one from an earlier run is used again.
  const { rows: groups } = await client.query<{ id: string }>(
    `select g.id from ekakeibo.groups g
     where exists (select from ekakeibo.group_members m where m.group_id = g.id and m.person_id = $1 and m.role = 'manager')
       and exists (select from ekakeibo.group_members m where m.group_id = g.id and m.person_id = $2)
     order by g.created_at limit 1`,
    [owner, member],
  )
  let group = groups[0]?.id
  if (!group) {
    const made = await client.query<{ id: string }>(
      `insert into ekakeibo.groups (name) values ('Household') returning id`,
    )
    group = made.rows[0]!.id
    await client.query(
      `insert into ekakeibo.group_members (group_id, person_id, role) values ($1, $2, 'manager'), ($1, $3, 'member')`,
      [group, owner, member],
    )
  }

  // OPENING is enough for 24 months of spending.
  const accounts = new Map<string, string>()
  // Only the owner's own. The joint account of the sample belongs to somebody else there, whose
  // categories its payments have; here it would become one more account of the owner, without categories.
  const own = ACCOUNTS.filter(({ isMine }) => isMine)
  for (const { id, name, currency } of own) {
    const { rows } = await client.query<{ id: string }>(
      `insert into ekakeibo.accounts (owner_id, name, currency, opening_balance, created_at)
       values ($1, $2, $3, $4, clock_timestamp()) returning id`,
      [owner, name, currency, fromMinorUnits((OPENING[id]! * BigInt(MONTHS)) / 24n, 2)],
    )
    accounts.set(id, rows[0]!.id)
  }
  await client.query(
    'insert into ekakeibo.account_shares (account_id, owner_id, group_id, person_id) values ($1, $2, $3, $4)',
    [accounts.get('wallet'), owner, group, member],
  )

  const categories = new Map<string, string>()
  for (const { item, category, kind } of RULES) {
    if (categories.has(item)) continue
    const { rows } = await client.query<{ id: string }>(
      'insert into ekakeibo.categories (owner_id, code, item, category, kind) values ($1, $2, $3, $4, $5) returning id',
      [owner, `${kind === 'income' ? 'Inflow' : 'Outflow'}:${item}`, item, category, kind],
    )
    categories.set(item, rows[0]!.id)
  }

  // One that nothing was booked under yet, so that something is zero.
  await client.query(
    `insert into ekakeibo.categories (owner_id, code, item, category, kind)
     values ($1, 'Outflow:Insurance', 'Insurance', 'Housing', 'spending')`,
    [owner],
  )

  const currencyOf = new Map(ACCOUNTS.map(({ id, currency }) => [id, currency]))
  const firstMonth = addMonths(today.slice(0, 7), 1 - MONTHS)
  for (const rule of RULES) {
    const { accountId, item, budget } = rule
    if (!budget) continue
    const { rows } = await client.query<{ id: string }>(
      'insert into ekakeibo.budgets (owner_id, category_id, currency, amount, period) values ($1, $2, $3, $4, $5) returning id',
      [owner, categories.get(item), currencyOf.get(accountId), fromMinorUnits(budget.cents, 2), budget.period],
    )
    // A past in which budgets were raised, in place of the one row that has just been kept.
    const steps = budgetSteps(rule, today, firstMonth)
    await client.query(
      `with kept as (delete from ekakeibo.budget_months where budget_id = $1 returning *)
       insert into ekakeibo.budget_months (budget_id, month, owner_id, category_id, kind, currency, amount, period)
       select k.budget_id, s.month, k.owner_id, k.category_id, k.kind, k.currency, s.amount, k.period
       from kept k cross join unnest($2::date[], $3::numeric[]) as s (month, amount)`,
      [rows[0]!.id, steps.map((step) => `${step.from}-01`), steps.map((step) => fromMinorUnits(step.cents, 2))],
    )
  }
  for (const [list, items] of [
    ['budgets', ['Groceries', 'Dining out', 'Salary']],
    ['cash-flow', ['Salary', 'Rent']],
  ] as const) {
    await client.query(
      `insert into ekakeibo.favourites (person_id, list, category_id, currency, position)
       select $1, $2, id, 'CAD', n from unnest($3::uuid[]) with ordinality as f (id, n)`,
      [owner, list, items.map((item) => categories.get(item))],
    )
  }

  const { transactions: all, looseEntries } = makeRecords(today, MONTHS)
  const transactions = all.filter((t) => accounts.has(t.accountId))
  // In the order of the days, so that the order within a day looks like it was typed in.
  transactions.sort((a, b) => a.date.localeCompare(b.date))
  // The parts of a split placeholder share one id, as the parts of any split do.
  const splits = new Map<string, string>()
  const splitOf = (id?: string) => (id ? (splits.get(id) ?? splits.set(id, randomUUID()).get(id)!) : null)
  await client.query(
    `insert into ekakeibo.transactions (owner_id, account_id, category_id, date, description, amount, is_note, split_id)
     select $1, r.* from unnest($2::uuid[], $3::uuid[], $4::date[], $5::text[], $6::numeric[], $7::boolean[], $8::uuid[]) as r`,
    [
      owner,
      transactions.map((t) => accounts.get(t.accountId)),
      // A few have no category yet, as after a real month. A placeholder keeps what was entered.
      transactions.map((t, i) => (i % 97 === 0 && !t.isNote ? null : categories.get(t.categoryId!))),
      transactions.map((t) => t.date),
      transactions.map((t) => t.description),
      transactions.map((t) => t.money.amount),
      transactions.map((t) => t.isNote),
      transactions.map((t) => splitOf(t.splitId)),
    ],
  )
  looseEntries.sort((a, b) => a.date.localeCompare(b.date))
  await client.query(
    `insert into ekakeibo.loose_entries (owner_id, category_id, date, description, amount, currency, note)
     select $1, r.* from unnest($2::uuid[], $3::date[], $4::text[], $5::numeric[], $6::text[], $7::text[]) as r`,
    [
      owner,
      looseEntries.map((entry) => categories.get(entry.item!)),
      looseEntries.map((entry) => entry.date),
      looseEntries.map((entry) => entry.description),
      looseEntries.map((entry) => entry.money.amount),
      looseEntries.map((entry) => entry.money.currency),
      looseEntries.map((entry) => entry.note),
    ],
  )
  const { rows: projects } = await client.query<{ id: string }>(
    `insert into ekakeibo.projects (owner_id, name, currency, other_currency, budget)
     values ($1, 'Family house repair', 'CAD', 'PHP', 30000), ($1, 'Garden shed', 'CAD', 'USD', null) returning id`,
    [owner],
  )
  const costs = [
    ['Roof tiles', '8650.00', true],
    ['Carpenter, first part', '9200.00', true],
    ['Tools', '31.40', false],
    ['Paint', '1875.50', true],
    ['Tickets to see the work', '148.00', false],
    ['Windows', '6420.00', true],
    ['Tiles returned', '-520.00', true],
  ] as const
  const entries = Array.from({ length: 140 }, (_, i) => {
    const [description, amount, isOther] = costs[i % costs.length]!
    const date = `${addMonths(today.slice(0, 7), -1 - Math.floor((139 - i) / 7))}-${String((i % 7) * 4 + 1).padStart(2, '0')}`
    // 40.10 and up to 43.09, a little different every time.
    const rate = fromMinorUnits(BigInt(4010 + ((i * 37) % 300)), 2)
    return { description, amount, isOther, date, rate }
  })
  await client.query(
    `insert into ekakeibo.project_entries
       (owner_id, project_id, date, description, amount, in_other, rate, rate_date)
     select $1, $2, r.* from unnest($3::date[], $4::text[], $5::numeric[], $6::boolean[], $7::numeric[], $3::date[]) as r`,
    [
      owner,
      projects[0]!.id,
      entries.map((entry) => entry.date),
      entries.map((entry) => entry.description),
      entries.map((entry) => entry.amount),
      entries.map((entry) => entry.isOther),
      entries.map((entry) => entry.rate),
    ],
  )
  return {
    transactions: transactions.length,
    // Payments that are placeholders, each counted once, whatever the number of its parts.
    notes: new Set(transactions.filter((t) => t.isNote).map((t) => t.splitId ?? t.id)).size,
    looseEntries: looseEntries.length,
    entries: entries.length,
  }
}
