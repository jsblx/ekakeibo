import { afterEach, beforeEach, expect, test } from 'vitest'
import type { AccountDetails } from '../../app/data/sharing-types.ts'
import { addMadeUpBooks, fillEmptyDatabase, MEMBER, OWNER } from '../../scripts/made-up-books.ts'
import { allowLocalPeople } from '../../scripts/prepare-database.ts'
import { createTestApp, randomAddress, Visitor, type TestApp } from './test-app.ts'

// What "pnpm phone" does to the local database, which may hold what somebody typed in.

const TODAY = '2030-03-15'

let t: TestApp
beforeEach(async () => {
  t = await createTestApp()
})
afterEach(() => t?.drop())

/** Every row of every table of the app. */
async function everything() {
  const { rows: tables } = await t.owner.query<{ name: string }>(
    `select format('%I.%I', schemaname, tablename) as name from pg_tables where schemaname = 'ekakeibo' order by 1`,
  )
  const content: Record<string, string[]> = {}
  for (const { name } of tables) {
    const { rows } = await t.owner.query<{ row: string }>(`select r::text as row from ${name} r order by 1`)
    content[name] = rows.map(({ row }) => row)
  }
  return content
}

test('a new database gets the made-up records, once', async () => {
  await allowLocalPeople(t.owner)
  expect((await fillEmptyDatabase(t.owner, { today: TODAY }))?.transactions).toBeGreaterThan(5000)

  const alex = new Visitor(t.app)
  await alex.signIn(OWNER, { headers: { 'X-Forwarded-For': randomAddress() } })
  // The owner's own five. The sample's joint account of somebody else is not made one of theirs.
  const accounts = await alex.get<AccountDetails[]>('accounts')
  expect(accounts).toHaveLength(5)
  expect(accounts.map(({ name }) => name)).not.toContain('Joint Household')

  const before = await everything()
  expect(await fillEmptyDatabase(t.owner, { today: '2030-03-16' })).toBeUndefined()
  expect(await everything()).toEqual(before)
})

test('two starts at the same time fill it once', async () => {
  const results = await Promise.all([1, 2].map(() => fillEmptyDatabase(t.owner, { today: TODAY })))
  expect(results.filter(Boolean)).toHaveLength(1)
})

test.each([
  ['an account', `insert into ekakeibo.accounts (owner_id, name, currency) values ($1, 'Mine', 'CAD')`],
  [
    'a category',
    `insert into ekakeibo.categories (owner_id, code, item, category, kind) values ($1, 'Outflow:Food', 'Food', 'Living', 'spending')`,
  ],
  ['a project', `insert into ekakeibo.projects (owner_id, name, currency, other_currency) values ($1, 'Mine', 'CAD', 'PHP')`],
  [
    'an entry in no account',
    `insert into ekakeibo.loose_entries (owner_id, date, description, amount, currency) values ($1, '2030-01-01', 'Mine', 1, 'CAD')`,
  ],
  [
    'a group',
    `with made as (insert into ekakeibo.groups (name) values ('Ours') returning id)
     insert into ekakeibo.group_members (group_id, person_id, role) select id, $1, 'manager' from made`,
  ],
  [
    'a budget of an earlier month',
    `insert into ekakeibo.budget_months (budget_id, month, owner_id, category_id, kind, currency, amount, period) values (gen_random_uuid(), '2030-01-01', $1, gen_random_uuid(), 'spending', 'CAD', 1, 'monthly')`,
  ],
  ['a dismissed suggestion', `insert into ekakeibo.dismissed_suggestions (owner_id, kind, key) values ($1, 'rule', 'x')`],
])('nothing changes if anybody has only %s', async (_, insert) => {
  const somebody = await t.person('somebody')
  await t.owner.query(insert, [somebody.id])
  const before = await everything()
  expect(await fillEmptyDatabase(t.owner, { today: TODAY })).toBeUndefined()
  expect(await everything()).toEqual(before)
})

test('who may sign in stays as somebody set it', async () => {
  await t.person('somebody')
  const allowed = async () => (await everything())['ekakeibo.allowed_emails']
  const before = await allowed()
  expect(await fillEmptyDatabase(t.owner, { today: TODAY })).toBeDefined()
  expect(await allowed()).toEqual(before)
})

test('"pnpm db:seed" still puts its two people on the list', async () => {
  await addMadeUpBooks(t.owner, { today: TODAY })
  const { rows } = await t.owner.query<{ email: string }>('select email from ekakeibo.allowed_emails order by 1')
  expect(rows.map(({ email }) => email)).toEqual([OWNER, MEMBER])
})
