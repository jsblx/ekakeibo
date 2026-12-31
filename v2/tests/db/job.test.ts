import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Pool } from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { backupInto, newestDump, rehearseNewest } from '../../scripts/job.ts'
import { settings } from '../../scripts/local-settings.ts'
import { createProductionRoles, type RoleSettings } from '../../scripts/production-roles.ts'
import { createPool } from '../../server/database.ts'
import { migrate, migrationsDir } from '../../server/migrate.ts'

// The commands of scripts/job.ts, which a host without a machine runs from the container image:
// "backup" into the folder where the bucket is mounted, and "rehearse" on the newest dump there.
// The database that is dumped is made as on such a host: the schema "public" carries rights for a
// role of the host, which the server a dump is loaded into does not have.
// Needs pg_dump and psql: from PATH, or from the container of the local database.

const tag = randomBytes(6).toString('hex')
const adminRole = `ekakeibo_test_admin_${tag}`
const hostRole = `ekakeibo_test_host_${tag}`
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
const serverUrl = urlAs(adminRole, `admin-${tag}`, new URL(base).pathname.slice(1))
const sourceUrl = urlAs(roles.ownerRole, roles.ownerPassword, sourceName)

const all = readdirSync(migrationsDir).filter((name) => name.endsWith('.sql')).sort()
/** The database that is dumped stops two migrations short of the repository. */
const earlier = all.slice(0, -2)
const pending = all.slice(-2)

const folder = mkdtempSync(path.join(tmpdir(), 'ekakeibo-job-'))
const earlierDir = path.join(folder, 'earlier')
/** Stands for the mounted bucket. */
const dumpsDir = path.join(folder, 'bucket')
const script = path.resolve(import.meta.dirname, '../../scripts/job.ts')

/** initdb and pg_ctl, as the image has them: from POSTGRES_SERVER_BIN or PATH. */
const serverBin = process.env.POSTGRES_SERVER_BIN
const hasServer = !spawnSync(serverBin ? path.join(serverBin, 'initdb') : 'initdb', ['--version'], { stdio: 'ignore' }).error

let superuser: Pool
let source: Pool
let made: Awaited<ReturnType<typeof backupInto>>

function job(args: string[], env: Record<string, string>) {
  return spawnSync(process.execPath, [script, ...args], { env: { ...process.env, ...env }, encoding: 'utf8' })
}

beforeAll(async () => {
  mkdirSync(earlierDir)
  for (const name of earlier) cpSync(path.join(migrationsDir, name), path.join(earlierDir, name))

  superuser = createPool(base)
  await superuser.query(`create role ${adminRole} login createrole createdb password 'admin-${tag}'`)
  await superuser.query(`create role ${hostRole} nologin`)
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
  // What a host may have set up in the database it hands out.
  await admin.query(`grant usage on schema public to ${hostRole}`)
  await admin.query(`alter default privileges in schema public grant all on tables to ${hostRole}`)
  await admin.end()

  source = createPool(sourceUrl)
  await migrate(source, earlierDir)
  await source.query(
    `insert into ekakeibo.people (email, display_name)
     values ('made-up-one@example.com', 'Made-up One'), ('made-up-two@example.com', 'Made-up Two')`,
  )
  // An older dump and another file: neither is the newest dump.
  mkdirSync(path.join(dumpsDir, 'dumps'), { recursive: true })
  writeFileSync(path.join(dumpsDir, 'dumps', 'ekakeibo-2000-01-01T000000Z.sql'), 'this is not a dump;\n')
  writeFileSync(path.join(dumpsDir, 'dumps', 'zz-notes.txt'), 'not a dump\n')
  made = await backupInto(sourceUrl, dumpsDir)
}, 120_000)

afterAll(async () => {
  rmSync(folder, { recursive: true, force: true })
  await source?.end()
  await superuser.query(`drop database if exists ${sourceName}`)
  for (const role of [roles.serverRole, roles.ownerRole, hostRole, adminRole]) {
    await superuser.query(`drop role if exists ${role}`)
  }
  await superuser.end()
})

