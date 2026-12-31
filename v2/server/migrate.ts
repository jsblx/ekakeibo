import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Pool } from 'pg'

export const migrationsDir = path.resolve(import.meta.dirname, '../migrations')

// Any fixed number works; it only has to be the same for every run.
const LOCK_ID = 7_203_001

/**
 * Applies the SQL files that this database has not seen yet, in name order, each in its own
 * transaction. Returns the names it applied.
 */
export async function migrate(pool: Pool, dir = migrationsDir): Promise<string[]> {
  const names = (await readdir(dir)).filter((name) => name.endsWith('.sql')).sort()
  const badName = names.find((name) => !/^\d{4}_[a-z0-9_]+\.sql$/.test(name))
  if (badName) throw new Error(`Migration ${badName} must be named like 0001_what_it_does.sql.`)

  const client = await pool.connect()
  try {
    // Two starting servers must not migrate at the same time.
    await client.query('select pg_advisory_lock($1)', [LOCK_ID])
    await client.query(`
      create table if not exists public.schema_migrations (
        name text primary key,
        checksum text not null,
        applied_at timestamptz not null default now()
      )`)
    const { rows } = await client.query<{ name: string; checksum: string }>(
      'select name, checksum from public.schema_migrations',
    )
    const known = new Map(rows.map((row) => [row.name, row.checksum]))
    const missing = [...known.keys()].find((name) => !names.includes(name))
    if (missing) throw new Error(`The database has migration ${missing}, but its file is missing.`)
    // A file below the highest applied one would run in another order here than on a new database.
    const highest = [...known.keys()].sort().at(-1)
    const tooLow = names.find((name) => !known.has(name) && highest !== undefined && name < highest)
    if (tooLow) {
      throw new Error(
        `Migration ${tooLow} sorts below ${highest}, the highest one already applied. Renumber it higher.`,
      )
    }

    const applied: string[] = []
    for (const name of names) {
      const sql = await readFile(path.join(dir, name), 'utf8')
      const checksum = createHash('sha256').update(sql).digest('hex')
      const knownChecksum = known.get(name)
      if (knownChecksum === checksum) continue
      if (knownChecksum) {
        throw new Error(`Migration ${name} changed after it was applied. Add a new file instead.`)
      }
      try {
        await client.query('begin')
        await client.query(sql)
        await client.query('insert into public.schema_migrations (name, checksum) values ($1, $2)', [
          name,
          checksum,
        ])
        await client.query('commit')
      } catch (error) {
        await client.query('rollback')
        throw new Error(`Migration ${name} failed: ${error instanceof Error ? error.message : String(error)}`, {
          cause: error,
        })
      }
      applied.push(name)
    }
    return applied
  } finally {
    // Closing the connection also gives back the lock, whatever happened above.
    client.release(true)
  }
}
