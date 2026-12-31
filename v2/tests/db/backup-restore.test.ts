import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Pool } from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { backup } from '../../scripts/backup.ts'
import { settings } from '../../scripts/local-settings.ts'
import { addMadeUpBooks, MEMBER, OWNER } from '../../scripts/made-up-books.ts'
import { createProductionRoles, type RoleSettings } from '../../scripts/production-roles.ts'
import { NotEmpty, restore } from '../../scripts/restore.ts'
import { createDatabase, createPool, UnsafeDatabaseRole } from '../../server/database.ts'
import { migrate } from '../../server/migrate.ts'

// A database with the roles of production and made-up books is backed up with scripts/backup.ts
// and loaded into a second, empty one with scripts/restore.ts, both as on a managed PostgreSQL:
// the admin may create roles and databases and is no superuser. Then the two are compared.
// Needs pg_dump and psql: from PATH, or from the container of the local database.

const tag = randomBytes(6).toString('hex')
const adminRole = `ekakeibo_test_admin_${tag}`
const source = `ekakeibo_test_${tag}_a`
const target = `ekakeibo_test_${tag}_b`
const roles: RoleSettings = {
  ownerRole: `ekakeibo_test_owner_${tag}`,
  ownerPassword: `owner-${tag}`,
  serverRole: `ekakeibo_test_app_${tag}`,
  serverPassword: `app-${tag}`,
}

const base = process.env.TEST_DATABASE_URL ?? settings.databaseUrl
function urlAs(role: string, password: string, name: string) {
  const url = new URL(base)
  url.username = role
  url.password = password
  url.pathname = `/${name}`
  return url.href
}
const adminUrl = (name: string) => urlAs(adminRole, `admin-${tag}`, name)
const ownerUrl = (name: string) => urlAs(roles.ownerRole, roles.ownerPassword, name)
const serverUrl = (name: string) => urlAs(roles.serverRole, roles.serverPassword, name)

const folder = mkdtempSync(path.join(tmpdir(), 'ekakeibo-backup-'))
const file = path.join(folder, 'backup.sql')

let superuser: Pool
/** As the owner role, in the database that was backed up and in the one that was restored. */
let before: Pool
let after: Pool
let made: Awaited<ReturnType<typeof backup>>
let restored: string | null

beforeAll(async () => {
  superuser = createPool(base)
  await superuser.query(`create role ${adminRole} login createrole createdb password 'admin-${tag}'`)
  // As in production-roles.test.ts: the role is shared with every other test database.
  await superuser.query(`
    do $$
    begin
      create role ekakeibo_server nologin;
    exception
      when duplicate_object or unique_violation then null;
    end
    $$`)
  await superuser.query(`grant ekakeibo_server to ${adminRole} with admin true, inherit false, set false`)
  const start = createPool(adminUrl(new URL(base).pathname.slice(1)))
  await start.query(`create database ${source}`)
  await start.query(`create database ${target}`)
  await start.end()

  const admin = createPool(adminUrl(source))
  await createProductionRoles(admin, roles)
  await admin.end()
  before = createPool(ownerUrl(source))
  await migrate(before)
  await addMadeUpBooks(before, { today: '2026-06-15' })

  made = await backup(ownerUrl(source), file)
  restored = await restore(adminUrl(target), file, roles)
  after = createPool(ownerUrl(target))
}, 180_000)

afterAll(async () => {
  rmSync(folder, { recursive: true, force: true })
  await Promise.all([before, after].map((pool) => pool?.end()))
  await superuser.query(`drop database if exists ${source}`)
  await superuser.query(`drop database if exists ${target}`)
  for (const role of [roles.serverRole, roles.ownerRole, adminRole]) {
    await superuser.query(`drop role if exists ${role}`)
  }
  await superuser.end()
})

const rowsOf = async (pool: Pool, text: string) => (await pool.query<Record<string, unknown>>(text)).rows
const acl = (column: string) => `(select array_agg(a::text order by a::text) from unnest(${column}) a)`
const SCHEMAS = `('ekakeibo', 'public')`

