import { spawn, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import { createPool } from '../server/database.ts'
import { migrate } from '../server/migrate.ts'
import { startDatabase, stopDatabase } from './local-database.ts'
import { settings } from './local-settings.ts'

const root = path.resolve(import.meta.dirname, '..')
const withDatabase = !process.argv.includes('--no-db')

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

try {
  if (withDatabase) {
    startedDatabase = await startDatabase()
    const pool = createPool(settings.databaseUrl)
    try {
      const applied = await migrate(pool)
      if (applied.length) console.log(`Applied ${applied.join(', ')}`)
    } finally {
      await pool.end()
    }
  } else {
    console.log('Starting without a database: the app will say that it cannot load data.')
  }
  run(process.execPath, ['--watch', 'server/main.ts', '--api-only'], {
    DATABASE_URL: settings.databaseUrl,
    HOST: '127.0.0.1',
    PORT: String(settings.apiPort),
  })
  run(path.join(root, 'node_modules/.bin/react-router'), ['dev'], {})
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  stop(1)
}