test('backup writes a dump named by the time in UTC into the folder "dumps", and it is the newest', () => {
  expect(path.dirname(made.file)).toBe(path.join(dumpsDir, 'dumps'))
  expect(path.basename(made.file)).toMatch(/^ekakeibo-\d{4}-\d\d-\d\dT\d{6}Z\.sql$/)
  expect(made.migration).toBe(earlier.at(-1))
  expect(made.size).toBe(readFileSync(made.file).length)
  expect(newestDump(dumpsDir)).toBe(made.file)
})

test('the dump carries no rights of the host on the schema public', () => {
  const sql = readFileSync(made.file, 'utf8')
  expect(sql).toContain('ekakeibo_server')
  expect(sql).not.toContain(hostRole)
  expect(sql).not.toMatch(/ON SCHEMA public|IN SCHEMA public/)
})

test('rehearse takes the newest dump and applies the pending migrations to a copy', async () => {
  const { file, report } = await rehearseNewest(serverUrl, dumpsDir, roles)
  expect(file).toBe(made.file)
  expect(report.failure).toBeUndefined()
  expect(report.before).toBe(earlier.at(-1))
  expect(report.applied).toEqual(pending)
  expect(report.rows.find((row) => row.table === 'ekakeibo.people')).toMatchObject({ before: 2, after: 2 })
  const { rows } = await source.query<{ name: string }>('select max(name) as name from public.schema_migrations')
  expect(rows[0]!.name).toBe(earlier.at(-1))
}, 120_000)

test('the backup command writes into DUMPS_DIR and prints no address or password', () => {
  const bucket = path.join(folder, 'bucket-of-command')
  const run = job(['backup'], { OWNER_DATABASE_URL: sourceUrl, DUMPS_DIR: bucket })
  expect(run.stderr).toBe('')
  expect(run.status).toBe(0)
  const names = readdirSync(path.join(bucket, 'dumps'))
  expect(names).toEqual([expect.stringMatching(/^ekakeibo-\d{4}-\d\d-\d\dT\d{6}Z\.sql$/)])
  expect(run.stdout).toContain(path.join(bucket, 'dumps', names[0]!))
  expect(run.stdout).not.toContain(roles.ownerPassword)
  expect(run.stdout).not.toContain(sourceUrl)
}, 120_000)

test('a command stops with the name of a missing setting, and rehearse without a dump before it starts a server', () => {
  const missing = job(['backup'], { OWNER_DATABASE_URL: '', DUMPS_DIR: folder })
  expect(missing.status).toBe(1)
  expect(missing.stderr).toContain('Set OWNER_DATABASE_URL')
  const empty = job(['rehearse'], { DUMPS_DIR: path.join(folder, 'empty') })
  expect(empty.status).toBe(1)
  expect(empty.stderr).toContain('No dump')
  expect(job(['nothing'], {}).status).toBe(2)
})

// The whole command needs the PostgreSQL server programs, which the image has and a computer with
// only the client tools has not: "pnpm test:image" runs it in the image every time.
test.skipIf(!hasServer)('the rehearse command runs on a PostgreSQL of its own, and never at an address from the environment', () => {
  const run = job(['rehearse'], {
    DUMPS_DIR: dumpsDir,
    OWNER_ROLE: roles.ownerRole,
    SERVER_ROLE: roles.serverRole,
    // Addresses that lead nowhere: the command must not need or use them.
    REHEARSAL_DATABASE_URL: 'postgres://nobody:nothing@127.0.0.1:1/nowhere',
    OWNER_DATABASE_URL: 'postgres://nobody:nothing@127.0.0.1:1/nowhere',
    ADMIN_DATABASE_URL: 'postgres://nobody:nothing@127.0.0.1:1/nowhere',
    DATABASE_URL: 'postgres://nobody:nothing@127.0.0.1:1/nowhere',
  })
  expect(run.stderr).toBe('')
  expect(run.status).toBe(0)
  expect(run.stdout).toContain(`Rehearsed on ${made.file}`)
  expect(run.stdout).toContain(`Applied (${pending.length}): ${pending.join(', ')}`)
  expect(run.stdout).toContain('SUCCESS')
}, 120_000)
