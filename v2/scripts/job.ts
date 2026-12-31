import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { backup } from './backup.ts'
import { hide } from './postgres-tools.ts'
import type { RoleSettings } from './production-roles.ts'
import { describeReport, rehearse } from './rehearse-migrations.ts'

// The operational scripts as one command of the container image, for a host without a machine or a
// shell (Cloud Run jobs): "node scripts/job.ts COMMAND". What infra/terraform/files/ekakeibo.sh
// does around the scripts on the AWS machine is done here, inside the container.
// Settings come only from the environment (docs/production-settings.md); no value is printed.

const USAGE = `Use: node scripts/job.ts COMMAND
  migrate           apply the pending migrations, as the owner role
  backup            write a dump to DUMPS_DIR/dumps/ekakeibo-<UTC time>.sql
  rehearse          rehearse the pending migrations on the newest dump, on a PostgreSQL inside this container
  restore FILE      load a dump of DUMPS_DIR/dumps into the empty database
  roles             make the database roles, or give them new passwords
  people ...        the list of who may sign in, as "pnpm people"`

/** Where the dumps are: the folder "dumps" of the mounted bucket. */
const dumpsFolder = (dumpsDir: string) => path.join(dumpsDir, 'dumps')

/**
 * Writes a dump of the database at `url` (as the owner role) to `dumpsDir`/dumps, under a name
 * with the time in UTC. The dump is written to a temporary folder first and copied when it is
 * whole: a mounted bucket need not allow what scripts/backup.ts does to a file, and a dump that
 * failed half way never lands there.
 */
