import type { Pool } from 'pg'
import { migrate } from '../server/migrate.ts'
import { settings } from './local-settings.ts'

/** Made-up people who may sign in locally from the start. More: "pnpm people allow <address>". */
export const LOCAL_PEOPLE = ['alex@example.com', 'sam@example.com']

/**
 * Brings a database for development or tests up to date: migrations, and the login role that the
 * server uses. `pool` connects as the owner. Returns the names of the applied migrations.
 */
export async function prepareDatabase(pool: Pool): Promise<string[]> {
  const applied = await migrate(pool)
  // Roles belong to the whole PostgreSQL server: another database there may have made it already.
  await pool.query(`
    do $$
    begin
      create role ${settings.serverRole} login password '${settings.dbPassword}' in role ekakeibo_server;
    exception
      when duplicate_object or unique_violation then null;
    end
    $$`)
  return applied
}

/** On a new database only. It gets no other data. */
export async function allowLocalPeople(pool: Pool) {
  await pool.query(
    `insert into ekakeibo.allowed_emails (email) select unnest($1::text[])
     where not exists (select from ekakeibo.allowed_emails) and not exists (select from ekakeibo.people)`,
    [LOCAL_PEOPLE],
  )
}

/** The same database, as the login role of the server. */
export function asServerRole(ownerUrl: string): string {
  const url = new URL(ownerUrl)
  url.username = settings.serverRole
  url.password = settings.dbPassword
  return url.href
}
