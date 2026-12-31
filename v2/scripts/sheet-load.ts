import type { Pool, PoolClient } from 'pg'
import { addAmounts, signOf, subtract } from '../app/data/money.ts'
import type { LoadPlan, Tab } from './sheet-load-plan.ts'
import type { Snapshot } from './sheet-snapshot.ts'

/**
 * Writes a load plan into the database and checks it there, all in one transaction: it commits only
 * when what is read back equals the plan. `pool` connects as the owner of the tables.
 */

/** The load cannot start. The message is for the owner, as it is. */
export class LoadRefused extends Error {}

export interface LoadResult {
  /** True when everything matched and the load was committed. Otherwise nothing was written. */
  committed: boolean
  /** The comparison, line by line. */
  lines: string[]
}

export async function writeLoad(
  pool: Pool,
  snapshot: Snapshot,
  plan: LoadPlan,
  { as, intoExisting }: { as: string; intoExisting: boolean },
): Promise<LoadResult> {
  const client = await pool.connect()
  try {
    await client.query('begin')
    const lines = await loadAndCheck(client, snapshot, plan, as, intoExisting)
    const committed = lines.every((line) => line.endsWith(': match'))
    await client.query(committed ? 'commit' : 'rollback')
    return { committed, lines }
  } catch (error) {
    await client.query('rollback').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

async function loadAndCheck(client: PoolClient, snapshot: Snapshot, plan: LoadPlan, as: string, intoExisting: boolean): Promise<string[]> {
  // The people: the one who runs it, and whoever the settings give an account to.
  const people = new Map<string, string>()
  for (const email of new Set([as, ...plan.accounts.flatMap(({ owner }) => owner ?? [])])) {
    const { rows } = await client.query<{ id: string }>('select id from ekakeibo.people where email = $1', [email])
    if (!rows[0]) {
      throw new LoadRefused(
        email === as
          ? `Nobody with the address ${email} is in the database. Sign in to v2 once with it, then run the load again.`
          : `The settings give an account to ${email}, but nobody with that address is in the database. That person signs in to v2 once first.`,
      )
    }
    people.set(email, rows[0].id)
  }
  const me = people.get(as)!

  const { rows: held } = await client.query('select 1 from ekakeibo.transactions limit 1')
  if (held.length && !intoExisting) {
    throw new LoadRefused('The database already holds transactions. To load beside them, add --into-existing.')
  }

  // Accounts. Always new ones, also beside an account of the same name.
  const accounts = new Map<string, { id: string; owner: string }>()
  for (const { name, currency, openingBalance, owner } of plan.accounts) {
    const ownerId = owner ? people.get(owner)! : me
    const { rows } = await client.query<{ id: string }>(
      `insert into ekakeibo.accounts (owner_id, name, currency, opening_balance, created_at)
       values ($1, $2, $3, $4, clock_timestamp()) returning id`,
      [ownerId, name, currency, openingBalance],
    )
    accounts.set(name, { id: rows[0]!.id, owner: ownerId })
  }

  // Categories. A category belongs to one person, and a transaction takes those of the account's owner:
  // so the person who runs it gets all, and another owner the ones that their rows use. A code that the
  // person already has is used as it is.
  const categories = new Map<string, Map<string, string>>()
  for (const owner of new Set([me, ...[...accounts.values()].map((account) => account.owner)])) {
    const used = new Set(plan.transactions.filter(({ account }) => accounts.get(account)!.owner === owner).map(({ code }) => code))
    const wanted = plan.categories.filter(({ code }) => owner === me || used.has(code))
    await client.query(
      `insert into ekakeibo.categories (owner_id, code, item, category, kind)
       select $1, r.code, r.item, r.category, r.kind
       from unnest($2::text[], $3::text[], $4::text[], $5::text[]) with ordinality as r (code, item, category, kind, n)
       order by r.n
       on conflict (owner_id, lower(code)) do nothing`,
      [owner, wanted.map((c) => c.code), wanted.map((c) => c.item), wanted.map((c) => c.category), wanted.map((c) => c.kind)],
    )
    const { rows } = await client.query<{ id: string; code: string }>(
      'select id, lower(code) as code from ekakeibo.categories where owner_id = $1 and lower(code) = any ($2)',
      [owner, wanted.map(({ code }) => code.toLowerCase())],
    )
    categories.set(owner, new Map(rows.map(({ id, code }) => [code, id])))
  }
  const categoryOf = (owner: string, code: string | null) => (code ? (categories.get(owner)!.get(code.toLowerCase()) ?? null) : null)

  // Budgets: the current figure. The database keeps the month of it by itself. One that is there
  // already takes the figure of the sheet.
  await client.query(
    `insert into ekakeibo.budgets (owner_id, category_id, currency, amount, period)
     select $1, r.category_id, r.currency, r.amount, r.period
     from unnest($2::uuid[], $3::text[], $4::numeric[], $5::text[]) with ordinality as r (category_id, currency, amount, period, n)
     order by r.n
     on conflict (category_id, currency) do update set amount = excluded.amount, period = excluded.period`,
    [
      me,
      plan.budgets.map(({ code }) => categoryOf(me, code)),
      plan.budgets.map(({ currency }) => currency),
      plan.budgets.map(({ amount }) => amount),
      plan.budgets.map(({ period }) => period),
    ],
  )

  // Transactions, in the order of the sheet, which so becomes the order within a day.
  await client.query(
    `insert into ekakeibo.transactions (owner_id, account_id, category_id, date, description, amount)
     select r.owner_id, r.account_id, r.category_id, r.date, r.description, r.amount
     from unnest($1::uuid[], $2::uuid[], $3::uuid[], $4::date[], $5::text[], $6::numeric[])
       with ordinality as r (owner_id, account_id, category_id, date, description, amount, n)
     order by r.n`,
    [
      plan.transactions.map(({ account }) => accounts.get(account)!.owner),
      plan.transactions.map(({ account }) => accounts.get(account)!.id),
      plan.transactions.map(({ account, code }) => categoryOf(accounts.get(account)!.owner, code)),
      plan.transactions.map(({ date }) => date),
      plan.transactions.map(({ description }) => description),
      plan.transactions.map(({ amount }) => amount),
    ],
  )

  // Notes, as entries without an account.
  const { rows: notes } = await client.query<{ id: string }>(
    `insert into ekakeibo.loose_entries (owner_id, category_id, date, description, amount, currency)
     select $1, r.category_id, r.date, r.description, r.amount, r.currency
     from unnest($2::uuid[], $3::date[], $4::text[], $5::numeric[], $6::text[])
       with ordinality as r (category_id, date, description, amount, currency, n)
     order by r.n
     returning id`,
    [
      me,
      plan.notes.map(({ code }) => categoryOf(me, code)),
      plan.notes.map(({ date }) => date),
      plan.notes.map(({ description }) => description),
      plan.notes.map(({ amount }) => amount),
      plan.notes.map(({ currency }) => currency),
    ],
  )

  // The check: read back and compare with the plan.
  const lines: string[] = []
  const verdict = (same: boolean) => (same ? 'match' : 'differ')
  const ids = [...accounts.values()].map(({ id }) => id)
  const countOf = async (text: string, values: unknown[]) => (await client.query<{ n: number }>(text, values)).rows[0]!.n

  const tabs: [Tab, number, number, number][] = [
    [
      'Itemization',
      snapshot.itemization.length,
      plan.transactions.length,
      await countOf('select count(*)::int as n from ekakeibo.transactions where account_id = any ($1)', [ids]),
    ],
    [
      'Categories',
      snapshot.categories.length,
      plan.categories.length,
      await countOf('select count(*)::int as n from ekakeibo.categories where owner_id = $1 and lower(code) = any ($2)', [
        me,
        plan.categories.map(({ code }) => code.toLowerCase()),
      ]),
    ],
    [
      'BudgetItemized',
      snapshot.budgets.length,
      plan.budgets.length,
      await countOf(
        `select count(*)::int as n from ekakeibo.budgets b
         join unnest($2::uuid[], $3::text[], $4::numeric[], $5::text[]) as r (category_id, currency, amount, period)
           on b.category_id = r.category_id and b.currency = r.currency and b.amount = r.amount and b.period = r.period
         where b.owner_id = $1`,
        [
          me,
          plan.budgets.map(({ code }) => categoryOf(me, code)),
          plan.budgets.map(({ currency }) => currency),
          plan.budgets.map(({ amount }) => amount),
          plan.budgets.map(({ period }) => period),
        ],
      ),
    ],
    [
      'Notes',
      snapshot.notes.length,
      plan.notes.length,
      await countOf('select count(*)::int as n from ekakeibo.loose_entries where id = any ($1)', [notes.map(({ id }) => id)]),
    ],
  ]
  for (const [tab, read, loaded, inDatabase] of tabs) {
    const unplaced = plan.unplaced.filter((row) => row.tab === tab).length
    lines.push(
      `Rows of ${tab}: read ${read}, loaded ${loaded}, cannot place ${unplaced}, in the database ${inDatabase}: ` +
        verdict(read === loaded + unplaced && loaded === inDatabase),
    )
  }

  const same = (a: string | undefined, b: string | undefined) => a !== undefined && b !== undefined && signOf(subtract(a, b)) === 0
  const shown = (amount: string | undefined) => amount ?? 'nothing'

  const { rows: balances } = await client.query<{ name: string; owner: string; opening: string }>(
    `select a.name, p.email as owner, a.opening_balance::text as opening
     from ekakeibo.accounts a join ekakeibo.people p on p.id = a.owner_id where a.id = any ($1)`,
    [ids],
  )
  const { rows: sums } = await client.query<{ name: string; month: string; total: string }>(
    `select a.name, to_char(t.date, 'YYYY-MM') as month, sum(t.amount)::text as total
     from ekakeibo.transactions t join ekakeibo.accounts a on a.id = t.account_id
     where a.id = any ($1) group by a.name, 2`,
    [ids],
  )
  const perMonth = new Map<string, { snapshot?: string; database?: string }>()
  for (const { account, date, amount } of plan.transactions) {
    const key = `${account}\n${date.slice(0, 7)}`
    const entry = perMonth.get(key) ?? perMonth.set(key, {}).get(key)!
    entry.snapshot = addAmounts(entry.snapshot ?? '0', amount)
  }
  for (const { name, month, total } of sums) {
    const key = `${name}\n${month}`
    ;(perMonth.get(key) ?? perMonth.set(key, {}).get(key)!).database = total
  }

  for (const { name, openingBalance, owner } of plan.accounts) {
    const inDatabase = balances.find((row) => row.name === name)
    lines.push(
      `Account ${name}: owner ${owner ?? as}, in the database ${inDatabase?.owner ?? 'nobody'}; ` +
        `opening balance ${openingBalance}, in the database ${shown(inDatabase?.opening)}: ` +
        verdict(inDatabase?.owner === (owner ?? as) && same(openingBalance, inDatabase.opening)),
    )
    const planned = plan.transactions.filter(({ account }) => account === name).map(({ amount }) => amount)
    const total = addAmounts(...planned)
    const months = sums.filter((row) => row.name === name).map((row) => row.total)
    const databaseTotal = months.length ? addAmounts(...months) : undefined
    lines.push(`Total of ${name}: snapshot ${total}, database ${shown(databaseTotal)}: ${verdict(same(total, databaseTotal))}`)
  }
  for (const [key, { snapshot: planned, database }] of [...perMonth].sort(([a], [b]) => a.localeCompare(b))) {
    const [name, month] = key.split('\n')
    lines.push(`Total of ${name} in ${month}: snapshot ${shown(planned)}, database ${shown(database)}: ${verdict(same(planned, database))}`)
  }
  return lines
}

/** What a load prints: what was left out or altered, the comparison, and whether it was kept. */
export function loadText(plan: LoadPlan, { committed, lines }: LoadResult): string {
  const text: string[] = []
  text.push(`Rows that load altered: ${plan.altered.length}`)
  for (const { tab, row, what, before, after } of plan.altered) {
    text.push(`  ${tab} row ${row}: ${what} "${before}" becomes ${after === null ? 'none (the code is not in Categories)' : after}`)
  }
  text.push('', `Rows that cannot be placed and are left out: ${plan.unplaced.length}`)
  for (const { tab, row, reason } of plan.unplaced) text.push(`  ${tab} row ${row}: ${reason}`)
  text.push('', 'The check: the snapshot against what the database holds', ...lines.map((line) => `  ${line}`))
  text.push(
    '',
    'Not carried over: past budget history (only the current figure of each budget loads) and the formulas of the sheet (only stored values are read).',
    committed
      ? 'Everything matches. The load is written.'
      : 'Something differs. The load was undone: nothing was written.',
  )
  return text.join('\n')
}
