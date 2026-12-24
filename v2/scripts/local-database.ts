import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import pg from 'pg'
import { settings } from './local-settings.ts'

interface ContainerInfo {
  id: string
  status: { state: string }
}

function container(...args: string[]) {
  return execFileSync('container', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
}

function state(): string | undefined {
  const all = JSON.parse(container('list', '--all', '--format', 'json')) as ContainerInfo[]
  return all.find((info) => info.id === settings.dbName)?.status.state
}

function requireContainerTool() {
  const result = spawnSync('container', ['system', 'status'], { stdio: 'ignore' })
  if (result.error) {
    throw new Error("Apple's 'container' tool was not found. Without it, use \"pnpm dev:no-db\".")
  }
  if (result.status !== 0) {
    throw new Error('The container service is not running. Start it with "container system start".')
  }
}

/**
 * On an empty volume the image first runs a temporary server to set the database up, then stops it
 * and starts the final one. The temporary server answers on the socket but never on TCP, so only
 * TCP inside the container shows that the final server is up.
 */
function checkFinalServer() {
  const result = spawnSync(
    'container',
    ['exec', settings.dbName, 'pg_isready', '-U', 'postgres', '-h', '127.0.0.1'],
    { stdio: 'ignore', timeout: 5_000 },
  )
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error('The final PostgreSQL server is not up yet.')
}

async function waitUntilReady() {
  const deadline = Date.now() + 60_000
  for (;;) {
    const client = new pg.Client({ connectionString: settings.databaseUrl, connectionTimeoutMillis: 2_000 })
    // Without a listener, a connection cut during the check would end the whole process.
    client.on('error', () => undefined)
    try {
      checkFinalServer()
      // Then the way that the app uses: the socket published on this computer.
      await client.connect()
      await client.query('select 1')
      return
    } catch (error) {
      if (Date.now() > deadline) {
        throw new Error(`PostgreSQL did not answer in 60 seconds. See "container logs ${settings.dbName}".`, {
          cause: error,
        })
      }
      await sleep(300)
    } finally {
      await client.end().catch(() => undefined)
    }
  }
}

/** Starts the local PostgreSQL if needed. Returns true if this call started it. */
export async function startDatabase(): Promise<boolean> {
  requireContainerTool()
  mkdirSync(settings.dbSocketDir, { recursive: true, mode: 0o700 })
  const before = state()
  if (before === undefined) {
    console.log(`Creating the local database (the first time, this downloads ${settings.dbImage})`)
    container(
      'run', '--detach',
      '--name', settings.dbName,
      '--publish-socket', `${settings.dbSocketDir}/.s.PGSQL.5432:/run/postgresql/.s.PGSQL.5432`,
      '--volume', `${settings.dbName}:/var/lib/postgresql`,
      '--env', `POSTGRES_PASSWORD=${settings.dbPassword}`,
      settings.dbImage,
    )
  } else if (before !== 'running') {
    container('start', settings.dbName)
  }
  await waitUntilReady()
  return before !== 'running'
}

export function stopDatabase() {
  requireContainerTool()
  if (state() === 'running') container('stop', settings.dbName)
}
