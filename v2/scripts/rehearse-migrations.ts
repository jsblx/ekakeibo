import { randomBytes } from 'node:crypto'
import path from 'node:path'
import type { Pool } from 'pg'
import { createPool } from '../server/database.ts'
import { migrate, migrationsDir } from '../server/migrate.ts'
import { hide } from './postgres-tools.ts'
import type { RoleSettings } from './production-roles.ts'
import { restore } from './restore.ts'

export interface Rehearsal {
  /** The throwaway database, and whether it is still there. */
  database: string
  kept: boolean
  /** The highest migration in the dump, and after the pending ones ran. */
  before: string | null
  after: string | null
  /** The migrations that ran, in order. Before the failing one, if one failed. */
  applied: string[]
  /** Null where the table is not there at that time. */
  rows: { table: string; before: number | null; after: number | null }[]
  /** `migration` is missing when the runner refused before it ran any file. */
  failure?: { migration?: string; error: string }
}

/** Reads as the owner role, which row level security does not hold for. */
async function state(owner: Pool) {
  const { rows: tables } = await owner.query<{ name: string }>(
    `select format('%I.%I', schemaname, tablename) as name from pg_tables
     where schemaname in ('ekakeibo', 'public') order by 1`,
  )
  const rows = new Map<string, number>()
  for (const { name } of tables) {
    const { rows: counted } = await owner.query<{ rows: string }>(`select count(*) as rows from ${name}`)
    rows.set(name, Number(counted[0]!.rows))
  }
  const { rows: names } = await owner.query<{ name: string }>('select name from public.schema_migrations order by 1')
  return { rows, migrations: names.map((row) => row.name) }
}

/**
 * Rehearses the pending migrations of `dir` on a copy: makes a database with a random name on the
 * server at `serverUrl`, which connects as a user who may create databases and roles, loads the
 * dump `file` into it with scripts/restore.ts, and applies the migrations as its owner role.
 * `roles` are those of a restore: the dump names the owner role, so it has the same name here, and
 * the roles script makes it on that server or gives it this password. Drops the database at the
 * end, also after a failure, unless `keep` is set. Never touches another database; the roles stay.
 * `ownerUser` is the user name that the owner role logs in with, as for a restore: through a pooler
 * that serves many databases it is ROLE.PROJECT.
 */
export async function rehearse(
  serverUrl: string,
  file: string,
  roles: RoleSettings,
  options: { dir?: string; keep?: boolean; ownerUser?: string } = {},
): Promise<Rehearsal> {
  const database = `ekakeibo_rehearsal_${randomBytes(6).toString('hex')}`
  const server = createPool(serverUrl)
  let owner: Pool | undefined
  try {
    await server.query(`create database ${database}`)
    try {
      const adminUrl = new URL(serverUrl)
      adminUrl.pathname = `/${database}`
      const ownerUser = options.ownerUser ?? roles.ownerRole
      const before = await restore(adminUrl.href, file, roles, ownerUser)

      const ownerUrl = new URL(adminUrl)
      ownerUrl.username = encodeURIComponent(ownerUser)
      ownerUrl.password = encodeURIComponent(roles.ownerPassword)
      owner = createPool(ownerUrl.href)
      const start = await state(owner)
      let failure: Rehearsal['failure']
      try {
        await migrate(owner, options.dir)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        const failed = /^Migration (\S+) failed: (.*)$/s.exec(message)
        failure = failed ? { migration: failed[1]!, error: failed[2]! } : { error: message }
      }
      const end = await state(owner)
      const tables = [...new Set([...start.rows.keys(), ...end.rows.keys()])].sort()
      return {
        database,
        kept: Boolean(options.keep),
        before,
        after: end.migrations.at(-1) ?? null,
        applied: end.migrations.filter((name) => !start.migrations.includes(name)),
        rows: tables.map((table) => ({
          table,
          before: start.rows.get(table) ?? null,
          after: end.rows.get(table) ?? null,
        })),
        failure,
      }
    } finally {
      await owner?.end()
      // Without "force": it would end the sessions of others, which a user who is no superuser may
      // not always do. A plain drop waits a few seconds for the session that was just closed.
      if (!options.keep) await server.query(`drop database ${database}`)
    }
  } finally {
    await server.end()
  }
}

/** The report as it is printed. */
export function describeReport(report: Rehearsal): string {
  const width = Math.max(...report.rows.map((row) => row.table.length), 5)
  const cell = (value: number | null) => String(value ?? '-').padStart(10)
  return [
    `Highest migration before: ${report.before ?? 'none'}`,
    `Highest migration after:  ${report.after ?? 'none'}`,
    `Applied (${report.applied.length}): ${report.applied.join(', ') || 'none'}`,
    '',
    `${'Table'.padEnd(width)} ${'before'.padStart(10)} ${'after'.padStart(10)}`,
    ...report.rows.map((row) => `${row.table.padEnd(width)} ${cell(row.before)} ${cell(row.after)}`),
    '',
    report.kept
      ? `Kept the database ${report.database}. It holds real books: drop it when you are done.`
      : `Dropped the database ${report.database}.`,
    report.failure
      ? `FAILED${report.failure.migration ? ` at ${report.failure.migration}` : ''}: ${report.failure.error}`
      : 'SUCCESS: every pending migration applied.',
  ].join('\n')
}

/**
 * "pnpm db:rehearse FILE [--keep] [--migrations=DIR]". The rest comes from the environment, as for
 * "pnpm db:restore", except the address, which has a name of its own. It is never printed.
 */
if (import.meta.main) {
  const url = process.env.REHEARSAL_DATABASE_URL
  const args = process.argv.slice(2)
  const file = args.find((arg) => !arg.startsWith('--'))
  const dir = args.find((arg) => arg.startsWith('--migrations='))?.slice('--migrations='.length)
  try {
    const need = (key: string) => {
      const value = process.env[key]
      if (!value) throw new Error(`Set ${key}. See docs/backup-and-restore.md.`)
      return value
    }
    if (!file) throw new Error('Give the dump to rehearse on: pnpm db:rehearse /path/outside/git/FILE.sql')
    const roles: RoleSettings = {
      ownerRole: process.env.OWNER_ROLE ?? 'ekakeibo_owner',
      ownerPassword: need('OWNER_PASSWORD'),
      serverRole: process.env.SERVER_ROLE ?? 'ekakeibo_app',
      serverPassword: need('SERVER_PASSWORD'),
    }
    const report = await rehearse(need('REHEARSAL_DATABASE_URL'), file, roles, {
      dir: dir ? path.resolve(dir) : migrationsDir,
      keep: args.includes('--keep'),
      ownerUser: process.env.OWNER_USER || undefined,
    })
    console.log(describeReport(report))
    if (report.failure) process.exitCode = 1
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(url ? hide(message, url) : message)
    process.exitCode = 1
  }
}
