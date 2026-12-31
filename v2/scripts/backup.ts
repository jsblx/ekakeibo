import { once } from 'node:events'
import { createWriteStream, existsSync, realpathSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { createPool } from '../server/database.ts'
import { hide, runTool, toolVersion } from './postgres-tools.ts'

const repository = realpathSync(path.resolve(import.meta.dirname, '../..'))

/**
 * Only the two schemas of the app: a managed PostgreSQL may hold schemas of its own, which the
 * owner role cannot read. No owners, so that everything belongs to whoever loads the file; the
 * grants to ekakeibo_server stay. No comments: the migrations write none, and the one on the
 * schema "public" could not be set again by the owner role.
 */
const DUMP_OPTIONS = ['--format=plain', '--schema=ekakeibo', '--schema=public', '--no-owner', '--no-comments']

const HOST_RIGHTS = /^(GRANT .* ON SCHEMA public TO |REVOKE .* ON SCHEMA public FROM |ALTER DEFAULT PRIVILEGES FOR ROLE .* IN SCHEMA public )/

/**
 * Writes a plain SQL dump of the database at `url` (as the owner role) to `file`. Returns the size
 * in bytes and the highest migration in the file.
 */
export async function backup(url: string, file: string) {
  const target = path.resolve(file)
  const real = path.join(realpathSync(path.dirname(target)), path.basename(target))
  if (real === repository || real.startsWith(repository + path.sep)) {
    throw new Error('A dump holds all books in plain text: write it outside the repository folder.')
  }
  if (existsSync(real)) throw new Error(`${real} exists already. A backup never overwrites a file.`)

  const pool = createPool(url)
  let server: number
  try {
    const { rows } = await pool.query<{ version: string }>(`select current_setting('server_version_num') as version`)
    server = Math.floor(Number(rows[0]!.version) / 10_000)
  } finally {
    await pool.end()
  }
  const tool = toolVersion('pg_dump')
  if (tool < server) {
    throw new Error(
      `pg_dump is version ${tool}, but the server runs PostgreSQL ${server}. pg_dump must be at least ` +
        `as new as the server: use the client tools of version ${server} or later.`,
    )
  }

  const out = createWriteStream(real, { flags: 'wx', mode: 0o600 })
  const { child, done } = runTool('pg_dump', url, DUMP_OPTIONS)
  // It may fail while the last lines are still being written: looked at below, in its turn.
  done.catch(() => undefined)
  let migration: string | undefined
  try {
    let rest = ''
    let inMigrations = false
    /** Inside the rows of a table, where a line is data and never a statement. */
    let inRows = false
    for await (const chunk of child.stdout.setEncoding('utf8') as AsyncIterable<string>) {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop()!
      let kept = ''
      for (const line of lines) {
        if (inRows) {
          if (line === '\\.') inRows = false
        } else if (line.startsWith('COPY ') && line.endsWith(' FROM stdin;')) inRows = true
        // With --schema=public, pg_dump writes this line, and the schema is there in every database.
        else if (line === 'CREATE SCHEMA public;') continue
        // The rights on the schema "public" itself belong to the database the dump came from: the
        // roles script grants the owner role its own again. A host may have more there, for roles
        // of its own that the server a dump is loaded into need not have.
        else if (HOST_RIGHTS.test(line)) continue
        if (inMigrations && line === '\\.') inMigrations = false
        else if (inMigrations) {
          const name = line.split('\t')[0]!
          if (!migration || name > migration) migration = name
        } else if (line.startsWith('COPY public.schema_migrations (name,')) inMigrations = true
        kept += line + '\n'
      }
      if (!out.write(kept)) await once(out, 'drain')
    }
    out.end(rest)
    await once(out, 'finish')
    await done
  } catch (error) {
    child.kill()
    out.destroy()
    rmSync(real, { force: true })
    throw error
  }
  return { file: real, size: statSync(real).size, migration }
}

/** "pnpm db:backup FILE". The address comes from the environment and is never printed. */
if (import.meta.main) {
  const url = process.env.BACKUP_DATABASE_URL
  const file = process.argv[2]
  try {
    if (!url || !file) {
      throw new Error('Set BACKUP_DATABASE_URL and give the file to write: pnpm db:backup /path/outside/git/FILE.sql')
    }
    const made = await backup(url, file)
    console.log(`Wrote ${made.file}: ${made.size} bytes, highest migration ${made.migration ?? 'none'}.`)
    console.log('It holds all books in plain text: encrypt it and keep it outside git.')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(url ? hide(message, url) : message)
    process.exitCode = 1
  }
}
