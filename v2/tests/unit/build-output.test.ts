import { execFileSync, spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { build } from 'vite'
import { afterAll, beforeAll, expect, test } from 'vitest'

// SECURITY TEST. It must pass before a merge; never skip or loosen it.
//
// Local development has a test-only sign-in that believes whoever comes. It must not be in a build:
// not switched off, but absent. So this makes a real build and looks at the result.

const root = path.resolve(import.meta.dirname, '../..')
const buildRoot = path.join(root, 'build')
let dir: string
let server: ChildProcess | undefined

/** Text that is in the test-only sign-in, whatever a bundler does to the names in the code. */
const MARKS = ['local-sign-in', 'Test-only sign-in', 'Code from the terminal', 'LOCAL_SIGN_IN_CODE']
/** From the made-up data for tests. */
const SAMPLE_MARKS = ['Jeepney']

const contentOf = (folder: string) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(path.join(entry.parentPath, entry.name), 'latin1'))
    .join('\n')

beforeAll(() => {
  // Inside v2/, so that the built server finds its packages. Not where "pnpm build" puts its result.
  mkdirSync(buildRoot, { recursive: true })
  dir = mkdtempSync(path.join(buildRoot, 'check-'))
  // The same commands as in "pnpm build", taken from there.
  const { scripts } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    scripts: { build: string }
  }
  execFileSync('/bin/sh', ['-c', scripts.build], {
    cwd: root,
    encoding: 'utf8',
    env: {
      ...process.env,
      // Vitest sets these for itself; a real build has neither.
      NODE_ENV: undefined,
      VITEST: undefined,
      PATH: `${path.join(root, 'node_modules/.bin')}:${process.env.PATH}`,
      V2_BUILD_DIR: path.relative(root, dir),
    },
  })
}, 120_000)

afterAll(() => {
  server?.kill()
  rmSync(dir, { recursive: true, force: true })
  try {
    // Only if there is no other build in it.
    rmdirSync(buildRoot)
  } catch {
    // There is one.
  }
})

test('the build has the app and the server, and no test-only sign-in', () => {
  const client = contentOf(path.join(dir, 'client'))
  const server = contentOf(path.join(dir, 'server'))
  // It is the real thing that is searched here.
  expect(client).toContain('Accounts and sharing')
  expect(server).toContain('__Host-session')
  for (const mark of [...MARKS, ...SAMPLE_MARKS]) expect(client + server, mark).not.toContain(mark)
  // Net worth is only in the build with sample data: neither its entry nor its page is here.
  expect(client).not.toContain('Net worth')
  // The preview of the sign-in page too: no address, no entry under More, no page.
  for (const mark of ['sign-in-preview', 'Sign-in page (preview)', 'Sign-in works only in production'])
    expect(client + server, mark).not.toContain(mark)
})

test('this search would find the test-only sign-in', async () => {
  const outDir = path.join(dir, 'with-local-sign-in')
  await build({
    root,
    configFile: false,
    publicDir: false,
    logLevel: 'silent',
    build: { ssr: 'local/main.ts', outDir },
  })
  const content = contentOf(outDir)
  for (const mark of MARKS) expect(content, mark).toContain(mark)
})

/** Made up: the built server does not start without them. */
const GOOGLE_SETTINGS = {
  GOOGLE_CLIENT_ID: 'made-up-id.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'made-up-secret',
  PUBLIC_ORIGIN: 'https://money.example.com',
}

test.each(Object.keys(GOOGLE_SETTINGS))('the built server does not start without %s', (name) => {
  const result = spawnSync(process.execPath, [path.join(dir, 'server/main.js')], {
    encoding: 'utf8',
    timeout: 10_000,
    env: {
      ...process.env,
      ...GOOGLE_SETTINGS,
      [name]: name === 'PUBLIC_ORIGIN' ? undefined : ' ',
      DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none',
      PORT: '0',
    },
  })
  expect(result.status).not.toBe(0)
  expect(result.stderr).toContain(`${name} not set`)
  expect(result.stdout).not.toContain('Server listening')
})

test('the built server has no test-only sign-in, whatever its settings say', async () => {
  const port = 20_000 + Math.floor(Math.random() * 20_000)
  let output = ''
  server = spawn(process.execPath, [path.join(dir, 'server/main.js')], {
    env: {
      ...process.env,
      ...GOOGLE_SETTINGS,
      NODE_ENV: 'development',
      LOCAL_SIGN_IN_CODE: 'ABCD2345',
      DATABASE_URL: 'postgres://nobody@127.0.0.1:1/none',
      PORT: String(port),
    },
  })
  server.stdout!.on('data', (data) => (output += String(data)))
  server.stderr!.on('data', (data) => (output += String(data)))
  await expect.poll(() => output, { timeout: 10_000 }).toContain('Server listening')

  const origin = `http://127.0.0.1:${port}`
  expect(await (await fetch(`${origin}/`)).text()).toContain('<html')
  for (const method of ['GET', 'POST']) {
    const response = await fetch(`${origin}/api/local-sign-in`, {
      method,
      headers: { Origin: origin },
      body: method === 'POST' ? new URLSearchParams({ email: 'alex@example.com', code: 'ABCD2345' }) : undefined,
      redirect: 'manual',
    })
    // 503, because without a database nothing under /api is answered. What counts: no page, no session.
    expect([404, 503]).toContain(response.status)
    expect(response.headers.get('Set-Cookie')).toBeNull()
    expect(await response.text()).not.toContain('<form')
  }
}, 20_000)
