import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Pool } from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { backup } from '../../scripts/backup.ts'
import { settings } from '../../scripts/local-settings.ts'
import { createProductionRoles, type RoleSettings } from '../../scripts/production-roles.ts'
import { describeReport, rehearse } from '../../scripts/rehearse-migrations.ts'
import { createPool } from '../../server/database.ts'
import { migrate, migrationsDir } from '../../server/migrate.ts'

// A database with the roles of production, migrated only up to an earlier migration and holding a
// few made-up rows, is dumped with scripts/backup.ts. The dump is then rehearsed with
// scripts/rehearse-migrations.ts as on a managed PostgreSQL: the user may create databases and
// roles and is no superuser.
// Needs pg_dump and psql: from PATH, or from the container of the local database.

const tag = randomBytes(6).toString('hex')
const adminRole = `ekakeibo_test_admin_${tag}`
const sourceName = `ekakeibo_test_${tag}`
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
/** The server to rehearse on: any database of it that the admin may connect to. */
const serverUrl = urlAs(adminRole, `admin-${tag}`, new URL(base).pathname.slice(1))

const all = readdirSync(migrationsDir).filter((name) => name.endsWith('.sql')).sort()
/** The dump stops before 0494, which drops a table: that one and all later ones are pending. */
const earlier = all.filter((name) => name < '0494')
const pending = all.filter((name) => name >= '0494')
const FAILING = '9999_fails.sql'

const folder = mkdtempSync(path.join(tmpdir(), 'ekakeibo-rehearsal-'))
const file = path.join(folder, 'earlier.sql')
const earlierDir = path.join(folder, 'earlier')
const failingDir = path.join(folder, 'failing')

let superuser: Pool
/** As the owner role, in the database that is dumped. */
let source: Pool

/** The databases that rehearsals left behind on the server. */
const leftovers = async () => {
  const { rows } = await superuser.query<{ name: string }>(
    `select datname as name from pg_database where datname like 'ekakeibo_rehearsal_%' order by 1`,
  )
  return rows.map((row) => row.name)
}

beforeAll(async () => {
  mkdirSync(earlierDir)
  for (const name of earlier) cpSync(path.join(migrationsDir, name), path.join(earlierDir, name))
  cpSync(migrationsDir, failingDir, { recursive: true })
  // It changes something first, which the failure has to take back.
  writeFileSync(path.join(failingDir, FAILING), 'create table ekakeibo.rehearsal_probe (id int);\nselect 1 / 0;\n')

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
  const start = createPool(serverUrl)
  await start.query(`create database ${sourceName}`)
  await start.end()
  const admin = createPool(urlAs(adminRole, `admin-${tag}`, sourceName))
  await createProductionRoles(admin, roles)
  await admin.end()

  const sourceUrl = urlAs(roles.ownerRole, roles.ownerPassword, sourceName)
  source = createPool(sourceUrl)
  await migrate(source, earlierDir)
  await source.query(
    `insert into ekakeibo.people (email, display_name)
     values ('made-up-one@example.com', 'Made-up One'), ('made-up-two@example.com', 'Made-up Two'),
       ('made-up-three@example.com', 'Made-up Three')`,
  )
  await backup(sourceUrl, file)
}, 120_000)

afterAll(async () => {
  rmSync(folder, { recursive: true, force: true })
  await source?.end()
  await superuser.query(`drop database if exists ${sourceName}`)
  for (const role of [roles.serverRole, roles.ownerRole, adminRole]) {
    await superuser.query(`drop role if exists ${role}`)
  }
  await superuser.end()
})

test('a rehearsal against the full folder names the pending migrations and succeeds', async () => {
  const report = await rehearse(serverUrl, file, roles)
  expect(report.failure).toBeUndefined()
  expect(report.before).toBe(earlier.at(-1))
  expect(report.after).toBe(all.at(-1))
  expect(report.applied).toEqual(pending)
  expect(report.rows.find((row) => row.table === 'ekakeibo.people')).toEqual({
    table: 'ekakeibo.people',
    before: 3,
    after: 3,
  })
  // 0494 drops this table.
  expect(report.rows.find((row) => row.table === 'ekakeibo.notes')).toEqual({
    table: 'ekakeibo.notes',
    before: 0,
    after: null,
  })
  expect(report.rows.find((row) => row.table === 'public.schema_migrations')).toMatchObject({
    before: earlier.length,
    after: all.length,
  })
  expect(describeReport(report)).toContain('SUCCESS')
  expect(report.kept).toBe(false)
  expect(await leftovers()).toEqual([])
  // The database that was dumped is as it was.
  const { rows } = await source.query<{ name: string }>('select max(name) as name from public.schema_migrations')
  expect(rows[0]!.name).toBe(earlier.at(-1))
}, 120_000)

test('a failing migration is reported, the command exits non-zero and no database is left behind', () => {
  const script = path.resolve(import.meta.dirname, '../../scripts/rehearse-migrations.ts')
  const run = spawnSync(process.execPath, [script, file, `--migrations=${failingDir}`], {
    env: {
      ...process.env,
      REHEARSAL_DATABASE_URL: serverUrl,
      OWNER_ROLE: roles.ownerRole,
      OWNER_PASSWORD: roles.ownerPassword,
      SERVER_ROLE: roles.serverRole,
      SERVER_PASSWORD: roles.serverPassword,
    },
    encoding: 'utf8',
  })
  expect(run.status).toBe(1)
  expect(run.stdout).toContain(`Applied (${pending.length}): ${pending.join(', ')}`)
  expect(run.stdout).toContain(`FAILED at ${FAILING}: division by zero`)
  expect(run.stdout).toContain(`Highest migration after:  ${all.at(-1)}`)
  expect(run.stdout).not.toContain('rehearsal_probe')
  expect(run.stdout).toMatch(/Dropped the database ekakeibo_rehearsal_[0-9a-f]{12}\./)
  for (const secret of [`admin-${tag}`, roles.ownerPassword, roles.serverPassword]) {
    expect(run.stdout + run.stderr).not.toContain(secret)
  }
}, 120_000)

test('after the failure nothing is left on the server', async () => {
  expect(await leftovers()).toEqual([])
})

test('with keep the database stays, and holds the migrated copy', async () => {
  const report = await rehearse(serverUrl, file, roles, { keep: true })
  try {
    expect(report.kept).toBe(true)
    expect(await leftovers()).toEqual([report.database])
    const kept = createPool(urlAs(roles.ownerRole, roles.ownerPassword, report.database))
    try {
      const { rows } = await kept.query<{ rows: number }>('select count(*)::int as rows from ekakeibo.people')
      expect(rows[0]!.rows).toBe(3)
    } finally {
      await kept.end()
    }
  } finally {
    await superuser.query(`drop database ${report.database}`)
  }
}, 120_000)
