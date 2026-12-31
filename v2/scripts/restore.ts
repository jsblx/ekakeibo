import { createReadStream, statSync } from 'node:fs'
import { createPool } from '../server/database.ts'
import { hide, runTool } from './postgres-tools.ts'
import { createProductionRoles, type RoleSettings } from './production-roles.ts'

/** The target of a restore holds the app's schema or its list of migrations already. */
export class NotEmpty extends Error {}

/**
 * Loads a file written by scripts/backup.ts into the empty database at `adminUrl`, which connects
 * as the admin user of the host (no superuser needed). The roles come from the roles script, since
 * a dump carries none. The file is loaded as the owner role, which so owns everything, as after a
 * new migration. One transaction: a failure leaves the database empty. Returns the highest migration.
 * `ownerUser` is the user name that the owner role logs in with, where it is more than the role's
 * name: through a pooler that serves many databases it is ROLE.PROJECT.
 */
export async function restore(adminUrl: string, file: string, roles: RoleSettings, ownerUser = roles.ownerRole) {
  if (!statSync(file).isFile()) throw new Error(`${file} is not a file.`)
  const admin = createPool(adminUrl)
  try {
    const { rows } = await admin.query<{ used: boolean }>(
      `select to_regnamespace('ekakeibo') is not null or to_regclass('public.schema_migrations') is not null as used`,
    )
    if (rows[0]!.used) {
      throw new NotEmpty(
        'The database is not empty: it holds the schema "ekakeibo" or the table public.schema_migrations ' +
          'already. A restore goes into an empty database only. Nothing was changed.',
      )
    }
    await createProductionRoles(admin, roles)
  } finally {
    await admin.end()
  }

  const ownerUrl = new URL(adminUrl)
  ownerUrl.username = encodeURIComponent(ownerUser)
  ownerUrl.password = encodeURIComponent(roles.ownerPassword)
  const { child, done } = runTool('psql', ownerUrl.href, [
    '--no-psqlrc',
    '--quiet',
    '--set=ON_ERROR_STOP=1',
    '--single-transaction',
    '--file=-',
  ])
  child.stdout.resume()
  // Migration 0002 takes "execute" on new functions away from everybody. That default has no
  // schema, and pg_dump with --schema leaves such a default out: set again here, in the same transaction.
  child.stdin.write('alter default privileges revoke execute on functions from public;\n')
  createReadStream(file).pipe(child.stdin)
  await done

  const owner = createPool(ownerUrl.href)
  try {
    const { rows } = await owner.query<{ name: string | null }>('select max(name) as name from public.schema_migrations')
    return rows[0]!.name
  } finally {
    await owner.end()
  }
}

/** "pnpm db:restore FILE". Everything else comes from the environment, as for "pnpm db:roles". */
if (import.meta.main) {
  const adminUrl = process.env.ADMIN_DATABASE_URL
  const file = process.argv[2]
  try {
    const need = (key: string) => {
      const value = process.env[key]
      if (!value) throw new Error(`Set ${key}. See docs/backup-and-restore.md.`)
      return value
    }
    if (!file) throw new Error('Give the file to load: pnpm db:restore /path/outside/git/FILE.sql')
    const roles: RoleSettings = {
      ownerRole: process.env.OWNER_ROLE ?? 'ekakeibo_owner',
      ownerPassword: need('OWNER_PASSWORD'),
      serverRole: process.env.SERVER_ROLE ?? 'ekakeibo_app',
      serverPassword: need('SERVER_PASSWORD'),
    }
    const migration = await restore(need('ADMIN_DATABASE_URL'), file, roles, process.env.OWNER_USER || undefined)
    console.log(`Loaded ${file}: highest migration ${migration ?? 'none'}. ${roles.ownerRole} owns everything.`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(adminUrl ? hide(message, adminUrl) : message)
    process.exitCode = 1
  }
}