/** Tables, indexes, sequences and views, each with its owner, its grants and its row level security. */
const RELATIONS = `
  select n.nspname || '.' || c.relname as name, c.relkind, r.rolname as owner, c.relrowsecurity,
    c.relforcerowsecurity, ${acl('c.relacl')} as acl
  from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_roles r on r.oid = c.relowner
  where n.nspname in ${SCHEMAS} order by 1`

test('the backup reports the file, its size and the highest migration, and the restore the same one', async () => {
  const { rows } = await before.query<{ name: string }>('select max(name) as name from public.schema_migrations')
  expect(made).toEqual({ file: expect.stringMatching(/backup\.sql$/) as string, size: readFileSync(file).length, migration: rows[0]!.name })
  expect(made.size).toBeGreaterThan(100_000)
  expect(restored).toBe(rows[0]!.name)
})

test('the file names no owner and holds no password', () => {
  const sql = readFileSync(file, 'utf8')
  expect(sql).not.toMatch(/OWNER TO/)
  expect(sql).not.toContain(roles.ownerPassword)
  expect(sql).not.toContain(roles.serverPassword)
  expect(sql).not.toMatch(/CREATE ROLE|ALTER ROLE/)
})

test('the same tables, indexes and sequences, with the same owners, grants and row level security', async () => {
  const relations = await rowsOf(before, RELATIONS)
  expect(relations.filter((row) => row.relkind === 'r').length).toBeGreaterThan(10)
  expect(new Set(relations.map((row) => row.owner))).toEqual(new Set([roles.ownerRole]))
  expect(await rowsOf(after, RELATIONS)).toEqual(relations)
})

test('the same rows in every table: the count and a checksum of the contents', async () => {
  const tables = (await rowsOf(before, RELATIONS)).filter((row) => row.relkind === 'r').map((row) => row.name as string)
  const contents = async (pool: Pool) => {
    const all: Record<string, unknown> = {}
    for (const table of tables) {
      const text = `select count(*)::int as rows, md5(coalesce(string_agg(t::text, E'\\n' order by t::text), '')) as checksum from ${table} t`
      all[table] = (await rowsOf(pool, text))[0]
    }
    return all
  }
  const expected = await contents(before)
  expect((expected['ekakeibo.transactions'] as { rows: number }).rows).toBeGreaterThan(5000)
  expect(await contents(after)).toEqual(expected)
})

test('the same applied migrations, and none is pending', async () => {
  const text = 'select name, checksum, applied_at from public.schema_migrations order by name'
  const expected = await rowsOf(before, text)
  expect(expected.length).toBeGreaterThan(10)
  expect(await rowsOf(after, text)).toEqual(expected)
  expect(await migrate(after)).toEqual([])
})

test.each([
  [
    'schemas, their owners and grants',
    `select n.nspname, r.rolname as owner, ${acl('n.nspacl')} as acl
     from pg_namespace n join pg_roles r on r.oid = n.nspowner where n.nspname in ${SCHEMAS} order by 1`,
  ],
  [
    'grants on columns',
    `select c.relname, a.attname, ${acl('a.attacl')} as acl
     from pg_attribute a join pg_class c on c.oid = a.attrelid
     where c.relnamespace = 'ekakeibo'::regnamespace and a.attacl is not null order by 1, 2`,
  ],
  [
    'functions, their owners, grants and bodies',
    `select p.oid::regprocedure::text as name, r.rolname as owner, p.prosecdef, p.proconfig::text, md5(p.prosrc) as body,
       ${acl('p.proacl')} as acl
     from pg_proc p join pg_roles r on r.oid = p.proowner where p.pronamespace = 'ekakeibo'::regnamespace order by 1`,
  ],
  [
    'default privileges',
    `select r.rolname, d.defaclnamespace::regnamespace::text as schema, d.defaclobjtype, ${acl('d.defaclacl')} as acl
     from pg_default_acl d join pg_roles r on r.oid = d.defaclrole order by 1, 2, 3`,
  ],
  [
    'row level security policies',
    `select schemaname, tablename, policyname, permissive, roles::text, cmd, qual, with_check
     from pg_policies order by 1, 2, 3`,
  ],
  ['sequence values', `select schemaname, sequencename, last_value from pg_sequences order by 1, 2`],
  [
    'constraints and triggers',
    `select conrelid::regclass::text as on_table, conname as name, pg_get_constraintdef(oid) as definition
     from pg_constraint where connamespace = 'ekakeibo'::regnamespace
     union all
     select tgrelid::regclass::text, tgname, pg_get_triggerdef(oid) from pg_trigger where not tgisinternal
     order by 1, 2`,
  ],
])('the same %s', async (_what, text) => {
  const expected = await rowsOf(before, text)
  expect(expected).not.toEqual([])
  expect(await rowsOf(after, text)).toEqual(expected)
})

