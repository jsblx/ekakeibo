import { randomBytes } from 'node:crypto'
import type { Pool } from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { settings } from '../../scripts/local-settings.ts'
import { createProductionRoles, type RoleSettings } from '../../scripts/production-roles.ts'
import { createDatabase, createPool, UnsafeDatabaseRole } from '../../server/database.ts'
import { migrate } from '../../server/migrate.ts'

// SECURITY TESTS. They must pass before a merge; never skip or loosen one.
//
// The roles of production, made by scripts/production-roles.ts as a managed PostgreSQL allows it:
// by an admin who may create roles and databases and is no superuser. Roles belong to the whole
// PostgreSQL server, so the ones made here have names of their own and are removed afterwards.

const tag = randomBytes(6).toString('hex')
const adminRole = `ekakeibo_test_admin_${tag}`
const database = `ekakeibo_test_${tag}`
const roles: RoleSettings = {
  ownerRole: `ekakeibo_test_owner_${tag}`,
  ownerPassword: `owner-${tag}`,
  serverRole: `ekakeibo_test_app_${tag}`,
  serverPassword: `app-${tag}`,
}

const base = process.env.TEST_DATABASE_URL ?? settings.databaseUrl
function urlAs(role: string, password: string, name = database) {
  const url = new URL(base)
  url.username = role
  url.password = password
  url.pathname = `/${name}`
  return url.href
}

let superuser: Pool
let admin: Pool
let owner: Pool
let server: Pool
let alex: string
let sam: string

beforeAll(async () => {
  superuser = createPool(base)
  await superuser.query(`create role ${adminRole} login createrole createdb password 'admin-${tag}'`)
  // In production the admin makes ekakeibo_server with the script and so may grant it. Here the
  // role is shared with every other test database of this PostgreSQL, and usually exists already.
  await superuser.query(`
    do $$
    begin
      create role ekakeibo_server nologin;
    exception
      when duplicate_object or unique_violation then null;
    end
    $$`)
  await superuser.query(`grant ekakeibo_server to ${adminRole} with admin true, inherit false, set false`)
  const start = createPool(urlAs(adminRole, `admin-${tag}`, new URL(base).pathname.slice(1)))
  await start.query(`create database ${database}`)
  await start.end()
  admin = createPool(urlAs(adminRole, `admin-${tag}`))
  await createProductionRoles(admin, roles)
  owner = createPool(urlAs(roles.ownerRole, roles.ownerPassword))
  server = createPool(urlAs(roles.serverRole, roles.serverPassword))

  expect(await migrate(owner)).not.toEqual([])
  const person = async (email: string) => {
    const { rows } = await owner.query<{ id: string }>(
      'insert into ekakeibo.people (email, display_name) values ($1, $1) returning id',
      [email],
    )
    await owner.query(`insert into ekakeibo.accounts (owner_id, name, currency) values ($1, 'Chequing', 'CAD')`, [
      rows[0]!.id,
    ])
    return rows[0]!.id
  }
  alex = await person('alex@example.com')
  sam = await person('sam@example.com')
})

afterAll(async () => {
  await Promise.all([admin, owner, server].map((pool) => pool?.end()))
  await superuser.query(`drop database if exists ${database}`)
  for (const role of [roles.serverRole, roles.ownerRole, adminRole]) {
    await superuser.query(`drop role if exists ${role}`)
  }
  await superuser.end()
})

/** Runs a query as the server does, then undoes it. Null is a signed-out visitor. */
async function run(person: string | null, text: string, values: unknown[] = []) {
  const client = await server.connect()
  try {
    await client.query('begin')
    if (person) await client.query(`select set_config('ekakeibo.person_id', $1, true)`, [person])
    return await client.query<Record<string, unknown>>(text, values)
  } finally {
    await client.query('rollback')
    client.release()
  }
}

test('none of the three roles is a superuser or goes around row level security by itself', async () => {
  const { rows } = await superuser.query(
    'select rolname from pg_roles where rolname = any($1) and (rolsuper or rolbypassrls)',
    [[adminRole, roles.ownerRole, roles.serverRole]],
  )
  expect(rows).toEqual([])
})

