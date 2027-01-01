import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { appendFileSync, chmodSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

// "pnpm test:image": builds the container image (Dockerfile) and tries it, with the docker command
// and a throwaway PostgreSQL container. Not part of "pnpm check": it needs a container runtime.
// POSTGRES_MAJOR=17 builds with the client of 17 and tries it against a server of 17.
// POSTGRES_SERVER_MAJOR is the server inside the image, for the rehearsal: 17 unless set.
// The server and the rehearsal are started as Cloud Run starts them (infra/terraform-gcp): one CPU,
// the server with PORT=8080 and 512 MB, the rehearsal within 1 GB with its files counted as memory.

const root = path.resolve(import.meta.dirname, '..')
const major = process.env.POSTGRES_MAJOR ?? '18'
const serverMajor = process.env.POSTGRES_SERVER_MAJOR ?? '17'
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
/** Stands for the bucket that a host mounts into the jobs. Open to all: the image's user is not this one. */
const dumps = mkdtempSync(path.join(tmpdir(), 'ekakeibo-image-test-'))
chmodSync(dumps, 0o777)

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

const migration = readdirSync(path.join(root, 'migrations')).filter((name) => name.endsWith('.sql')).sort().pop()!.slice(0, 4)

try {
  console.log(`Building the image with the PostgreSQL ${major} client`)
  must(
    [
      'build',
      ...['--build-arg', `APP_COMMIT=${commit}`, '--build-arg', `POSTGRES_CLIENT_VERSION=${major}`],
      ...['--build-arg', `POSTGRES_SERVER_VERSION=${serverMajor}`, '--tag', image, root],
    ],
    { show: true },
  )

  expect(must(['run', '--rm', image, 'id', '-u']) !== '0', 'The container runs as root.')
  for (const tool of ['pg_dump', 'psql']) {
    const version = must(['run', '--rm', image, tool, '--version'])
    expect(version.includes(` ${major}.`), `${tool} is not version ${major}: ${version}`)
  }

  const inside = must(['run', '--rm', image, 'sh', '-c', '"$POSTGRES_SERVER_BIN/postgres" --version'])
  expect(inside.includes(` ${serverMajor}.`), `The server inside the image is not version ${serverMajor}: ${inside}`)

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

  // As on a host that runs the image as jobs: every command through scripts/job.ts, with the owner's
  // address under its own name, the server's as DATABASE_URL, and the bucket mounted at /dumps.
  console.log('The job commands: roles, migrate, people, backup, rehearse, restore')
  const jobSettings = { ...roles, OWNER_DATABASE_URL: ownerUrl, DATABASE_URL: settings.DATABASE_URL! }
  const job = (args: string[], values: Record<string, string> = jobSettings, limits: string[] = []) =>
    must(['run', '--rm', '--network', network, '--volume', `${dumps}:/dumps`, ...limits, ...env(values), image, 'node', 'scripts/job.ts', ...args])
  job(['roles'])
  const migrated = job(['migrate'])
  expect(migrated.includes('up to date'), `"job.ts migrate" did not find the database up to date:\n${migrated}`)
  job(['people', 'allow', 'made-up@example.com'])
  const listed = job(['people', 'list'])
  expect(listed.includes('made-up@example.com'), `"job.ts people list" does not name the address:\n${listed}`)

  // Five years of made-up books, so that the dump and the rehearsal have something to carry.
  const fill =
    `import { createPool } from './server/database.ts'; import { addMadeUpBooks } from './scripts/made-up-books.ts'; ` +
    `const pool = createPool(process.env.DATABASE_URL); ` +
    `const made = await addMadeUpBooks(pool, { today: new Date().toISOString().slice(0, 10) }); ` +
    `console.log(made.transactions + ' transactions'); await pool.end()`
  const filled = must(['run', '--rm', '--network', network, ...env({ DATABASE_URL: ownerUrl }), image, 'node', '--input-type=module', '--eval', fill])
  console.log(`Made-up books: ${filled}`)

  const backedUp = job(['backup'])
  const files = readdirSync(path.join(dumps, 'dumps'))
  expect(
    files.length === 1 && /^ekakeibo-\d{4}-\d\d-\d\dT\d{6}Z\.sql$/.test(files[0]!) && backedUp.includes(`/dumps/dumps/${files[0]}`),
    `"job.ts backup" did not write one dump into /dumps/dumps: ${files.join(', ')}\n${backedUp}`,
  )
  // The rehearsal gets no address at all: it runs on the PostgreSQL that it starts in its own container.
  // As a Cloud Run job: the user of the image (not root, checked above), one CPU, and 1 GB that also
  // holds the files of that PostgreSQL, since a container's own files are kept in memory there.
  const rehearsalStart = Date.now()
  const rehearsed = job(['rehearse'], {}, ['--memory=1g', '--memory-swap=1g', '--cpus=1', '--tmpfs', '/tmp:mode=1777'])
  const rehearsalSeconds = ((Date.now() - rehearsalStart) / 1000).toFixed(1)
  expect(
    rehearsed.includes(`Rehearsed on /dumps/dumps/${files[0]}`) && rehearsed.includes('SUCCESS') && rehearsed.includes('ekakeibo.allowed_emails'),
    `"job.ts rehearse" did not succeed on the dump:\n${rehearsed}`,
  )
  for (const secret of ['made-up-admin', 'made-up-owner', 'made-up-server']) {
    expect(!(backedUp + rehearsed + migrated).includes(secret), `A job command printed the password ${secret}.`)
  }
  // The restore goes into an empty database: a second one on the same server.
  must(['exec', database, 'psql', '-U', 'postgres', '-c', 'create database restored'])
  const restoredInto = Object.fromEntries(
    Object.entries({ ...roles, OWNER_DATABASE_URL: ownerUrl }).map(([key, value]) => [key, value.replace(/\/postgres$/, '/restored')]),
  )
  const loaded = job(['restore', files[0]!], restoredInto)
  expect(loaded.includes(`highest migration ${migration}`), `"job.ts restore" did not load the dump:\n${loaded}`)

  // As Cloud Run starts it: the port is given from outside, with one CPU and 512 MB. The time runs
  // from "docker run" to the first healthy answer, so it includes creating the container.
  console.log('Starting the server with a complete set of settings, PORT=8080, one CPU and 512 MB')
  const serverStart = Date.now()
  must([
    ...['run', '--detach', '--name', server, '--network', network, '--publish', '127.0.0.1::8080'],
    ...['--memory=512m', '--memory-swap=512m', '--cpus=1', ...env({ ...settings, PORT: '8080' }), image],
  ])
  const port = must(['port', server, '8080/tcp']).split('\n')[0]!.split(':').pop()
  let health: { status: number; body: unknown } | undefined
  while (Date.now() - serverStart < 30_000 && health?.status !== 200) {
    await sleep(100)
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`)
      health = { status: response.status, body: await response.json() }
    } catch {
      // Not listening yet.
    }
  }
  const expected = { server: 'ok', database: 'ok', commit, migration }
  expect(
    health?.status === 200 && JSON.stringify(health.body) === JSON.stringify(expected),
    `The health check did not answer ${JSON.stringify(expected)} but ${JSON.stringify(health)}.\n${docker(['logs', server]).output}`,
  )
  const startSeconds = ((Date.now() - serverStart) / 1000).toFixed(1)
  console.log(`The health check answers: ${JSON.stringify(health!.body)}`)
  const measured = [
    `Image for ${process.arch}, PostgreSQL ${major} client:`,
    `- Server with PORT=8080, one CPU and 512 MB: healthy ${startSeconds} seconds after "docker run".`,
    `- Rehearsal on ${filled}, as the user of the image, one CPU, within 1 GB with /tmp in memory: succeeded in ${rehearsalSeconds} seconds.`,
  ].join('\n')
  console.log(measured)
  // On GitHub the numbers also go on the page of the run.
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${measured}\n`)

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
  // The dumps belong to the user of the image: removed from inside it.
  docker(['run', '--rm', '--volume', `${dumps}:/dumps`, image, 'rm', '-rf', '/dumps/dumps'])
  docker(['image', 'rm', '--force', image])
  rmSync(dumps, { recursive: true, force: true })
}
