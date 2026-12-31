import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createDatabase, UnsafeDatabaseRole } from '../../server/database.ts'
import { addOldNote, createTestApp, join, type TestApp, type Visitor } from './test-app.ts'

// SECURITY TESTS. They must pass before a merge; never skip or loosen one.
//
// The rules in the database on their own: queries without any condition, as if the server had
// forgotten its checks, with the login role of the server.

let t: TestApp
let owner: Visitor
let shared: Visitor
let member: Visitor
let stranger: Visitor
let group: string
let sharedAccount: string
let privateAccount: string
let category: string
let project: string

beforeAll(async () => {
  t = await createTestApp()
  owner = await t.person('owner')
  shared = await t.person('shared')
  member = await t.person('member')
  stranger = await t.person('stranger')
  group = await owner.make('POST', 'groups', { name: 'Household' })
  await join(owner, group, shared)
  await join(owner, group, member)
  sharedAccount = await owner.make('POST', 'accounts', { name: 'Shared', currency: 'CAD' })
  privateAccount = await owner.make('POST', 'accounts', { name: 'Private', currency: 'CAD' })
  await owner.make('PUT', `accounts/${sharedAccount}/shares/${group}/${shared.id}`)
  await owner.make('POST', `groups/${group}/invitations`, { email: 'someone@example.com' })

  category = await owner.make('POST', 'categories', {
    code: 'Outflow:Groceries',
    item: 'Groceries',
    category: 'Food',
    kind: 'spending',
  })
  const record = { categoryId: category, date: '2030-06-10', description: 'Corner grocery', amount: '-12.50' }
  for (const accountId of [sharedAccount, privateAccount]) {
    await owner.make('POST', 'transactions', { ...record, accountId })
    await addOldNote(t.owner, { ...record, accountId, currency: 'CAD' })
  }
  await owner.make('POST', 'loose-entries', { ...record, currency: 'CAD' })
  // One more entry and a split payment, with a note on the payment and one on a part.
  await owner.make('POST', 'loose-entries', { ...record, currency: 'CAD', note: 'Until Friday' })
  await owner.make('POST', 'transactions', {
    ...record,
    accountId: privateAccount,
    note: 'For the party',
    parts: [
      { amount: '-12.00', categoryId: category, note: 'Lemonade' },
      { amount: '-0.50', categoryId: null },
    ],
  })
  await owner.make('POST', 'budgets', { categoryId: category, currency: 'CAD', amount: '100', period: 'monthly' })
  await owner.make('PUT', 'favourites/budgets', { favourites: [{ categoryId: category, currency: 'CAD' }] })
  project = await owner.make('POST', 'projects', { name: 'House', currency: 'CAD', otherCurrency: 'PHP' })
  await owner.make('POST', `projects/${project}/entries`, {
    date: '2030-06-10',
    description: 'Roof tiles',
    amount: '10.00',
    rate: '41.25',
    rateDate: '2030-06-10',
  })
  await owner.make('POST', 'category-rules', { words: 'lantern', categoryId: category })
  await owner.make('POST', 'rule-suggestions/dismiss', { words: 'corner grocery', categoryId: category })
  await owner.make('POST', 'imports', {
    id: randomUUID(),
    accountId: privateAccount,
    fileName: 'statement.csv',
    rows: [{ date: '2030-06-11', description: 'Lantern shop', amount: '-31.00', categoryId: null }],
  })
})
afterAll(() => t?.drop())

/** Runs a query as the server does, then undoes it. Null is a signed-out visitor. */
async function run(visitor: Visitor | null, text: string, values: unknown[] = []) {
  const client = await t.serverPool.connect()
  try {
    await client.query('begin')
    if (visitor) await client.query(`select set_config('ekakeibo.person_id', $1, true)`, [visitor.id])
    return await client.query<Record<string, unknown>>(text, values)
  } finally {
    await client.query('rollback')
    client.release()
  }
}

const BOOKS = ['categories', 'transactions', 'budgets', 'notes', 'loose_entries', 'favourites', 'projects', 'project_entries', 'imports', 'category_rules']
// Apart from the books: the server may add to it and read it, and nothing else.
const DISMISSED = 'dismissed_suggestions'
// Which changes are saved already: each person's own.
const SAVED = 'saved_requests'
// Written by triggers. The server may read it, and nothing else.
const KEPT = 'budget_months'
const TABLES = ['people', 'groups', 'group_members', 'invitations', 'accounts', 'account_shares', ...BOOKS, DISMISSED, KEPT, SAVED]
const INTERNAL = ['allowed_emails', 'sessions', 'sign_in_log', 'rate_limits']