test('running the script again changes nothing, and a new password replaces the old one', async () => {
  await createProductionRoles(admin, roles)
  expect(await migrate(owner)).toEqual([])
  expect((await run(alex, 'select name from ekakeibo.accounts')).rows).toEqual([{ name: 'Chequing' }])

  const changed = { ...roles, serverPassword: `new-${tag}` }
  await createProductionRoles(admin, changed)
  const withNew = createPool(urlAs(roles.serverRole, changed.serverPassword))
  expect((await withNew.query('select 1 as one')).rows).toEqual([{ one: 1 }])
  await withNew.end()
  await createProductionRoles(admin, roles)
})

test('the server role is only a member of ekakeibo_server and owns nothing', async () => {
  const { rows } = await superuser.query<{ member_of: string }>(
    `select r.rolname as member_of from pg_auth_members m join pg_roles r on r.oid = m.roleid
     where m.member = $1::regrole`,
    [roles.serverRole],
  )
  expect(rows).toEqual([{ member_of: 'ekakeibo_server' }])
  const owned = await owner.query(
    `select relname from pg_class where relowner = $1::regrole
     union all select nspname from pg_namespace where nspowner = $1::regrole`,
    [roles.serverRole],
  )
  expect(owned.rows).toEqual([])
})

test('the server starts as the server role and refuses the owner role', async () => {
  await expect(createDatabase(server).check()).resolves.toBeUndefined()
  await expect(createDatabase(owner).check()).rejects.toThrow(UnsafeDatabaseRole)
})

test('the server role reads only through row level security', async () => {
  expect((await run(null, 'select * from ekakeibo.accounts')).rows).toEqual([])
  expect((await run(alex, 'select owner_id from ekakeibo.accounts')).rows).toEqual([{ owner_id: alex }])
  expect((await run(sam, 'select owner_id from ekakeibo.accounts')).rows).toEqual([{ owner_id: sam }])
  await expect(run(alex, 'select * from ekakeibo.sessions')).rejects.toThrow('permission denied')
  await expect(run(alex, 'select * from ekakeibo.allowed_emails')).rejects.toThrow('permission denied')
  await expect(run(alex, 'select * from public.schema_migrations')).rejects.toThrow('permission denied')
})

test('the server role writes only through row level security', async () => {
  const add = `insert into ekakeibo.accounts (owner_id, name, currency) values ($1, 'Savings', 'CAD') returning name`
  expect((await run(alex, add, [alex])).rows).toEqual([{ name: 'Savings' }])
  await expect(run(alex, add, [sam])).rejects.toThrow('row-level security')
  await expect(run(null, add, [alex])).rejects.toThrow('row-level security')
  expect((await run(alex, `update ekakeibo.accounts set name = 'Mine'`)).rowCount).toBe(1)
  expect((await run(alex, 'delete from ekakeibo.accounts')).rowCount).toBe(1)
  expect((await run(null, 'delete from ekakeibo.accounts')).rowCount).toBe(0)
})

test.each([
  'alter table ekakeibo.accounts add column extra text',
  'alter table ekakeibo.accounts disable row level security',
  'drop table ekakeibo.accounts',
  'drop policy see_own on ekakeibo.accounts',
  'create policy see_all on ekakeibo.accounts for select using (true)',
  'truncate ekakeibo.accounts',
  'create table ekakeibo.extra (id int)',
  'create table public.extra (id int)',
  'create schema extra',
  'create role extra',
  'set row_security = off; select * from ekakeibo.accounts',
])('the server role cannot: %s', async (statement) => {
  await expect(run(alex, statement)).rejects.toThrow(/must be owner|permission denied|row-level security/)
})

test('the owner role has no power over the other roles', async () => {
  await expect(owner.query(`alter role ${roles.serverRole} password 'x'`)).rejects.toThrow('permission denied')
  await expect(owner.query(`grant ${roles.ownerRole} to ${roles.serverRole}`)).rejects.toThrow('permission denied')
  await expect(owner.query(`drop role ${roles.serverRole}`)).rejects.toThrow('permission denied')
})