test('in the restored database the server role passes the check of the server, and the owner role does not', async () => {
  const server = createPool(serverUrl(target))
  try {
    await expect(createDatabase(server).check()).resolves.toBeUndefined()
    await expect(createDatabase(after).check()).rejects.toThrow(UnsafeDatabaseRole)
  } finally {
    await server.end()
  }
})

test('in the restored database the server role reads only through row level security', async () => {
  /** Runs a query as the server does. Null is a signed-out visitor. */
  const run = async (name: string, email: string | null, text: string) => {
    const pool = createPool(serverUrl(name))
    const client = await pool.connect()
    try {
      await client.query('begin')
      if (email) {
        const { rows } = await after.query<{ id: string }>('select id from ekakeibo.people where email = $1', [email])
        await client.query(`select set_config('ekakeibo.person_id', $1, true)`, [rows[0]!.id])
      }
      return (await client.query<Record<string, unknown>>(text)).rows
    } finally {
      await client.query('rollback')
      client.release()
      await pool.end()
    }
  }
  const accounts = 'select id, owner_id, name from ekakeibo.accounts order by id'
  const transactions = 'select count(*)::int as rows from ekakeibo.transactions'
  expect(await run(target, null, accounts)).toEqual([])
  expect(await run(target, null, transactions)).toEqual([{ rows: 0 }])
  const ofOwner = await run(target, OWNER, accounts)
  const ofMember = await run(target, MEMBER, accounts)
  expect(ofOwner.length).toBeGreaterThan(ofMember.length)
  expect(ofMember.length).toBeGreaterThan(0)
  // Each person sees there exactly what the same person sees in the database that was backed up.
  for (const email of [OWNER, MEMBER]) {
    expect(await run(target, email, accounts)).toEqual(await run(source, email, accounts))
    expect(await run(target, email, transactions)).toEqual(await run(source, email, transactions))
  }
  await expect(run(target, OWNER, 'select * from ekakeibo.sessions')).rejects.toThrow('permission denied')
  await expect(run(target, OWNER, 'select * from public.schema_migrations')).rejects.toThrow('permission denied')
  await expect(run(target, OWNER, 'alter table ekakeibo.accounts disable row level security')).rejects.toThrow(
    'must be owner',
  )
})

test('restore refuses a database that is not empty, and changes nothing there', async () => {
  const count = 'select count(*)::int as rows from ekakeibo.transactions'
  const rows = await rowsOf(after, count)
  await expect(restore(adminUrl(target), file, roles)).rejects.toThrow(NotEmpty)
  await expect(restore(adminUrl(source), file, roles)).rejects.toThrow('not empty')
  expect(await rowsOf(after, count)).toEqual(rows)
})

test('backup refuses to overwrite a file and to write inside the repository', async () => {
  const kept = path.join(folder, 'kept.sql')
  writeFileSync(kept, 'kept')
  await expect(backup(ownerUrl(source), kept)).rejects.toThrow('exists already')
  expect(readFileSync(kept, 'utf8')).toBe('kept')
  const inside = path.resolve(import.meta.dirname, `backup-${tag}.sql`)
  await expect(backup(ownerUrl(source), inside)).rejects.toThrow('outside the repository')
  expect(existsSync(inside)).toBe(false)
})

test('a failed backup leaves no file and does not print the address or the password', async () => {
  const gone = path.join(folder, 'gone.sql')
  const error = await backup(urlAs(roles.ownerRole, `wrong-${tag}`, `ekakeibo_test_${tag}_none`), gone).catch(
    (caught: unknown) => caught as Error,
  )
  expect(error).toBeInstanceOf(Error)
  expect((error as Error).message).not.toContain(`wrong-${tag}`)
  expect(existsSync(gone)).toBe(false)
})
