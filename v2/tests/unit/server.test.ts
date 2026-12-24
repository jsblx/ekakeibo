import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest'
import { createApp } from '../../server/app.ts'

let clientDir: string

beforeAll(async () => {
  clientDir = await mkdtemp(path.join(tmpdir(), 'ekakeibo-client-'))
  await mkdir(path.join(clientDir, 'assets'))
  await writeFile(path.join(clientDir, 'index.html'), '<title>shell</title>')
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
    expect(await response.json()).toEqual({ server: 'ok', database: 'ok' })
  })

  test('reports a missing database without giving away the reason', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const checkDatabase = () => Promise.reject(new Error('password of user x is wrong'))
    const response = await createApp({ checkDatabase }).request('/api/health')
    expect(response.status).toBe(503)
    expect(await response.json()).toEqual({ server: 'ok', database: 'unreachable' })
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
