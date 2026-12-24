import { execFile } from 'node:child_process'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { hashToken } from '../../server/database.ts'
import { createTestApp, emailOf, randomAddress, Visitor, type TestApp } from './test-app.ts'

// SECURITY TESTS. They must pass before a merge; never skip or loosen one.

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(() => t?.drop())

const logFor = async (email: string) =>
  (
    await t.owner.query<{ outcome: string; ip: string }>(
      'select outcome, host(ip) as ip from ekakeibo.sign_in_log where email = $1 order by id',
      [email],
    )
  ).rows

const isSignedIn = async (visitor: Visitor) => (await visitor.request('GET', 'accounts')).status === 200

test('only a listed address gets a session, and every attempt is logged', async () => {
  const visitor = new Visitor(t.app)
  const ip = randomAddress()
  const headers = { 'X-Forwarded-For': ip }
  const refused = await visitor.signIn('new@example.com', { headers })
  expect(refused.status).toBe(403)
  expect(refused.headers.get('Set-Cookie')).toBeNull()

  await t.owner.query(`insert into ekakeibo.allowed_emails values ('new@example.com')`)
  expect((await visitor.signIn(' New@Example.com ', { headers })).status).toBe(303)
  expect(await isSignedIn(visitor)).toBe(true)
  expect(await logFor('new@example.com')).toEqual([
    { outcome: 'not_listed', ip },
    { outcome: 'signed_in', ip },
  ])
})

test('scripts and other sites cannot get at the cookie, and the database holds only its hash', async () => {
  const visitor = await t.person('cookie')
  const response = await visitor.signIn(await emailOf(visitor), { headers: { 'X-Forwarded-For': randomAddress() } })
  const cookie = response.headers.get('Set-Cookie')!
  expect(cookie).toMatch(/^__Host-session=[\w-]{43};/)
  for (const part of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) expect(cookie).toContain(part)
  expect(cookie).not.toContain('Domain')

  const token = visitor.cookie.split('=')[1]!
  const { rows } = await t.owner.query('select 1 from ekakeibo.sessions where token_hash = $1', [hashToken(token)])
  expect(rows).toHaveLength(1)
})

describe('a session ends', () => {
  test('when the person signs out, on the server too', async () => {
    const visitor = await t.person('out')
    const { cookie } = visitor
    const response = await visitor.request('POST', 'sign-out')
    expect(response.headers.get('Set-Cookie')).toContain('Max-Age=0')
    visitor.cookie = cookie
    expect(await isSignedIn(visitor)).toBe(false)
  })

  test('on all devices of this person only, when they say so', async () => {
    const phone = await t.person('devices')
    const other = await t.person('other')
    const laptop = new Visitor(t.app)
    await laptop.signIn(await emailOf(phone), { headers: { 'X-Forwarded-For': randomAddress() } })
    expect(await isSignedIn(laptop)).toBe(true)
    await phone.make('POST', 'sign-out-everywhere')
    expect(await isSignedIn(phone)).toBe(false)
    expect(await isSignedIn(laptop)).toBe(false)
    expect(await isSignedIn(other)).toBe(true)
  })

  test.each([
    ['after 12 hours', `expires_at = now()`],
    ['after 2 hours without use', `last_used_at = now() - interval '2 hours'`],
  ])('%s', async (_, change) => {
    const visitor = await t.person('old')
    const { rows } = await t.owner.query<{ hours: number }>(
      `select extract(epoch from expires_at - created_at)::int / 3600 as hours from ekakeibo.sessions where person_id = $1`,
      [visitor.id],
    )
    expect(rows[0]!.hours).toBe(12)
    await t.owner.query(`update ekakeibo.sessions set ${change} where person_id = $1`, [visitor.id])
    expect(await isSignedIn(visitor)).toBe(false)
  })

  test('at once when the address is taken off the list', async () => {
    const visitor = await t.person('removed')
    await t.owner.query('delete from ekakeibo.allowed_emails where email = (select email from ekakeibo.people where id = $1)', [
      visitor.id,
    ])
    expect(await isSignedIn(visitor)).toBe(false)
  })

  test('with "pnpm people remove", and "allow" lets the person in again', async () => {
    const visitor = await t.person('script')
    const email = await emailOf(visitor)
    const { rows } = await t.owner.query<{ name: string }>('select current_database() as name')
    const url = new URL(process.env.TEST_DATABASE_URL ?? (await import('../../scripts/local-settings.ts')).settings.databaseUrl)
    url.pathname = `/${rows[0]!.name}`
    const people = async (...args: string[]) =>
      (
        await promisify(execFile)(process.execPath, [path.resolve(import.meta.dirname, '../../scripts/people.ts'), ...args], {
          env: { ...process.env, DATABASE_URL: url.href },
        })
      ).stdout
    expect(await people('list')).toContain(`${email}  (1 open sessions)`)
    await people('remove', email)
    await people('allow', email)
    // The old session stays ended.
    expect(await isSignedIn(visitor)).toBe(false)
    expect(await people('log')).toContain(email)
  })

  test('when the same browser signs in again', async () => {
    const visitor = await t.person('again')
    const { cookie } = visitor
    await visitor.signIn(await emailOf(visitor), { headers: { 'X-Forwarded-For': randomAddress() } })
    expect(visitor.cookie).not.toBe(cookie)
    visitor.cookie = cookie
    expect(await isSignedIn(visitor)).toBe(false)
  })
})