export async function backupInto(url: string, dumpsDir: string) {
  const name = `ekakeibo-${new Date().toISOString().slice(0, 19).replaceAll(':', '')}Z.sql`
  const target = path.join(dumpsFolder(dumpsDir), name)
  const work = mkdtempSync(path.join(tmpdir(), 'ekakeibo-dump-'))
  try {
    const made = await backup(url, path.join(work, name))
    mkdirSync(dumpsFolder(dumpsDir), { recursive: true })
    await pipeline(createReadStream(made.file), createWriteStream(target))
    return { ...made, file: target }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

/** The newest dump of `dumpsDir`/dumps: the names carry the time, so it is the last by name. */
export function newestDump(dumpsDir: string) {
  let names: string[] = []
  try {
    names = readdirSync(dumpsFolder(dumpsDir)).filter((name) => /^ekakeibo-.+\.sql$/.test(name))
  } catch {
    // No folder yet: no dump either.
  }
  const newest = names.sort().at(-1)
  if (!newest) throw new Error(`No dump named ekakeibo-….sql in ${dumpsFolder(dumpsDir)}: run the backup first.`)
  return path.join(dumpsFolder(dumpsDir), newest)
}

/** Rehearses the pending migrations on the newest dump of `dumpsDir`, on the server at `serverUrl`. */
export async function rehearseNewest(serverUrl: string, dumpsDir: string, roles: RoleSettings, dir?: string) {
  const file = newestDump(dumpsDir)
  return { file, report: await rehearse(serverUrl, file, roles, { dir }) }
}

/**
 * Runs `work` with the address of a PostgreSQL server that exists only for that long: its files are
 * in a new temporary folder, it listens on a socket in that folder and on no network address, and
 * both are gone afterwards. initdb and pg_ctl come from the folder POSTGRES_SERVER_BIN, or from
 * PATH. They refuse to run as root, so this needs the unprivileged user that the image runs as.
 */
export async function withThrowawayServer<T>(work: (url: string) => Promise<T>): Promise<T> {
  const bin = process.env.POSTGRES_SERVER_BIN
  const folder = mkdtempSync(path.join(tmpdir(), 'ekakeibo-pg-'))
  const data = path.join(folder, 'data')
  const log = path.join(folder, 'log')
  const tool = (name: string, args: string[]) => {
    const run = spawnSync(bin ? path.join(bin, name) : name, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    if (run.error) throw new Error(`${name} did not run: ${run.error.message}`)
    if (run.status !== 0) {
      let server = ''
      try {
        server = readFileSync(log, 'utf8')
      } catch {
        // It did not get as far as a log.
      }
      throw new Error(`${name} failed:\n${run.stdout}${run.stderr}${server}`)
    }
  }
  let started = false
  try {
    // "trust": whoever reaches the socket is let in, and only this user can reach the folder.
    tool('initdb', ['--pgdata', data, '--username=postgres', '--auth=trust', '--encoding=UTF8', '--locale=C', '--no-sync'])
    const options = `-c listen_addresses='' -c unix_socket_directories='${folder}' -c fsync=off`
    tool('pg_ctl', ['start', '--wait', '--pgdata', data, '--log', log, '--options', options])
    started = true
    return await work(`postgres://postgres@localhost/postgres?host=${encodeURIComponent(folder)}`)
  } finally {
    if (started) spawnSync(bin ? path.join(bin, 'pg_ctl') : 'pg_ctl', ['stop', '--wait', '--pgdata', data, '--mode=immediate'], { stdio: 'ignore' })
    rmSync(folder, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2)
  const env = process.env
  const dumpsDir = env.DUMPS_DIR || '/dumps'
  const need = (key: string) => {
    const value = env[key]
    if (!value) throw new Error(`Set ${key}. See docs/production-settings.md.`)
    return value
  }
  /**
   * One of the scripts, in a process of its own. As in ekakeibo.sh, the scripts work as the owner
   * role: for them DATABASE_URL and BACKUP_DATABASE_URL are the owner's address, and the server's
   * own is SERVER_DATABASE_URL.
   */
  const script = (name: string, scriptArgs: string[], more: Record<string, string> = {}) => {
    const owner = env.OWNER_DATABASE_URL ?? ''
    const run = spawnSync(process.execPath, [path.join(import.meta.dirname, name), ...scriptArgs], {
      env: { ...env, SERVER_DATABASE_URL: env.DATABASE_URL ?? '', DATABASE_URL: owner, BACKUP_DATABASE_URL: owner, ...more },
      stdio: 'inherit',
    })
    if (run.error) throw run.error
    process.exitCode = run.status ?? 1
  }

  try {
    if (command === 'migrate' && !args.length) {
      // Without an address the script would take the local database of development.
      need('OWNER_DATABASE_URL')
      script('migrate.ts', [])
    } else if (command === 'backup' && !args.length) {
      const made = await backupInto(need('OWNER_DATABASE_URL'), dumpsDir)
      console.log(`Wrote ${made.file}: ${made.size} bytes, highest migration ${made.migration ?? 'none'}.`)
    } else if (command === 'rehearse' && !args.length) {
      // Never an address from the environment: the copy of the books is loaded only into the
      // server that is started here. Its passwords are made up for this one run.
      const roles: RoleSettings = {
        ownerRole: env.OWNER_ROLE || 'ekakeibo_owner',
        ownerPassword: randomBytes(12).toString('hex'),
        serverRole: env.SERVER_ROLE || 'ekakeibo_app',
        serverPassword: randomBytes(12).toString('hex'),
      }
      newestDump(dumpsDir) // Fails here, before a server is started, when there is no dump.
      const { file, report } = await withThrowawayServer((url) => rehearseNewest(url, dumpsDir, roles))
      console.log(`Rehearsed on ${file}, on a PostgreSQL inside this container.`)
      console.log(describeReport(report))
      if (report.failure) process.exitCode = 1
    } else if (command === 'restore' && args.length === 1) {
      need('ADMIN_DATABASE_URL')
      // Through a pooler the user name is more than the role (ROLE.PROJECT): taken from the owner's address.
      const ownerUser = decodeURIComponent(new URL(need('OWNER_DATABASE_URL')).username)
      script('restore.ts', [path.resolve(dumpsFolder(dumpsDir), args[0]!)], { OWNER_USER: ownerUser })
    } else if (command === 'roles' && !args.length) {
      need('ADMIN_DATABASE_URL')
      script('production-roles.ts', [])
    } else if (command === 'people') {
      need('OWNER_DATABASE_URL')
      script('people.ts', args)
    } else {
      console.error(USAGE)
      process.exitCode = 2
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const urls = [env.OWNER_DATABASE_URL, env.ADMIN_DATABASE_URL, env.DATABASE_URL].filter((url) => url && URL.canParse(url))
    console.error(urls.reduce<string>((text, url) => hide(text, url!), message))
    process.exitCode = 1
  }
}
