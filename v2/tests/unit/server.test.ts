import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { createApp } from '../../server/app.ts'

let clientDir: string

/** As a build writes them: scripts inside the page, one of them a module, and one from a file. */
const INLINE = ['window.__context = {"a":1};', '\nimport "/assets/app-abc123.js";\n', 'window.__context.close();']
const SHELL = `<!DOCTYPE html><html><head><title>shell</title></head><body><script>${INLINE[0]}</script><script type="module" async="">${INLINE[1]}</script><script src="/assets/app-abc123.js"></script><script>${INLINE[2]}</script></body></html>`

beforeAll(async () => {
  clientDir = await mkdtemp(path.join(tmpdir(), 'ekakeibo-client-'))
  await mkdir(path.join(clientDir, 'assets'))
  await writeFile(path.join(clientDir, 'index.html'), SHELL)
  await writeFile(path.join(clientDir, 'sw.js'), '// worker')
  await writeFile(path.join(clientDir, 'assets/app-abc123.js'), '// app')
})
afterAll(() => rm(clientDir, { recursive: true }))
afterEach(() => vi.restoreAllMocks())

const working = () => Promise.resolve()

describe('API', () => {
  test('reports a working database', async () => {
    const response = await createApp({ checkDatabase: working }).request('/api/health')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ server: 'ok', database: 'ok', commit: 'dev', migration: null })
  })

  test('reports the number of the highest applied migration and nothing more', async () => {
    const checkDatabase = () => Promise.resolve('0494_drop_notes.sql')
    const response = await createApp({ checkDatabase }).request('/api/health')
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ server: 'ok', database: 'ok', commit: 'dev', migration: '0494' })
  })

  test('reports a missing database without giving away the reason', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const checkDatabase = () => Promise.reject(new Error('password of user x is wrong'))
    const response = await createApp({ checkDatabase }).request('/api/health')
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ server: 'ok', database: 'unreachable', commit: 'dev', migration: null })
    expect(log).toHaveBeenCalledOnce()
  })

  test.each(['/api/health', '/api/unknown'])('forbids storing the answer of %s', async (url) => {
    const response = await createApp({ checkDatabase: working, clientDir }).request(url)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
  })

  test('answers an unknown API path with 404, not with the app', async () => {
    const response = await createApp({ checkDatabase: working, clientDir }).request('/api/unknown')
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ error: 'not_found' })
  })
})

describe('built client', () => {
  const get = (url: string) => createApp({ checkDatabase: working, clientDir }).request(url)

  test('serves the app for a page address', async () => {
    const response = await get('/budgets')
    expect(response.status).toBe(200)
    expect(await response.text()).toContain('shell')
    expect(response.headers.get('X-Frame-Options')).toBe('SAMEORIGIN')
  })

  test.each([
    ['/', 'no-cache'],
    ['/budgets', 'no-cache'],
    ['/sw.js', 'no-cache'],
    ['/assets/app-abc123.js', 'public, max-age=31536000, immutable'],
  ])('sends the right cache header for %s', async (url, expected) => {
    expect((await get(url)).headers.get('Cache-Control')).toBe(expected)
  })

  test('answers a missing asset with 404 that is not kept', async () => {
    const response = await get('/assets/gone.js')
    expect(response.status).toBe(404)
    expect(response.headers.get('Cache-Control')).toBe('no-cache')
  })
})

// SECURITY TEST. It must pass before a merge; never skip or loosen it.
describe('Content-Security-Policy', () => {
  const app = () => createApp({ checkDatabase: working, clientDir })
  const policyOf = async (url: string) => (await app().request(url)).headers.get('Content-Security-Policy') ?? ''
  const directives = (policy: string): Record<string, string[]> =>
    Object.fromEntries(
      policy.split(';').map((part): [string, string[]] => {
        const [name = '', ...values] = part.trim().split(' ')
        return [name, values]
      }),
    )

  test.each(['/', '/budgets', '/sw.js', '/assets/app-abc123.js', '/assets/gone.js', '/api/health', '/api/unknown'])(
    'is sent with the answer for %s',
    async (url) => {
      const policy = await policyOf(url)
      expect(policy).toContain("default-src 'self'")
      expect(policy).not.toMatch(/unsafe-inline|unsafe-eval/)
    },
  )

  test('allows our own origin only, and nothing inside a page but the scripts of index.html', async () => {
    const policy = await policyOf('/budgets')
    expect(policy).not.toMatch(/unsafe-inline|unsafe-eval|https?:|\*/)
    const { 'script-src': scripts, ...others } = directives(policy)
    expect(others).toEqual({
      'default-src': ["'self'"],
      'style-src': ["'self'"],
      'img-src': ["'self'"],
      'font-src': ["'self'"],
      'connect-src': ["'self'"],
      'worker-src': ["'self'"],
      'manifest-src': ["'self'"],
      'object-src': ["'none'"],
      'base-uri': ["'self'"],
      'form-action': ["'self'"],
      'frame-ancestors': ["'none'"],
    })

    // The hashes are those of the inline scripts of the page that is served, each one and no other.
    const served = await (await app().request('/budgets')).text()
    const bodies = [...served.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((match) => match[1] ?? '')
    expect(bodies).toEqual(INLINE)
    const hashes = bodies.map((body) => `'sha256-${createHash('sha256').update(body).digest('base64')}'`)
    expect(scripts).toEqual(["'self'", ...hashes])
  })

  test('is not sent in development, where Vite serves the client', async () => {
    const response = await createApp({ checkDatabase: working }).request('/api/health')
    expect(response.headers.get('Content-Security-Policy')).toBeNull()
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
  })
})