test('every table has row level security, and is known here', async () => {
  const { rows } = await t.owner.query<{ name: string; secured: boolean }>(
    `select relname as name, relrowsecurity as secured from pg_class
     where relnamespace = 'ekakeibo'::regnamespace and relkind in ('r', 'p', 'v', 'm', 'f')`,
  )
  expect(rows.filter((row) => !row.secured)).toEqual([])
  expect(rows.map((row) => row.name).sort()).toEqual([...TABLES, ...INTERNAL].sort())
})

test('the functions can be called by nobody but the server', async () => {
  const { rows } = await t.owner.query(
    `select p.proname from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
     where p.pronamespace = 'ekakeibo'::regnamespace and a.grantee = 0`,
  )
  expect(rows).toEqual([])
})

describe('reading without any condition', () => {
  test.each(TABLES)('a signed-out visitor gets nothing from %s', async (table) => {
    expect((await run(null, `select * from ekakeibo.${table}`)).rows).toEqual([])
  })

  test.each(INTERNAL)('the server cannot read %s at all', async (table) => {
    await expect(run(owner, `select * from ekakeibo.${table}`)).rejects.toThrow('permission denied')
  })

  test.each(TABLES.filter((table) => table !== 'people'))('a stranger gets nothing from %s', async (table) => {
    expect((await run(stranger, `select * from ekakeibo.${table}`)).rows).toEqual([])
  })

  test.each(BOOKS)('the owner has something in %s, and a member without the share gets nothing', async (table) => {
    expect((await run(owner, `select * from ekakeibo.${table}`)).rows).not.toEqual([])
    expect((await run(member, `select * from ekakeibo.${table}`)).rows).toEqual([])
  })

  test('what somebody said no to is for them alone', async () => {
    expect((await run(owner, `select * from ekakeibo.${DISMISSED}`)).rows).toHaveLength(1)
    for (const visitor of [shared, member]) {
      expect((await run(visitor, `select * from ekakeibo.${DISMISSED}`)).rows).toEqual([])
      await expect(
        run(visitor, `insert into ekakeibo.${DISMISSED} (owner_id, kind, key) values ($1, 'rule', 'x')`, [owner.id]),
      ).rejects.toThrow('row-level security')
    }
  })

  test('which changes a person has saved is for them alone', async () => {
    const theirs = `insert into ekakeibo.${SAVED} (person_id, key, wanted) values ($1, gen_random_uuid(), '{"note": "Mine"}')`
    for (const visitor of [shared, member, stranger]) {
      await expect(run(visitor, theirs, [owner.id])).rejects.toThrow('row-level security')
    }
    await t.owner.query(theirs, [owner.id])
    expect((await run(owner, `select * from ekakeibo.${SAVED}`)).rows).toHaveLength(1)
    for (const visitor of [null, shared, member, stranger]) {
      expect((await run(visitor, `select * from ekakeibo.${SAVED}`)).rows).toEqual([])
      expect((await run(visitor, `delete from ekakeibo.${SAVED}`)).rowCount).toBe(0)
    }
    // What a try asked for is as personal as the payment, and is never changed afterwards.
    await expect(run(owner, `update ekakeibo.${SAVED} set wanted = null`)).rejects.toThrow('permission denied')
    await t.owner.query(`delete from ekakeibo.${SAVED}`)
  })

  test('what was planned in each month is for the owner of the budget alone', async () => {
    expect((await run(owner, `select * from ekakeibo.${KEPT}`)).rows).toHaveLength(1)
    for (const visitor of [shared, member]) {
      expect((await run(visitor, `select * from ekakeibo.${KEPT}`)).rows).toEqual([])
    }
  })

  test('a member gets of the books what is on the shared account, and the names of the categories', async () => {
    for (const table of ['transactions', 'notes']) {
      const { rows } = await run(shared, `select account_id from ekakeibo.${table}`)
      expect(rows, table).toEqual([{ account_id: sharedAccount }])
    }
    expect((await run(shared, 'select id from ekakeibo.categories')).rows).toEqual([{ id: category }])
    for (const table of ['loose_entries', 'budgets', 'favourites', 'projects', 'project_entries', 'imports', 'category_rules']) {
      expect((await run(shared, `select * from ekakeibo.${table}`)).rows, table).toEqual([])
    }
  })

  test('a stranger sees only themself among the people', async () => {
    const { rows } = await run(stranger, 'select id from ekakeibo.people')
    expect(rows).toEqual([{ id: stranger.id }])
  })

  test('accounts: the owner gets both, a member the shared one, a member without the share none', async () => {
    const idsFor = async (visitor: Visitor) =>
      (await run(visitor, 'select id from ekakeibo.accounts')).rows.map((row) => row.id).sort()
    expect(await idsFor(owner)).toEqual([sharedAccount, privateAccount].sort())
    expect(await idsFor(shared)).toEqual([sharedAccount])
    expect(await idsFor(member)).toEqual([])
  })

  test('shares: a member without the share does not learn of it', async () => {
    expect((await run(shared, 'select * from ekakeibo.account_shares')).rows).toHaveLength(1)
    expect((await run(member, 'select * from ekakeibo.account_shares')).rows).toEqual([])
  })

  test('invitations: only for the manager', async () => {
    expect((await run(owner, 'select * from ekakeibo.invitations')).rows).toHaveLength(1)
    expect((await run(member, 'select * from ekakeibo.invitations')).rows).toEqual([])
  })
})

