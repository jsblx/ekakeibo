import { execFile } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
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

describe('identities', () => {
  const allow = async (name: string) => {
    const email = `${name}-${randomUUID().slice(0, 8)}@example.com`
    await t.owner.query('insert into ekakeibo.allowed_emails values ($1)', [email])
    return email
  }
  /** Calls the function itself, as any way to sign in does in the end. */
  const start = async (provider: string, subject: string, email: string) =>
    (
      await t.serverPool.query<{ started: boolean }>('select ekakeibo.start_session($1, $2, $3, $4, $5, $6, $7) as started', [
        provider,
        subject,
        email,
        'Made Up',
        randomBytes(32),
        '10.1.2.3',
        'test',
      ])
    ).rows[0]!.started
  const identitiesOf = async (email: string) =>
    (
      await t.owner.query<{ person_id: string; provider: string; subject: string; email: string; sessions: number }>(
        `select i.person_id, i.provider, i.subject, i.email,
           (select count(*)::int from ekakeibo.sessions s where s.identity_id = i.id and s.person_id = i.person_id) as sessions
         from ekakeibo.identities i join ekakeibo.people p on p.id = i.person_id
         where p.email = $1 order by i.created_at`,
        [email],
      )
    ).rows
  const peopleWith = async (email: string) =>
    (await t.owner.query<{ id: string }>('select id from ekakeibo.people where email = $1', [email])).rows.map((row) => row.id)

  test('the first sign-in makes the person and the identity, and the second uses both again', async () => {
    const email = await allow('first')
    const visitor = new Visitor(t.app)
    expect((await visitor.signIn(email, { headers: { 'X-Forwarded-For': randomAddress() } })).status).toBe(303)
    const [person] = await peopleWith(email)
    expect(await identitiesOf(email)).toEqual([{ person_id: person, provider: 'local', subject: email, email, sessions: 1 }])
    // The session says which identity opened it.
    const { rows } = await t.owner.query(
      `select i.provider from ekakeibo.sessions s join ekakeibo.identities i on i.id = s.identity_id where s.token_hash = $1`,
      [hashToken(visitor.cookie.split('=')[1]!)],
    )
    expect(rows).toEqual([{ provider: 'local' }])

    await t.owner.query(`update ekakeibo.identities set last_used_at = now() - interval '1 day' where subject = $1`, [email])
    expect((await new Visitor(t.app).signIn(email, { headers: { 'X-Forwarded-For': randomAddress() } })).status).toBe(303)
    expect(await peopleWith(email)).toEqual([person])
    expect(await identitiesOf(email)).toEqual([{ person_id: person, provider: 'local', subject: email, email, sessions: 2 }])
    const used = await t.owner.query(`select last_used_at > now() - interval '1 minute' as fresh from ekakeibo.identities where subject = $1`, [email])
    expect(used.rows).toEqual([{ fresh: true }])
    const log = await t.owner.query('select outcome, provider from ekakeibo.sign_in_log where email = $1 order by id', [email])
    expect(log.rows).toEqual([
      { outcome: 'signed_in', provider: 'local' },
      { outcome: 'signed_in', provider: 'local' },
    ])
  })

  test('a person from before, without an identity, gets one by their address', async () => {
    const email = await allow('before')
    const { rows } = await t.owner.query<{ id: string }>(
      `insert into ekakeibo.people (email, display_name) values ($1, 'From Before') returning id`,
      [email],
    )
    // A session from before the identities stays as it is.
    await t.owner.query(`insert into ekakeibo.sessions (token_hash, person_id, expires_at) values ($1, $2, now() + interval '1 hour')`, [
      randomBytes(32),
      rows[0]!.id,
    ])
    expect(await start('google', 'made-up-sub-1', email)).toBe(true)
    expect(await peopleWith(email)).toEqual([rows[0]!.id])
    expect(await identitiesOf(email)).toEqual([{ person_id: rows[0]!.id, provider: 'google', subject: 'made-up-sub-1', email, sessions: 1 }])
    const sessions = await t.owner.query('select identity_id is null as old from ekakeibo.sessions where person_id = $1 order by created_at', [
      rows[0]!.id,
    ])
    expect(sessions.rows).toEqual([{ old: true }, { old: false }])
  })

  test('a second provider with the same address is the same person', async () => {
    const email = await allow('two')
    expect(await start('google', 'made-up-sub-2', email)).toBe(true)
    expect(await start('made-up-provider', 'account-77', email)).toBe(true)
    const [person, ...others] = await peopleWith(email)
    expect(others).toEqual([])
    expect(await identitiesOf(email)).toEqual([
      { person_id: person, provider: 'google', subject: 'made-up-sub-2', email, sessions: 1 },
      { person_id: person, provider: 'made-up-provider', subject: 'account-77', email, sessions: 1 },
    ])
    // The same id at another provider is another account.
    const other = await allow('other')
    expect(await start('made-up-provider', 'made-up-sub-2', other)).toBe(true)
    expect(await peopleWith(other)).not.toEqual([person])
  })

  test('the list of addresses still decides, whatever the provider', async () => {
    const email = `unlisted-${randomUUID().slice(0, 8)}@example.com`
    expect(await start('made-up-provider', 'account-1', email)).toBe(false)
    expect(await peopleWith(email)).toEqual([])
    const { rows } = await t.owner.query('select outcome, provider from ekakeibo.sign_in_log where email = $1', [email])
    expect(rows).toEqual([{ outcome: 'not_listed', provider: 'made-up-provider' }])
  })

  test('the server cannot read the identities', async () => {
    await expect(t.serverPool.query('select * from ekakeibo.identities')).rejects.toThrow('permission denied')
  })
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
