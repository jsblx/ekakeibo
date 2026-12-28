import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

// "pnpm phone" and "pnpm dev" as a whole. Nothing is started and no real Tailscale is asked: what
// they would run is only written down.

const HOST = 'mac.example.ts.net'
const status = { BackendState: 'Running', Self: { DNSName: `${HOST}.` }, CertDomains: [HOST] }
const open = (target: string, port = 443) => ({
  TCP: { [port]: { HTTPS: true } },
  Web: { [`${HOST}:${port}`]: { Handlers: { '/': { Proxy: target } } } },
})

const { argv } = process
let serve: object | null
let started: { args: string[]; env: Record<string, string> }[]
let built: boolean
let output: string
const fillEmptyDatabase = vi.fn()
const startDatabase = vi.fn()

const signals = ['SIGINT', 'SIGTERM'] as const
let listeners: NodeJS.SignalsListener[][]

beforeEach(() => {
  serve = null
  started = []
  built = false
  output = ''
  listeners = signals.map((signal) => process.listeners(signal))
  fillEmptyDatabase.mockReset().mockResolvedValue(undefined)
  startDatabase.mockReset().mockResolvedValue(false)
  for (const name of ['V2_PHONE_PORT', 'V2_TAILNET_PORT']) vi.stubEnv(name, undefined)
  const write = (...parts: unknown[]) => void (output += `${parts.join(' ')}\n`)
  vi.spyOn(console, 'log').mockImplementation(write)
  vi.spyOn(console, 'error').mockImplementation(write)
  vi.spyOn(process, 'exit').mockImplementation((code) => {
    output += `exit ${code}\n`
    return undefined as never
  })
  vi.resetModules()
  vi.doMock('node:child_process', () => ({
    execFileSync: (_file: string, args: string[]) => {
      if (args[0] === 'status') return JSON.stringify(status)
      if (args.join(' ') === 'serve status --json') return JSON.stringify(serve)
      if (args.join(' ') !== '--run build') throw new Error(`Not expected: ${args.join(' ')}`)
      built = true
      return ''
    },
    spawn: (_file: string, args: string[], { env }: { env: Record<string, string> }) => {
      started.push({ args, env })
      return Object.assign(new EventEmitter(), { kill: () => true })
    },
  }))
  vi.doMock('../../server/database.ts', () => ({ createPool: () => ({ end: () => Promise.resolve() }) }))
  vi.doMock('../../scripts/local-database.ts', () => ({ startDatabase, stopDatabase: () => undefined }))
  vi.doMock('../../scripts/made-up-books.ts', () => ({ fillEmptyDatabase, OWNER: 'alex@example.com' }))
  vi.doMock('../../scripts/prepare-database.ts', () => ({
    LOCAL_PEOPLE: [],
    prepareDatabase: () => Promise.resolve([]),
    allowLocalPeople: () => Promise.resolve(),
    asServerRole: (url: string) => url,
  }))
})

afterEach(() => {
  process.argv = argv
  signals.forEach((signal, i) => {
    for (const listener of process.listeners(signal)) {
      if (!listeners[i]!.includes(listener)) process.off(signal, listener)
    }
  })
  for (const file of ['server/database', 'scripts/local-database', 'scripts/made-up-books', 'scripts/prepare-database']) {
    vi.doUnmock(`../../${file}.ts`)
  }
  vi.doUnmock('node:child_process')
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

async function start(...options: string[]) {
  process.argv = ['node', 'scripts/dev.ts', ...options]
  await import('../../scripts/dev.ts')
}

const commands = () => started.map(({ args }) => args.join(' '))
const SERVER = 'local/main.ts --with-client'

/** The server runs on the port, and the printed code is the one that it asks for. */
function expectServer(port: string, url: string) {
  const { env } = started.find(({ args }) => args.join(' ') === SERVER)!
  expect(env.PORT).toBe(port)
  expect(env.LOCAL_SIGN_IN_CODE).toMatch(/^[A-Z2-9]{8}$/)
  expect(output).toContain(`open ${url}\nCode for signing in: ${env.LOCAL_SIGN_IN_CODE}\n`)
}

test('an address that is open already is used, without "tailscale serve"', async () => {
  serve = open('http://127.0.0.1:5275')
  await start('--phone')
  expect(built).toBe(true)
  expect(commands()).toEqual([SERVER])
  expectServer('5275', `https://${HOST}`)
  expect(output).not.toContain('exit')
})

test('the ports can be set', async () => {
  vi.stubEnv('V2_PHONE_PORT', '5276')
  vi.stubEnv('V2_TAILNET_PORT', '8443')
  serve = open('http://127.0.0.1:5276', 8443)
  await start('--phone')
  expect(commands()).toEqual([SERVER])
  expectServer('5276', `https://${HOST}:8443`)
})

test('an address that is not open is opened as long as the app runs', async () => {
  await start('--phone')
  expect(commands()).toEqual([SERVER, 'serve --https=443 http://127.0.0.1:5275'])
  expectServer('5275', `https://${HOST}`)
})

test.each([
  ['the port serves something else', open('http://127.0.0.1:3000'), 'something else on port 443'],
  ['Funnel is on', { ...open('http://127.0.0.1:5275'), AllowFunnel: { [`${HOST}:443`]: true } }, 'Funnel is on'],
])('nothing is started if %s', async (_, served, message) => {
  serve = served
  await start('--phone')
  expect(output).toContain(message)
  expect(output).toContain('exit 1')
  expect(startDatabase).not.toHaveBeenCalled()
  expect(fillEmptyDatabase).not.toHaveBeenCalled()
  expect(built).toBe(false)
  expect(started).toEqual([])
})

test('only the phone mode fills an empty database, before the server starts', async () => {
  fillEmptyDatabase.mockImplementation(() => {
    expect(started).toEqual([])
    return Promise.resolve({ transactions: 1 })
  })
  await start('--phone')
  expect(fillEmptyDatabase).toHaveBeenCalledOnce()
  expect(output).toContain('made-up ones. They belong to alex@example.com')

  vi.resetModules()
  fillEmptyDatabase.mockClear()
  await start()
  expect(fillEmptyDatabase).not.toHaveBeenCalled()
  expect(output).toContain('pnpm db:seed')
})

test('the phone mode says nothing about made-up records if there were others', async () => {
  await start('--phone')
  expect(fillEmptyDatabase).toHaveBeenCalledOnce()
  expect(output).not.toContain('made-up ones')
})
