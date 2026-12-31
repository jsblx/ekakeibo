import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readdirSync } from 'node:fs'
import path from 'node:path'

// "pnpm test:image": builds the container image (Dockerfile) and tries it, with the docker command
// and a throwaway PostgreSQL container. Not part of "pnpm check": it needs a container runtime.
// POSTGRES_MAJOR=17 builds with the client of 17 and tries it against a server of 17.

const root = path.resolve(import.meta.dirname, '..')
const major = process.env.POSTGRES_MAJOR ?? '18'
const id = randomBytes(4).toString('hex')
const image = `ekakeibo-v2:test-${id}`
const network = `ekakeibo-image-test-${id}`
const database = `ekakeibo-image-test-db-${id}`
const server = `ekakeibo-image-test-app-${id}`

// All made up: the database lives for this run only, and Google is never asked.
const commit = 'c0ffee'.padEnd(40, '0')
const settings: Record<string, string> = {
  DATABASE_URL: `postgres://ekakeibo_app:made-up-server@${database}:5432/postgres`,
  GOOGLE_CLIENT_ID: 'made-up.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'made-up-secret',
  PUBLIC_ORIGIN: 'https://money.example.com',
}
const adminUrl = `postgres://postgres:made-up-admin@${database}:5432/postgres`
const ownerUrl = `postgres://ekakeibo_owner:made-up-owner@${database}:5432/postgres`

function docker(args: string[], { show = false } = {}) {
  const result = spawnSync('docker', args, { encoding: 'utf8', stdio: show ? 'inherit' : 'pipe' })
  if (result.error) throw new Error(`The docker command did not run: ${result.error.message}`)
  return { status: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}` }
}

/** Runs docker and fails with its output unless it exits with 0. */
function must(args: string[], options?: { show?: boolean }) {
  const result = docker(args, options)
  if (result.status !== 0) throw new Error(`docker ${args.slice(0, 2).join(' ')} failed:\n${result.output}`)
  return result.output.trim()
}

function expect(ok: boolean, message: string) {
  if (!ok) throw new Error(message)
}

const env = (values: Record<string, string>) => Object.entries(values).flatMap(([key, value]) => ['--env', `${key}=${value}`])
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

try {
  console.log(`Building the image with the PostgreSQL ${major} client`)
  must(
    ['build', '--build-arg', `APP_COMMIT=${commit}`, '--build-arg', `POSTGRES_CLIENT_VERSION=${major}`, '--tag', image, root],
    { show: true },
  )

  expect(must(['run', '--rm', image, 'id', '-u']) !== '0', 'The container runs as root.')
  for (const tool of ['pg_dump', 'psql']) {
    const version = must(['run', '--rm', image, tool, '--version'])
    expect(version.includes(` ${major}.`), `${tool} is not version ${major}: ${version}`)
  }

  console.log(`Starting PostgreSQL ${major}`)
  must(['network', 'create', network])
  must(['run', '--detach', '--name', database, '--network', network, '--env', 'POSTGRES_PASSWORD=made-up-admin', `postgres:${major}-alpine`])
  for (let tries = 0; docker(['exec', database, 'pg_isready', '-U', 'postgres', '-h', '127.0.0.1']).status !== 0; tries++) {
    expect(tries < 60, 'PostgreSQL did not start within a minute.')
    await sleep(1000)
  }

  // As on the production host: the roles script and the migrations run from the same image.
  console.log('Roles and migrations, from inside the image')
  const roles = { ADMIN_DATABASE_URL: adminUrl, OWNER_PASSWORD: 'made-up-owner', SERVER_PASSWORD: 'made-up-server' }
  must(['run', '--rm', '--network', network, ...env(roles), image, 'node', 'scripts/production-roles.ts'])
  must(['run', '--rm', '--network', network, ...env({ DATABASE_URL: ownerUrl }), image, 'node', 'scripts/migrate.ts'])

  console.log('Starting the server with a complete set of settings')
  must(['run', '--detach', '--name', server, '--network', network, '--publish', '127.0.0.1::3000', ...env(settings), image])
  const port = must(['port', server, '3000/tcp']).split('\n')[0]!.split(':').pop()
  let health: { status: number; body: unknown } | undefined
  for (let tries = 0; tries < 30 && health?.status !== 200; tries++) {
    await sleep(1000)
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`)
      health = { status: response.status, body: await response.json() }
    } catch {
      // Not listening yet.
    }
  }
  const migration = readdirSync(path.join(root, 'migrations')).filter((name) => name.endsWith('.sql')).sort().pop()!.slice(0, 4)
  const expected = { server: 'ok', database: 'ok', commit, migration }
  expect(
    health?.status === 200 && JSON.stringify(health.body) === JSON.stringify(expected),
    `The health check did not answer ${JSON.stringify(expected)} but ${JSON.stringify(health)}.\n${docker(['logs', server]).output}`,
  )
  console.log(`The health check answers: ${JSON.stringify(health!.body)}`)

  console.log('Starting it once more without GOOGLE_CLIENT_SECRET')
  const incomplete = Object.fromEntries(Object.entries(settings).filter(([key]) => key !== 'GOOGLE_CLIENT_SECRET'))
  const refused = docker(['run', '--rm', ...env(incomplete), image])
  expect(refused.status !== 0, 'The server started with GOOGLE_CLIENT_SECRET missing.')
  expect(
    refused.output.includes('GOOGLE_CLIENT_SECRET not set'),
    `The error does not name GOOGLE_CLIENT_SECRET:\n${refused.output}`,
  )
  console.log(`It exits with code ${refused.status} and names the setting.`)

  console.log('The image test passed.')
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
} finally {
  docker(['rm', '--force', '--volumes', server, database])
  docker(['network', 'rm', network])
  docker(['image', 'rm', '--force', image])
}
