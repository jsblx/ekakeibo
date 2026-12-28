import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { childEnv, fetchPackage, pnpmFor, postgresFor, readPreviewSettings, requireShortSocket, type Download } from './preview-setup.ts'
import { createProcesses } from './processes.ts'
import { checkFunnelIsOff } from './tailscale.ts'

// "node scripts/preview.ts": the built app with made-up books, for a look at it on a phone. It
// starts from nothing but Node and a copy of the repository. Everything it makes is in one folder
// under HOME or TMPDIR, which is new each time and gone afterwards. docs/changes/JV-519.md has the
// whole command. "pnpm dev" and "pnpm phone" do not use this file.

const root = path.resolve(import.meta.dirname, '..')
/** What the app is built and run from. Nothing else of the copy is read. */
const SOURCES = [
  'app', 'local', 'migrations', 'public', 'scripts', 'server',
  'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'react-router.config.ts', 'tsconfig.json', 'vite.config.ts',
]

const processes = createProcesses()
const stopped = new AbortController()
let workDir: string | undefined

async function stop(exitCode: number) {
  if (stopped.signal.aborted) return
  stopped.abort()
  await processes.stop()
  // Everything has ended by now. These are tens of thousands of files, and whoever stopped this must
  // not have to wait long for them. The database goes first.
  if (workDir && spawnSync('/bin/rm', ['-rf', path.join(workDir, 'data'), workDir], { stdio: 'inherit', timeout: 5_000 }).status !== 0) {
    console.error(`Not all of ${workDir} was deleted. It holds only this preview.`)
  }
  process.exit(exitCode)
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => void stop(0))

async function prepareAndStart() {
  const { port, code, baseDir } = readPreviewSettings(process.env)
  const platform = `${process.platform}-${process.arch}`
  const postgres = postgresFor(platform)
  const pnpm = pnpmFor(
    platform,
    readFileSync(path.join(root, 'package.json'), 'utf8'),
    readFileSync(path.join(root, 'pnpm-lock.yaml'), 'utf8'),
  )
  if (!checkFunnelIsOff()) {
    console.log('Tailscale could not be asked about Funnel. Requests that come through it are refused.')
  }

  // Only this user can open it, and so the socket of the database in it.
  workDir = realpathSync(mkdtempSync(path.join(baseDir, 'kp-')))
  requireShortSocket(workDir)
  const inWorkDir = (...parts: string[]) => path.join(workDir!, ...parts)
  const appDir = inWorkDir('app')
  const home = inWorkDir('home')
  mkdirSync(home)
  const options = { cwd: appDir, env: childEnv(process.env, home) }
  for (const source of SOURCES) cpSync(path.join(root, source), path.join(appDir, source), { recursive: true })

  const unpack = async (download: Download, folder: string) => {
    const file = await fetchPackage(download, stopped.signal)
    const dir = inWorkDir(folder)
    mkdirSync(dir)
    writeFileSync(`${dir}.tgz`, file)
    await processes.run('/usr/bin/tar', ['-xzf', `${dir}.tgz`, '-C', dir, '--strip-components', '1'], options)
    rmSync(`${dir}.tgz`)
    return dir
  }
  console.log('Preview: getting pnpm, PostgreSQL and the packages')
  const [pnpmDir, postgresDir] = await Promise.all([unpack(pnpm, 'pnpm'), unpack(postgres, 'pg')])
  await processes.run(
    path.join(pnpmDir, 'pnpm'),
    ['install', '--frozen-lockfile', '--ignore-scripts', '--store-dir', inWorkDir('store')],
    { ...options, env: { ...options.env, CI: 'true' } },
  )

  // No service worker is built: it would stay in the browser under this address, and show this
  // version instead of the next preview.
  console.log('Preview: building the app')
  await processes.run(path.join(appDir, 'node_modules/.bin/react-router'), ['build'], options)

  console.log('Preview: making the database with made-up books')
  const dataDir = inWorkDir('data')
  await processes.run(
    path.join(postgresDir, 'native/bin/initdb'),
    ['-D', dataDir, '-U', 'postgres', '-A', 'trust', '--no-sync', '-E', 'UTF8', '--locale=C',
      '--locale-provider=builtin', '--builtin-locale=C.UTF-8'],
    options,
  )
  const database = processes.start(
    path.join(postgresDir, 'native/bin/postgres'),
    // A socket in the private folder and no network port. Nothing in it has to outlive a crash.
    ['-D', dataDir, '-k', workDir, '-c', 'listen_addresses=', '-c', 'fsync=off'],
    { ...options, endWith: 'SIGINT' },
  )
  database.on('exit', () => void stop(1))

  // From the copy, because only that has the packages.
  const load = (file: string) => import(pathToFileURL(path.join(appDir, file)).href) as Promise<unknown>
  const { createPool } = (await load('server/database.ts')) as typeof import('../server/database.ts')
  const { prepareDatabase, allowLocalPeople, asServerRole } = (await load(
    'scripts/prepare-database.ts',
  )) as typeof import('./prepare-database.ts')
  const { fillEmptyDatabase } = (await load('scripts/made-up-books.ts')) as typeof import('./made-up-books.ts')
  const { today } = (await load('app/data/dates.ts')) as typeof import('../app/data/dates.ts')

  const databaseUrl = `postgres://postgres:local-only@localhost/postgres?host=${encodeURIComponent(workDir)}`
  const pool = createPool(databaseUrl)
  try {
    for (let tries = 1; ; tries++) {
      try {
        await pool.query('select 1')
        break
      } catch (error) {
        if (tries === 100) throw error
        await sleep(200, undefined, { signal: stopped.signal })
      }
    }
    await prepareDatabase(pool)
    await allowLocalPeople(pool)
    if (!(await fillEmptyDatabase(pool, { today: today() }))) throw new Error('The new database is not empty.')
  } finally {
    await pool.end()
  }

  const server = processes.start(process.execPath, ['local/main.ts', '--with-client', '--preview'], {
    ...options,
    env: {
      ...options.env,
      DATABASE_URL: asServerRole(databaseUrl),
      PORT: String(port),
      LOCAL_SIGN_IN_CODE: code,
      // Tailscale Serve, which passes the address of the visitor on.
      TRUSTED_PROXIES: '1',
    },
  })
  server.on('exit', () => void stop(1))

  // No longer needed, and then there is less to delete at the end.
  await processes.run('/bin/rm', ['-rf', inWorkDir('store'), pnpmDir], { ...options, cwd: workDir })
}

try {
  await prepareAndStart()
} catch (error) {
  // While stopping, whatever was going on fails, and that is no news.
  if (!stopped.signal.aborted) console.error(error instanceof Error ? error.message : error)
  await stop(1)
}
