import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { randomInt } from 'node:crypto'
import path from 'node:path'
import { today } from '../app/data/dates.ts'
import { createPool } from '../server/database.ts'
import { startDatabase, stopDatabase } from './local-database.ts'
import { settings } from './local-settings.ts'
import { fillEmptyDatabase, OWNER } from './made-up-books.ts'
import { allowLocalPeople, asServerRole, LOCAL_PEOPLE, prepareDatabase } from './prepare-database.ts'
import { phoneTarget, readPrivateAddress, tailscaleCommand } from './tailscale.ts'

const root = path.resolve(import.meta.dirname, '..')
const withDatabase = !process.argv.includes('--no-db')
const forPhone = process.argv.includes('--phone')

let startedDatabase = false
let stopping = false
const children: ChildProcess[] = []

function stop(exitCode: number) {
  if (stopping) return
  stopping = true
  for (const child of children) child.kill('SIGTERM')
  if (startedDatabase) {
    console.log('Stopping the local database (its data is kept)')
    stopDatabase()
  }
  process.exit(exitCode)
}

function run(file: string, args: string[], env: Record<string, string>) {
  const child = spawn(file, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } })
  child.on('error', (error) => {
    console.error(error.message)
    stop(1)
  })
  child.on('exit', (code) => stop(code ?? 1))
  children.push(child)
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => stop(0))

/** Without letters and digits that look alike. */
const makeCode = () =>
  Array.from({ length: 8 }, () => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[randomInt(32)]).join('')

try {
  // Before anything is started, because this can fail.
  const address = forPhone ? readPrivateAddress(settings.tailnetPort, settings.phonePort) : undefined
  if (withDatabase) {
    startedDatabase = await startDatabase()
    const pool = createPool(settings.databaseUrl)
    try {
      const applied = await prepareDatabase(pool)
      if (applied.length) console.log(`Applied ${applied.join(', ')}`)
      await allowLocalPeople(pool)
      if (forPhone && (await fillEmptyDatabase(pool, { today: today() }))) {
        console.log(`The database had no records, so it got made-up ones. They belong to ${OWNER}.`)
      }
    } finally {
      await pool.end()
    }
    if (!forPhone) console.log('To fill the database with made-up data: pnpm db:seed')
    console.log(`On a new database, these made-up people may sign in: ${LOCAL_PEOPLE.join(', ')}`)
  } else {
    console.log('Starting without a database: the app shows made-up sample data.')
  }
  const serverEnv = { DATABASE_URL: asServerRole(settings.databaseUrl) }

  if (address) {
    execFileSync(process.execPath, ['--run', 'build'], { cwd: root, stdio: 'inherit' })
    // Others in the tailnet can open the address too, so signing in takes more than knowing a name.
    const code = makeCode()
    run(process.execPath, ['local/main.ts', '--with-client'], {
      ...serverEnv,
      PORT: String(settings.phonePort),
      LOCAL_SIGN_IN_CODE: code,
      TRUSTED_PROXIES: '1',
    })
    // "serve" is for the tailnet only; "funnel" would be the public one. It ends with this process.
    // An address that is open already stays as it is, also afterwards.
    if (!address.isOpen) {
      run(tailscaleCommand(), ['serve', `--https=${settings.tailnetPort}`, phoneTarget(settings.phonePort)], {})
    }
    console.log(`\nOn a phone in your tailnet, open ${address.url}\nCode for signing in: ${code}\n`)
  } else {
    run(process.execPath, ['--watch', 'local/main.ts'], {
      ...serverEnv,
      PORT: String(settings.apiPort),
      // Vite, which passes the address of the visitor on.
      TRUSTED_PROXIES: '1',
    })
    run(path.join(root, 'node_modules/.bin/react-router'), withDatabase ? ['dev'] : ['dev', '--mode', 'sample'], {})
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  stop(1)
}