describe('changing without any condition', () => {
  const others = () => ({ shared, member, stranger })

  test.each(['shared', 'member', 'stranger'] as const)('%s changes and deletes nothing of others', async (who) => {
    const visitor = others()[who]
    for (const text of [
      `update ekakeibo.accounts set name = 'Taken'`,
      'delete from ekakeibo.accounts',
      'delete from ekakeibo.account_shares',
      `update ekakeibo.groups set name = 'Taken'`,
      'delete from ekakeibo.groups',
      'delete from ekakeibo.invitations',
      `update ekakeibo.categories set item = 'Taken'`,
      `update ekakeibo.transactions set description = 'Taken'`,
      'update ekakeibo.transactions set transfer_id = gen_random_uuid()',
      'update ekakeibo.transactions set split_id = gen_random_uuid()',
      'update ekakeibo.transactions set is_note = true',
      'update ekakeibo.transactions set splits_to_adjust = true',
      'update ekakeibo.transactions set category_id = null',
      `update ekakeibo.transactions set note = 'Taken', note_author_id = ekakeibo.current_person()`,
      'update ekakeibo.transactions set part_note = null, part_note_author_id = null',
      `update ekakeibo.loose_entries set description = 'Taken'`,
      'update ekakeibo.budgets set amount = 1',
      `update ekakeibo.projects set name = 'Taken'`,
      'update ekakeibo.project_entries set amount = 1',
      `update ekakeibo.category_rules set words = 'Taken'`,
      ...BOOKS.map((table) => `delete from ekakeibo.${table}`),
    ]) {
      expect((await run(visitor, text)).rowCount, text).toBe(0)
    }
    // Leaving is the one thing left.
    expect((await run(visitor, 'delete from ekakeibo.group_members')).rowCount).toBe(who === 'stranger' ? 0 : 1)
    expect((await run(visitor, `update ekakeibo.people set display_name = 'Taken'`)).rowCount).toBe(1)
  })

  test('nobody can add an account, a share or an invitation in the name of another', async () => {
    for (const [text, values] of [
      [`insert into ekakeibo.accounts (owner_id, name, currency) values ($1, 'X', 'CAD')`, [owner.id]],
      [
        'insert into ekakeibo.account_shares (account_id, owner_id, group_id, person_id) values ($1, $2, $3, $4)',
        [privateAccount, owner.id, group, member.id],
      ],
      [
        `insert into ekakeibo.invitations (group_id, email, invited_by) values ($1, 'x@example.com', $2)`,
        [group, member.id],
      ],
      [
        `insert into ekakeibo.categories (owner_id, code, item, category, kind) values ($1, 'X', 'X', 'X', 'income')`,
        [owner.id],
      ],
      [
        `insert into ekakeibo.transactions (owner_id, account_id, date, description, amount)
         values ($1, $2, '2030-01-01', 'X', 1)`,
        [owner.id, sharedAccount],
      ],
      [
        `insert into ekakeibo.budgets (owner_id, category_id, currency, amount, period) values ($1, $2, 'PHP', 1, 'monthly')`,
        [owner.id, category],
      ],
      // In the name of the owner, and on an account that is not shared with this member.
      ...[owner.id, member.id].map((author): [string, unknown[]] => [
        `insert into ekakeibo.notes (author_id, owner_id, account_id, date, description, amount, currency)
         values ($1, $2, $3, '2030-01-01', 'X', 1, 'CAD')`,
        [author, owner.id, sharedAccount],
      ]),
      [
        `insert into ekakeibo.loose_entries (owner_id, date, description, amount, currency) values ($1, '2030-01-01', 'X', 1, 'CAD')`,
        [owner.id],
      ],
      [
        `insert into ekakeibo.favourites (person_id, list, category_id, currency, position) values ($1, 'budgets', $2, 'PHP', 1)`,
        [owner.id, category],
      ],
      [
        `insert into ekakeibo.favourites (person_id, list, category_id, currency, position) values ($1, 'budgets', $2, 'PHP', 1)`,
        [member.id, category],
      ],
      [`insert into ekakeibo.projects (owner_id, name, currency, other_currency) values ($1, 'X', 'CAD', 'PHP')`, [owner.id]],
      [
        `insert into ekakeibo.project_entries (owner_id, project_id, date, description, amount, in_other, rate, rate_date)
         values ($1, $2, '2030-01-01', 'X', 1, false, 1, '2030-01-01')`,
        [owner.id, project],
      ],
      [
        `insert into ekakeibo.imports (id, owner_id, account_id, file_name) values (gen_random_uuid(), $1, $2, 'X')`,
        [owner.id, sharedAccount],
      ],
      ['insert into ekakeibo.category_rules (owner_id, words, category_id) values ($1, $2, $3)', [owner.id, 'x', category]],
    ] as [string, unknown[]][]) {
      await expect(run(member, text, values), text).rejects.toThrow('row-level security')
    }
    // Claiming to be the owner in the row does not help: the account belongs to somebody else.
    await expect(
      run(
        member,
        'insert into ekakeibo.account_shares (account_id, owner_id, group_id, person_id) values ($1, $2, $3, $4)',
        [privateAccount, member.id, group, shared.id],
      ),
    ).rejects.toThrow('foreign key')
    for (const [text, values] of [
      [
        `insert into ekakeibo.transactions (owner_id, account_id, date, description, amount)
         values ($1, $2, '2030-01-01', 'X', 1)`,
        [member.id, sharedAccount],
      ],
      [
        `insert into ekakeibo.budgets (owner_id, category_id, currency, amount, period) values ($1, $2, 'PHP', 1, 'monthly')`,
        [member.id, category],
      ],
      [
        `insert into ekakeibo.loose_entries (owner_id, category_id, date, description, amount, currency)
         values ($1, $2, '2030-01-01', 'X', 1, 'CAD')`,
        [member.id, category],
      ],
      [
        `insert into ekakeibo.project_entries (owner_id, project_id, date, description, amount, in_other, rate, rate_date)
         values ($1, $2, '2030-01-01', 'X', 1, false, 1, '2030-01-01')`,
        [member.id, project],
      ],
      [
        `insert into ekakeibo.imports (id, owner_id, account_id, file_name) values (gen_random_uuid(), $1, $2, 'X')`,
        [member.id, sharedAccount],
      ],
      ['insert into ekakeibo.category_rules (owner_id, words, category_id) values ($1, $2, $3)', [member.id, 'x', category]],
    ] as [string, unknown[]][]) {
      await expect(run(member, text, values), text).rejects.toThrow('foreign key')
    }
  })

  test('somebody with the share can add a plain transaction in their own name, and nobody else', async () => {
    const add = (visitor: Visitor, account: string, author: string | null, inSplit = false) =>
      run(
        visitor,
        `insert into ekakeibo.transactions (owner_id, account_id, author_id, date, description, amount, split_id)
         values ($1, $2, $3, '2030-01-01', 'X', 1, $4) returning id`,
        [owner.id, account, author, inSplit ? randomUUID() : null],
      )
    expect((await add(shared, sharedAccount, shared.id)).rowCount).toBe(1)
    // Not on the other account, in the name of another or of nobody, or as a part of a split.
    await expect(add(shared, privateAccount, shared.id)).rejects.toThrow('row-level security')
    await expect(add(shared, sharedAccount, member.id)).rejects.toThrow('row-level security')
    await expect(add(shared, sharedAccount, owner.id)).rejects.toThrow('row-level security')
    await expect(add(shared, sharedAccount, null)).rejects.toThrow('row-level security')
    await expect(add(shared, sharedAccount, shared.id, true)).rejects.toThrow('row-level security')
    for (const visitor of [member, stranger]) {
      await expect(add(visitor, sharedAccount, visitor.id)).rejects.toThrow('row-level security')
    }
    // What they added they can neither change nor delete.
    const { rows } = await t.owner.query<{ id: string }>(
      `insert into ekakeibo.transactions (owner_id, account_id, author_id, date, description, amount)
       values ($1, $2, $3, '2030-01-01', 'By the member', 1) returning id`,
      [owner.id, sharedAccount, shared.id],
    )
    expect((await run(shared, `update ekakeibo.transactions set description = 'Taken' where id = $1`, [rows[0]!.id])).rowCount).toBe(0)
    expect((await run(shared, 'delete from ekakeibo.transactions where id = $1', [rows[0]!.id])).rowCount).toBe(0)
    await t.owner.query('delete from ekakeibo.transactions where id = $1', [rows[0]!.id])

    // And not after the share is deleted.
    await t.owner.query('delete from ekakeibo.account_shares where account_id = $1 and person_id = $2', [sharedAccount, shared.id])
    await expect(add(shared, sharedAccount, shared.id)).rejects.toThrow('row-level security')
    await t.owner.query(
      'insert into ekakeibo.account_shares (account_id, owner_id, group_id, person_id) values ($1, $2, $3, $4)',
      [sharedAccount, owner.id, group, shared.id],
    )
  })

  test('somebody with the share can add a plain note placeholder, and take the tag from none', async () => {
    const add = (visitor: Visitor, inSplit = false) =>
      run(
        visitor,
        `insert into ekakeibo.transactions (owner_id, account_id, author_id, date, description, amount, is_note, split_id)
         values ($1, $2, $3, '2030-01-01', 'To come', 1, true, $4) returning id`,
        [owner.id, sharedAccount, visitor.id, inSplit ? randomUUID() : null],
      )
    expect((await add(shared)).rowCount).toBe(1)
    await expect(add(shared, true)).rejects.toThrow('row-level security')
    for (const visitor of [member, stranger]) await expect(add(visitor)).rejects.toThrow('row-level security')
    const { rows } = await t.owner.query<{ id: string }>(
      `insert into ekakeibo.transactions (owner_id, account_id, author_id, date, description, amount, is_note)
       values ($1, $2, $3, '2030-01-01', 'To come', 1, true) returning id`,
      [owner.id, sharedAccount, shared.id],
    )
    const id = rows[0]!.id
    for (const visitor of [shared, member, stranger]) {
      expect((await run(visitor, 'update ekakeibo.transactions set is_note = false where id = $1', [id])).rowCount).toBe(0)
    }
    // The owner of the account can, and has the right to both columns.
    const done = await run(owner, 'update ekakeibo.transactions set is_note = false, splits_to_adjust = true where id = $1', [id])
    expect(done.rowCount).toBe(1)
    await t.owner.query('delete from ekakeibo.transactions where id = $1', [id])
  })

  test('the function for the category works only on what the person sees, and only with a category of its owner', async () => {
    const { rows: known } = await t.owner.query<{ id: string; account_id: string }>(
      'select id, account_id from ekakeibo.transactions',
    )
    const idOn = (account: string) => known.find((row) => row.account_id === account)!.id
    const set = async (visitor: Visitor | null, account: string, to: string | null) =>
      (await run(visitor, 'select ekakeibo.set_transaction_category($1, $2) as done', [idOn(account), to])).rows[0]!.done
    expect(await set(shared, sharedAccount, category)).toBe(true)
    expect(await set(shared, sharedAccount, null)).toBe(true)
    expect(await set(shared, sharedAccount, project)).toBe(false)
    expect(await set(shared, privateAccount, null)).toBe(false)
    for (const visitor of [member, stranger, null]) expect(await set(visitor, sharedAccount, null)).toBe(false)
  })

  test('the function for notes works only on what the person sees, and a member changes only their own', async () => {
    const { rows: known } = await t.owner.query<{ id: string; account_id: string; split_id: string | null }>(
      'select id, account_id, split_id from ekakeibo.transactions',
    )
    const onShared = known.find((row) => row.account_id === sharedAccount)!.id
    const part = known.find((row) => row.split_id)!.id
    const set = async (visitor: Visitor | null, id: string, note: string | null, ofPart = false) =>
      (await run(visitor, 'select ekakeibo.set_transaction_note($1, $2, $3) as done', [id, note, ofPart])).rows[0]!.done
    expect(await set(shared, onShared, 'Mine')).toBe(true)
    for (const visitor of [member, stranger, null]) expect(await set(visitor, onShared, 'Mine')).toBe(false)
    for (const visitor of [shared, member, stranger, null]) {
      for (const ofPart of [true, false]) expect(await set(visitor, part, 'Mine', ofPart)).toBe(false)
    }
    // There is no part where nothing is split.
    expect(await set(owner, onShared, 'Mine', true)).toBe(false)
    await t.owner.query(`update ekakeibo.transactions set note = 'Of the owner', note_author_id = $2 where id = $1`, [
      onShared,
      owner.id,
    ])
    for (const note of ['Mine', null]) expect(await set(shared, onShared, note)).toBe(false)
    expect(await set(owner, onShared, null)).toBe(true)
  })

  test.each([
    `insert into ekakeibo.group_members (group_id, person_id, role) select id, ekakeibo.current_person(), 'member' from ekakeibo.groups`,
    `update ekakeibo.group_members set role = 'manager'`,
    'update ekakeibo.accounts set owner_id = ekakeibo.current_person()',
    `update ekakeibo.accounts set currency = 'USD'`,
    'update ekakeibo.transactions set owner_id = ekakeibo.current_person()',
    'update ekakeibo.categories set owner_id = ekakeibo.current_person()',
    `update ekakeibo.notes set description = 'X'`,
    'update ekakeibo.loose_entries set owner_id = ekakeibo.current_person()',
    'update ekakeibo.loose_entries set seq = 1',
    `update ekakeibo.budgets set currency = 'USD'`,
    'update ekakeibo.budget_months set amount = 1',
    'delete from ekakeibo.budget_months',
    `insert into ekakeibo.budget_months (budget_id, month, owner_id, category_id, kind, currency, amount, period)
     values (gen_random_uuid(), '2020-01-01', ekakeibo.current_person(), gen_random_uuid(), 'spending', 'CAD', 1, 'monthly')`,
    'update ekakeibo.transactions set import_id = null',
    'update ekakeibo.transactions set corrected_at = now()',
    `update ekakeibo.dismissed_suggestions set key = 'X'`,
    'delete from ekakeibo.dismissed_suggestions',
    `update ekakeibo.imports set file_name = 'X'`,
    'update ekakeibo.category_rules set owner_id = ekakeibo.current_person()',
    `update ekakeibo.projects set currency = 'USD'`,
    `update ekakeibo.people set email = 'x@example.com'`,
    `insert into ekakeibo.allowed_emails (email) values ('x@example.com')`,
    'alter table ekakeibo.accounts disable row level security',
    'create table ekakeibo.mine (id int)',
  ])('the server has no right to: %s', async (text) => {
    await expect(run(owner, text)).rejects.toThrow(/permission denied|must be owner/)
  })
})

test('the person of one request is forgotten before the next', async () => {
  // One connection, so that the second request must use the one of the first.
  const token = owner.cookie.split('=')[1]!
  const seen = await t.database.asPerson(token, ({ query }) => query('select id from ekakeibo.accounts'))
  expect(seen!.result.rowCount).toBe(2)
  const clients = await Promise.all(Array.from({ length: t.serverPool.totalCount }, () => t.serverPool.connect()))
  for (const client of clients) {
    const { rows } = await client.query('select ekakeibo.current_person() as person')
    expect(rows).toEqual([{ person: null }])
    client.release()
  }
})

test('the server refuses to work as the owner of the tables', async () => {
  const database = createDatabase(t.owner)
  await expect(database.check()).rejects.toThrow(UnsafeDatabaseRole)
  await expect(database.asPerson('any', () => Promise.resolve())).rejects.toThrow(UnsafeDatabaseRole)
  await expect(t.database.check()).resolves.toBeUndefined()
})
