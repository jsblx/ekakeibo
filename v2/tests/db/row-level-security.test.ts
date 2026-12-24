import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { createDatabase, UnsafeDatabaseRole } from '../../server/database.ts'
import { createTestApp, join, type TestApp, type Visitor } from './test-app.ts'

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

const TABLES = ['people', 'groups', 'group_members', 'invitations', 'accounts', 'account_shares']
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
  })

  test.each([
    `insert into ekakeibo.group_members (group_id, person_id, role) select id, ekakeibo.current_person(), 'member' from ekakeibo.groups`,
    `update ekakeibo.group_members set role = 'manager'`,
    'update ekakeibo.accounts set owner_id = ekakeibo.current_person()',
    `update ekakeibo.accounts set currency = 'USD'`,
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
