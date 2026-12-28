import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  childEnv, fetchPackage, pnpmFor, postgresFor, readPreviewSettings, requireShortSocket,
} from '../../scripts/preview-setup.ts'
import { refuseFunnel } from '../../scripts/tailscale.ts'

const root = path.resolve(import.meta.dirname, '../..')
let dir: string
let started: ChildProcess | undefined

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'ekakeibo-preview-'))
})
afterEach(() => {
  started?.kill('SIGKILL')
  started = undefined
  rmSync(dir, { recursive: true, force: true })
  vi.unstubAllGlobals()
})

const good = { PREVIEW: '1', PORT: '4599', HOST: '127.0.0.1', PREVIEW_CODE: ' k7-Secret ', HOME: '/private/home', TMPDIR: '/tmp/p' }

describe('settings', () => {
  test('are taken as they are given, and the shorter folder is used', () => {
    expect(readPreviewSettings(good)).toEqual({ port: 4599, code: 'k7-Secret', baseDir: '/tmp/p' })
  })

  test.each([
    ['PREVIEW', undefined],
    ['PREVIEW', '0'],
    ['PREVIEW_CODE', undefined],
    ['PREVIEW_CODE', ''],
    ['PREVIEW_CODE', '  '],
    ['HOST', undefined],
    ['HOST', '0.0.0.0'],
    ['PORT', undefined],
    ['PORT', '0'],
    ['PORT', '70000'],
    ['PORT', '80a'],
    ['HOME', undefined],
    ['TMPDIR', ''],
    ['TMPDIR', 'tmp'],
  ])('%s = %j is refused, by name', (name, value) => {
    expect(() => readPreviewSettings({ ...good, [name]: value })).toThrow(name)
  })

  test('the command itself refuses an empty code and leaves nothing behind', () => {
    const result = spawnSync(process.execPath, ['scripts/preview.ts'], {
      cwd: root,
      encoding: 'utf8',
      env: { ...good, PATH: process.env.PATH, PREVIEW_CODE: '', HOME: dir, TMPDIR: dir },
    })
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('PREVIEW_CODE is empty')
    expect(readdirSync(dir)).toEqual([])
  })

  test('a folder that is too long for the socket of the database is refused', () => {
    expect(() => requireShortSocket(`/${'a'.repeat(88)}`)).not.toThrow()
    expect(() => requireShortSocket(`/${'a'.repeat(89)}`)).toThrow('too long')
  })

  test('the programs get neither the code nor a database or token from outside', () => {
    const env = childEnv({ ...good, DATABASE_URL: 'postgres://real', NPM_TOKEN: 'x', LANG: 'en' }, '/p/home')
    expect(env).toEqual({ LANG: 'en', PATH: expect.any(String) as string, HOME: '/p/home', TMPDIR: '/p/home' })
  })
})

describe('downloads', () => {
  const file = Buffer.from('a package')
  const integrity = `sha512-${createHash('sha512').update(file).digest('base64')}`

  test('only the exact file that was named is taken', async () => {
    const fetch = vi.fn(() => Promise.resolve(new Response(file)))
    vi.stubGlobal('fetch', fetch)
    const download = { name: '@a/b', version: '1.2.3', integrity }
    expect(await fetchPackage(download)).toEqual(file)
    expect(fetch).toHaveBeenCalledWith('https://registry.npmjs.org/@a/b/-/b-1.2.3.tgz', { signal: undefined })
    await expect(fetchPackage({ ...download, integrity: 'sha512-other' })).rejects.toThrow('fingerprint')
  })

  test('pnpm is the one of package.json, with the fingerprint of the lock file', () => {
    const packageJson = readFileSync(path.join(root, 'package.json'), 'utf8')
    const lockFile = readFileSync(path.join(root, 'pnpm-lock.yaml'), 'utf8')
    const pnpm = pnpmFor('darwin-arm64', packageJson, lockFile)
    expect(`pnpm@${pnpm.version}`).toBe((JSON.parse(packageJson) as { packageManager: string }).packageManager)
    expect(lockFile).toContain(`'@pnpm/exe.darwin-arm64@${pnpm.version}':\n    resolution: {integrity: ${pnpm.integrity}}`)
    expect(() => pnpmFor('darwin-arm64', '{"packageManager":"pnpm@1.0.0"}', lockFile)).toThrow('no pnpm 1.0.0')
  })

  test('PostgreSQL has the main version of the other modes', () => {
    const settings = readFileSync(path.join(root, 'scripts/local-settings.ts'), 'utf8')
    const main = postgresFor('darwin-arm64').version.split('.')[0]
    expect(settings).toContain(`postgres:${main}-alpine`)
    expect(() => postgresFor('win32-x64')).toThrow('win32-x64')
  })
})

test('Funnel is refused, also when only a session in the foreground has it', () => {
  const funnel = { AllowFunnel: { 'mac.example.ts.net:443': true } }
  expect(() => refuseFunnel(null)).not.toThrow()
  expect(() => refuseFunnel({ AllowFunnel: { 'mac.example.ts.net:443': false } })).not.toThrow()
  expect(() => refuseFunnel(funnel)).toThrow('Funnel is on')
  expect(() => refuseFunnel({ Foreground: { a: funnel } })).toThrow('Funnel is on')
})

describe('the programs that were started', () => {
  const isRunning = (pid: number) => {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }

  /** Writes a command that starts two programs, one of which does not listen to SIGTERM, and stops them on SIGTERM. Returns how to start it. */
  function writeCommand() {
    const child = path.join(dir, 'child.mjs')
    writeFileSync(
      child,
      `if (process.argv[2] === 'deaf') process.on('SIGTERM', () => undefined)
       setInterval(() => undefined, 1000)
       console.log('pid ' + process.pid)`,
    )
    const command = path.join(dir, 'command.mjs')
    writeFileSync(
      command,
      `import { createProcesses } from ${JSON.stringify(path.join(root, 'scripts/processes.ts'))}
       const processes = createProcesses({ patience: 300 })
       const options = { cwd: ${JSON.stringify(dir)}, env: {} }
       processes.start(process.execPath, [${JSON.stringify(child)}, process.argv[2]], options)
       processes.start(process.execPath, [${JSON.stringify(child)}], options)
       process.on('SIGTERM', () => void processes.stop().then(() => process.exit(0)))`,
    )
    return async (kind: string) => {
      let output = ''
      started = spawn(process.execPath, [command, kind], { stdio: ['ignore', 'pipe', 'inherit'] })
      started.stdout!.on('data', (data) => (output += String(data)))
      const pids = () => [...output.matchAll(/pid (\d+)\n/g)].map((match) => Number(match[1]))
      await expect.poll(() => pids().length, { timeout: 10_000 }).toBe(2)
      return pids()
    }
  }

  test('are gone when the command has ended, also one that does not listen', async () => {
    const pids = await writeCommand()('deaf')
    const ended = new Promise((resolve) => started!.once('exit', resolve))
    started!.kill('SIGTERM')
    expect(await ended).toBe(0)
    expect(pids.filter(isRunning)).toEqual([])
  }, 20_000)

  test('end too when the command is killed and can do nothing itself', async () => {
    const pids = await writeCommand()('usual')
    started!.kill('SIGKILL')
    await expect.poll(() => pids.filter(isRunning), { timeout: 10_000 }).toEqual([])
  }, 20_000)
})