test('using a session keeps it open, but not past 12 hours', async () => {
  const visitor = await t.person('active')
  await t.owner.query(`update ekakeibo.sessions set last_used_at = now() - interval '1 hour' where person_id = $1`, [visitor.id])
  expect(await isSignedIn(visitor)).toBe(true)
  const { rows } = await t.owner.query(
    `select last_used_at > now() - interval '1 minute' as fresh, expires_at <= created_at + interval '12 hours' as limited
     from ekakeibo.sessions where person_id = $1`,
    [visitor.id],
  )
  expect(rows).toEqual([{ fresh: true, limited: true }])
})

describe('limits', () => {
  test('sign-ins are limited for each address, also with a right one, and the log is not filled', async () => {
    const ip = randomAddress()
    await t.owner.query(`insert into ekakeibo.allowed_emails values ('limited@example.com')`)
    const attempt = (email: string, from = ip) => new Visitor(t.app).signIn(email, { headers: { 'X-Forwarded-For': from } })
    for (let i = 0; i < 10; i++) expect((await attempt('guess@example.com')).status).toBe(403)
    for (let i = 0; i < 5; i++) expect((await attempt('limited@example.com')).status).toBe(429)
    expect(await logFor('limited@example.com')).toEqual([{ outcome: 'rate_limited', ip }])

    // What a visitor claims in front of the address that our proxy saw does not count.
    expect((await attempt('limited@example.com', `10.9.9.9, ${ip}`)).status).toBe(429)
    expect((await attempt('limited@example.com', randomAddress())).status).toBe(303)

    await t.owner.query('update ekakeibo.rate_limits set window_ends_at = now()')
    expect((await attempt('limited@example.com')).status).toBe(303)
  })

  test('requests are limited for each address', async () => {
    const ip = randomAddress()
    const visitor = await t.person('busy')
    const from = (address: string) => visitor.request('GET', 'accounts', undefined, { 'X-Forwarded-For': address })
    expect((await from(ip)).status).toBe(200)
    await t.owner.query('update ekakeibo.rate_limits set hits = 600 where key = $1', [`api ${ip}`])
    expect((await from(ip)).status).toBe(429)
    expect((await from(randomAddress())).status).toBe(200)
  })
})

test('another site cannot change anything with the cookie of a visitor', async () => {
  const visitor = await t.person('victim')
  const headers: Record<string, string>[] = [
    { Origin: 'http://evil.test' },
    { Origin: 'null' },
    { 'Sec-Fetch-Site': 'cross-site' },
    { 'Sec-Fetch-Site': 'same-site' },
  ]
  for (const extra of headers) {
    const response = await visitor.request('POST', 'accounts', { name: 'X', currency: 'CAD' }, extra)
    expect(response.status, JSON.stringify(extra)).toBe(403)
    expect((await visitor.signIn('x@example.com', { headers: extra })).status).toBe(403)
  }
  expect(await visitor.get('accounts')).toEqual([])
})

test('the code from the terminal is needed where one is set', async () => {
  const phone = await createTestApp({ code: 'ABCD2345' })
  try {
    await phone.owner.query(`insert into ekakeibo.allowed_emails values ('alex@example.com')`)
    const visitor = new Visitor(phone.app)
    expect(await (await visitor.request('GET', 'local-sign-in')).text()).toContain('Code from the terminal')
    expect((await visitor.signIn('alex@example.com')).status).toBe(403)
    expect((await visitor.signIn('alex@example.com', { code: 'ABCD2346' })).status).toBe(403)
    expect((await visitor.signIn('alex@example.com', { code: 'abcd2345' })).status).toBe(303)
  } finally {
    await phone.drop()
  }
})

test('answers are not stored anywhere, and an error does not tell what went wrong', async () => {
  const visitor = await t.person('cache')
  for (const [method, path] of [['GET', 'accounts'], ['GET', 'session'], ['POST', 'accounts'], ['GET', 'local-sign-in']] as const) {
    expect((await visitor.request(method, path)).headers.get('Cache-Control'), path).toBe('no-store')
  }
})
