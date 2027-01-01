import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { Hono } from 'hono'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { requirePreviewSession } from '../../local/preview-guard.ts'
import { localSignIn } from '../../local/sign-in.ts'
import { createApp } from '../../server/app.ts'
import { createTestApp, randomAddress, type TestApp } from './test-app.ts'

// SECURITY TEST. A preview serves nothing before its code was typed, and nothing to other sites or
// through Tailscale Funnel.

const HOST = 'mac.example.ts.net'
const CODE = 'k7-Secret'
let t: TestApp
let app: Hono
let clientDir: string

beforeAll(async () => {
  clientDir = await mkdtemp(path.join(tmpdir(), 'ekakeibo-client-'))
  await mkdir(path.join(clientDir, 'assets'))
  await writeFile(path.join(clientDir, 'index.html'), '<title>the client</title>')
  await writeFile(path.join(clientDir, 'assets/app-abc123.js'), '// the client')
  t = await createTestApp()
  await t.owner.query(`insert into ekakeibo.allowed_emails values ('alex@example.com')`)
  app = createApp({
    checkDatabase: t.database.check,
    database: t.database,
    signInMethods: [localSignIn({ code: CODE, email: 'alex@example.com', codeLabel: 'Preview code' })],
    clientDir,
    trustedProxies: 1,
    guard: requirePreviewSession,
  })
})
afterAll(async () => {
  await t?.drop()
  await rm(clientDir, { recursive: true })
})

const ask = (url: string, { method = 'GET', headers = {}, body }: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
  app.request(`https://${HOST}${url}`, {
    method,
    headers: { Host: HOST, 'X-Forwarded-For': randomAddress(), ...headers },
    body,
  })

const signIn = (code: string, headers: Record<string, string> = {}) =>
  ask('/api/local-sign-in', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: `https://${HOST}`, ...headers },
    body: new URLSearchParams({ email: 'alex@example.com', code }).toString(),
  })

async function cookie() {
  const response = await signIn(CODE)
  expect(response.status).toBe(303)
  return response.headers.get('Set-Cookie')!.split(';')[0]!
}

test.each<Record<string, string>>([{}, { Cookie: '__Host-session=made-up' }])('without a session there is only the question for the code (%j)', async (headers) => {
  for (const url of ['/', '/index.html', '/budgets', '/assets/app-abc123.js', '/sw.js']) {
    const response = await ask(url, { headers })
    expect(response.status, url).toBe(303)
    expect(response.headers.get('Location'), url).toBe('/api/local-sign-in')
    expect(response.headers.get('Cache-Control'), url).toBe('no-store')
    expect(await response.text(), url).toBe('')
  }
  for (const url of ['/api/health', '/api/accounts', '/api/unknown']) {
    expect((await ask(url, { headers })).status, url).toBe(401)
  }
  expect((await ask('/api/groups', { method: 'POST', headers: { ...headers, Origin: `https://${HOST}` } })).status).toBe(401)
  // The app asks this when a session has ended, to show the way back.
  expect(await (await ask('/api/session', { headers })).json()).toEqual({ person: null, signInMethods: [{ id: 'local', label: 'a test account', url: '/api/local-sign-in' }] })

  const page = await ask('/api/local-sign-in', { headers })
  expect(page.status).toBe(200)
  const text = await page.text()
  expect(text).toContain('Preview code')
  expect(text).toContain('value="alex@example.com"')
  expect(text).not.toContain(CODE)
})

test('only the right code opens the preview, as it was given', async () => {
  for (const code of ['', 'k7-Secre', 'K7-SECRET', 'k7-secret']) {
    const response = await signIn(code)
    expect(response.status, code).toBe(403)
    expect(response.headers.get('Set-Cookie'), code).toBeNull()
  }
  const headers = { Cookie: await cookie() }
  expect(await (await ask('/', { headers })).text()).toContain('the client')
  expect(await (await ask('/assets/app-abc123.js', { headers })).text()).toContain('the client')
  expect((await ask('/api/accounts', { headers })).status).toBe(200)

  expect((await ask('/api/sign-out', { method: 'POST', headers: { ...headers, Origin: `https://${HOST}` } })).status).toBe(204)
  expect((await ask('/', { headers })).status).toBe(303)
})

test('this computer and the names of a tailnet are accepted, other names are not', async () => {
  const headers = { Cookie: await cookie() }
  for (const host of [HOST, `${HOST}:8443`, '127.0.0.1:4599', 'localhost:4599']) {
    expect((await ask('/', { headers: { ...headers, Host: host } })).status, host).toBe(200)
  }
  for (const host of ['evil.test', 'ts.net.evil.test', 'evilts.net', '127.0.0.1.evil.test', `${HOST}@evil.test`, '']) {
    expect((await ask('/', { headers: { ...headers, Host: host } })).status, host).toBe(403)
  }
})

test('another site gets nothing and changes nothing, even with a session', async () => {
  const headers = { Cookie: await cookie() }
  for (const extra of [{ Origin: 'https://evil.test' }, { Origin: 'null' }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }] as Record<string, string>[]) {
    expect((await ask('/api/groups', { method: 'POST', headers: { ...headers, ...extra } })).status, JSON.stringify(extra)).toBe(403)
  }
  expect((await signIn(CODE, { Origin: 'https://evil.test' })).status).toBe(403)
  const embedded = { ...headers, 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors' }
  expect((await ask('/api/accounts', { headers: embedded })).status).toBe(403)
  // A link in a message.
  const link = { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate' }
  expect((await ask('/', { headers: link })).status).toBe(303)
})

test('what comes through Funnel is refused, also with a session and the right code', async () => {
  const funnel = { 'Tailscale-Funnel-Request': '?1' }
  expect((await ask('/', { headers: { ...funnel, Cookie: await cookie() } })).status).toBe(403)
  expect((await ask('/api/local-sign-in', { headers: funnel })).status).toBe(403)
  expect((await signIn(CODE, funnel)).status).toBe(403)
})
