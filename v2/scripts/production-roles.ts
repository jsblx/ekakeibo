import pg from 'pg'
import { createPool } from '../server/database.ts'

export interface RoleSettings {
  /** Owns the schema and the tables, and runs the migrations. Never for the server. */
  ownerRole: string
  ownerPassword: string
  /** The login role of the server, which row level security holds for. */
  serverRole: string
  serverPassword: string
}

const name = pg.escapeIdentifier
const text = pg.escapeLiteral

/**
 * Makes the roles of a production database, or brings them back to this state: safe to run again,
 * and a new password replaces the old one. `admin` connects to that database as the admin user
 * that a managed PostgreSQL hands out: it may create roles and owns the database, and needs no
 * superuser. PostgreSQL 16 or later.
 *
 * The same in effect as scripts/prepare-database.ts locally: the server's login role is only a
 * member of ekakeibo_server, which gets its rights from the migrations.
 */
export async function createProductionRoles(admin: pg.Pool, settings: RoleSettings) {
  const { ownerRole, ownerPassword, serverRole, serverPassword } = settings
  const client = await admin.connect()
  try {
    await client.query('begin')
    for (const role of ['ekakeibo_server', ownerRole, serverRole]) {
      const { rowCount } = await client.query('select from pg_roles where rolname = $1', [role])
      if (!rowCount) await client.query(`create role ${name(role)} nologin`)
    }
    // CREATEROLE only because migration 0002 says "create role ekakeibo_server", which PostgreSQL
    // refuses without it even though the role is already there. It gives the owner no power over
    // the roles made here: since PostgreSQL 16 that takes the admin option on each of them.
    await client.query(`alter role ${name(ownerRole)} login createrole password ${text(ownerPassword)}`)
    await client.query(`alter role ${name(serverRole)} login nocreaterole password ${text(serverPassword)}`)
    // To create the schema "ekakeibo". The tables in it then belong to this role.
    const { rows } = await client.query<{ database: string }>('select current_database() as database')
    await client.query(`grant create on database ${name(rows[0]!.database)} to ${name(ownerRole)}`)
    // The migration runner keeps its list of applied migrations in the schema "public".
    await client.query(`grant create on schema public to ${name(ownerRole)}`)
    await client.query(`grant ekakeibo_server to ${name(serverRole)}`)
    await client.query('commit')
  } catch (error) {
    await client.query('rollback').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

/** "pnpm db:roles". Everything comes from the environment: nothing of it belongs in git. */
if (import.meta.main) {
  const need = (key: string) => {
    const value = process.env[key]
    if (!value) throw new Error(`Set ${key}. See docs/production-roles.md.`)
    return value
  }
  const settings: RoleSettings = {
    ownerRole: process.env.OWNER_ROLE ?? 'ekakeibo_owner',
    ownerPassword: need('OWNER_PASSWORD'),
    serverRole: process.env.SERVER_ROLE ?? 'ekakeibo_app',
    serverPassword: need('SERVER_PASSWORD'),
  }
  const pool = createPool(need('ADMIN_DATABASE_URL'))
  try {
    await createProductionRoles(pool, settings)
    console.log(
      `Roles are ready: ${settings.ownerRole} for migrations, ${settings.serverRole} for the server.`,
    )
  } finally {
    await pool.end()
  }
}
