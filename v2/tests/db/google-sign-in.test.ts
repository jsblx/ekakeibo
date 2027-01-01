import { createSign, generateKeyPairSync, type KeyObject } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  GOOGLE_KEYS_URL,
  GOOGLE_SIGN_IN_URL,
  GOOGLE_TOKEN_URL,
  googleSignIn,
  readGoogleSettings,
  STATE_COOKIE,
} from '../../server/google-sign-in.ts'
import { SESSION_COOKIE } from '../../server/sign-in.ts'
import { createTestApp, randomAddress, type TestApp } from './test-app.ts'

// SECURITY TESTS. They must pass before a merge; never skip or loosen one.
//
// Sign-in with Google as the built server has it, with a made-up Google: a key pair made here and a
// fetch that serves its public key and the token answer. No network.

const CLIENT_ID = 'made-up-id.apps.googleusercontent.com'
const CLIENT_SECRET = 'made-up-secret'
const ORIGIN = 'https://money.example.com'
/** The clock of the server under test. */
const NOW = Date.UTC(2026, 0, 15, 12)

const newKey = () => generateKeyPairSync('rsa', { modulusLength: 2048 })
const google = newKey()
const stranger = newKey()

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')

function sign(claims: object, key: KeyObject = google.privateKey, header: object = { alg: 'RS256', kid: 'key-1', typ: 'JWT' }) {
  const text = `${encode(header)}.${encode(claims)}`
  return `${text}.${createSign('RSA-SHA256').update(text).sign(key).toString('base64url')}`
}

/** What the made-up Google answers at the token address, and what it was asked. */
let idToken = ''
let tokenRequests: URLSearchParams[] = []
let keyRequests = 0

const fakeFetch = ((input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  if (url === GOOGLE_KEYS_URL) {
    keyRequests++
    return Promise.resolve(Response.json({ keys: [{ ...google.publicKey.export({ format: 'jwk' }), kid: 'key-1', alg: 'RS256', use: 'sig' }] }))
  }
  if (url === GOOGLE_TOKEN_URL) {
    tokenRequests.push(new URLSearchParams(init?.body as string))
    return Promise.resolve(Response.json({ access_token: 'unused', id_token: idToken, token_type: 'Bearer' }))
  }
  return Promise.reject(new Error(`The test reached for ${url}`))
}) as typeof fetch

let t: TestApp
beforeAll(async () => {
  t = await createTestApp({
    signInMethods: [
      googleSignIn({
        clientId: CLIENT_ID,
        clientSecret: CLIENT_SECRET,
        publicOrigin: ORIGIN,
        fetch: fakeFetch,
        now: () => NOW,
      }),
    ],
  })
  await t.owner.query(`insert into ekakeibo.allowed_emails values ('listed@example.com')`)
})
afterAll(() => t?.drop())

const cookiesOf = (response: Response) => response.headers.getSetCookie()
const sessionOf = (response: Response) => cookiesOf(response).find((cookie) => cookie.startsWith(`${SESSION_COOKIE}=`) && !cookie.includes('Max-Age=0'))

/** A browser: goes to Google, and comes back with whatever the made-up Google signs. */
class Browser {
  headers = { Host: 'money.example.com', 'X-Forwarded-For': randomAddress() }
  cookies = new Map<string, string>()

  async request(path: string) {
    const cookie = [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ')
    const response = await t.app.request(`${ORIGIN}${path}`, { headers: { ...this.headers, ...(cookie ? { Cookie: cookie } : {}) } })
    for (const line of cookiesOf(response)) {
      const [name, value] = line.split(';')[0]!.split('=') as [string, string]
      if (line.includes('Max-Age=0')) this.cookies.delete(name)
      else this.cookies.set(name, value)
    }
    return response
  }

  /** The first half: to Google. Returns what the server sent along. */
  async start() {
    const response = await this.request(GOOGLE_SIGN_IN_URL)
    expect(response.status).toBe(302)
    return { response, to: new URL(response.headers.get('Location')!) }
  }

  /** The whole round trip. `claims` change what Google signs; `state` what the browser brings back. */
  async signIn(claims: Record<string, unknown>, { key, state }: { key?: KeyObject; state?: string } = {}) {
    const { to } = await this.start()
    idToken = sign(
      {
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        // Google's id for the account: one for each address here.
        sub: `sub-${String(claims.email).toLowerCase()}`,
        iat: NOW / 1000 - 10,
        exp: NOW / 1000 + 3600,
        nonce: to.searchParams.get('nonce'),
        email_verified: true,
        name: 'Made Up',
        ...claims,
      },
      key,
    )
    return this.callback(state ?? to.searchParams.get('state')!)
  }

  callback(state: string) {
    return this.request(`${GOOGLE_SIGN_IN_URL}/callback?${new URLSearchParams({ code: 'made-up-code', state })}`)
  }

  /** Whether an /api route gives this browser any data. */
  async getsData() {
    const response = await this.request('/api/accounts')
    if (response.status === 200) return true
    expect(response.status).toBe(401)
    expect(await response.json()).toEqual({ error: 'signed_out' })
    return false
  }
}

const logFor = async (email: string) =>
  (await t.owner.query<{ outcome: string }>('select outcome from ekakeibo.sign_in_log where email = $1 order by id', [email])).rows.map(
    (row) => row.outcome,
  )

/** No session cookie, no data, and the same page as after a sign-in that worked. */
async function expectNothing(browser: Browser, response: Response) {
  expect(response.status).toBe(200)
  expect(sessionOf(response)).toBeUndefined()
  expect(browser.cookies.has(SESSION_COOKIE)).toBe(false)
  expect(await browser.getsData()).toBe(false)
  const page = await response.text()
  expect(page).toContain('<meta http-equiv="refresh" content="0; url=/"')
  expect(page).not.toContain('<script')
}

test('a signed-out visitor gets nothing, and is sent to Google', async () => {
  const browser = new Browser()
  expect(await browser.getsData()).toBe(false)
  expect(await (await browser.request('/api/session')).json()).toEqual({
    person: null,
    signInMethods: [{ id: 'google', label: 'Google', url: GOOGLE_SIGN_IN_URL }],
  })

  const { response, to } = await browser.start()
  expect(to.origin + to.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
  const { state = '', nonce = '', ...rest } = Object.fromEntries(to.searchParams)
  expect(rest).toEqual({
    response_type: 'code',
    scope: 'openid email profile',
    client_id: CLIENT_ID,
    redirect_uri: `${ORIGIN}/api/sign-in/google/callback`,
  })
  expect(state).toMatch(/^[\w-]{43}$/)
  expect(nonce).toMatch(/^[\w-]{43}$/)
  expect(nonce).not.toBe(state)
  expect(to.href).not.toContain(CLIENT_SECRET)
  const [cookie] = cookiesOf(response)
  expect(cookie).toMatch(new RegExp(`^${STATE_COOKIE}=`))
  for (const part of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=600']) expect(cookie).toContain(part)
  expect(await browser.getsData()).toBe(false)

  // Coming back without having been at Google, or with nothing.
  await expectNothing(browser, await browser.request(`${GOOGLE_SIGN_IN_URL}/callback`))
  await expectNothing(new Browser(), await new Browser().callback('made-up-state'))
})

test('a listed address is signed in', async () => {
  const browser = new Browser()
  tokenRequests = []
  const response = await browser.signIn({ email: 'Listed@Example.com' })
  expect(response.status).toBe(200)
  const session = sessionOf(response)!
  for (const part of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) expect(session).toContain(part)
  // The cookie that held the state is gone.
  expect(browser.cookies.has(STATE_COOKIE)).toBe(false)
  const page = await response.text()
  expect(page).toContain('<meta http-equiv="refresh" content="0; url=/"')
  expect(page).toContain('<a href="/">')
  expect(page).not.toContain('<script')

  expect(await browser.getsData()).toBe(true)
  expect(await (await browser.request('/api/session')).json()).toMatchObject({ person: { email: 'listed@example.com', name: 'Made Up' } })
  expect(await logFor('listed@example.com')).toEqual(['signed_in'])
  expect(tokenRequests.map((request) => Object.fromEntries(request))).toEqual([
    {
      grant_type: 'authorization_code',
      code: 'made-up-code',
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      redirect_uri: `${ORIGIN}/api/sign-in/google/callback`,
    },
  ])
  // Google's keys are kept: the next sign-in does not ask for them again.
  const asked = keyRequests
  await new Browser().signIn({ email: 'listed@example.com' })
  expect(keyRequests).toBe(asked)
})

test('the person is known by the sub of Google, and the session says which identity opened it', async () => {
  await t.owner.query(`insert into ekakeibo.allowed_emails values ('sub@example.com')`)
  const identities = async () =>
    (
      await t.owner.query<Record<string, unknown>>(
        `select i.provider, i.subject, i.email, p.email as person,
           (select count(*)::int from ekakeibo.sessions s where s.identity_id = i.id and s.person_id = i.person_id) as sessions
         from ekakeibo.identities i join ekakeibo.people p on p.id = i.person_id
         where p.email = 'sub@example.com' order by i.created_at`,
      )
    ).rows
  await new Browser().signIn({ email: 'sub@example.com', sub: 'google-account-1' })
  const first = { provider: 'google', subject: 'google-account-1', email: 'sub@example.com', person: 'sub@example.com', sessions: 1 }
  expect(await identities()).toEqual([first])
  // Again: the same person and the same identity, with one more session.
  await new Browser().signIn({ email: 'sub@example.com', sub: 'google-account-1' })
  expect(await identities()).toEqual([{ ...first, sessions: 2 }])
  const { rows } = await t.owner.query(`select provider from ekakeibo.sign_in_log where email = 'sub@example.com'`)
  expect(rows).toEqual([{ provider: 'google' }, { provider: 'google' }])
})

test('a correctly signed token for an address not on the list gets nothing, and is in the log', async () => {
  const browser = new Browser()
  await expectNothing(browser, await browser.signIn({ email: 'not-listed@example.com' }))
  expect(await logFor('not-listed@example.com')).toEqual(['not_listed'])
})

describe('a token that fails a check gets nothing, also for a listed address, and is logged as refused', () => {
  test.each<[string, Record<string, unknown>, { key?: KeyObject }?]>([
    ['signed by another key', {}, { key: stranger.privateKey }],
    ['expired', { exp: NOW / 1000 - 1 }],
    ['for another audience', { aud: 'another-app.apps.googleusercontent.com' }],
    ['from a wrong issuer', { iss: 'https://accounts.example.com' }],
    ['with email_verified false', { email_verified: false }],
    ['with email_verified as text', { email_verified: 'true' }],
    ['without a sub', { sub: undefined }],
    ['with an empty sub', { sub: '' }],
    ['with a sub that is no text', { sub: 1234567890 }],
    ['with the nonce of another sign-in', { nonce: 'another' }],
  ])('%s', async (name, claims, options) => {
    const email = `${name.replaceAll(/\W+/g, '-')}@example.com`
    await t.owner.query('insert into ekakeibo.allowed_emails values ($1)', [email])
    const browser = new Browser()
    await expectNothing(browser, await browser.signIn({ email, ...claims }, options))
    expect(await logFor(email)).toEqual(['refused'])
    // The same address with nothing wrong is let in: only the check stood in the way.
    const other = new Browser()
    expect(sessionOf(await other.signIn({ email }))).toBeDefined()
  })

  test('not signed at all', async () => {
    await t.owner.query(`insert into ekakeibo.allowed_emails values ('unsigned@example.com')`)
    for (const header of [{ alg: 'none', kid: 'key-1' }, { alg: 'HS256', kid: 'key-1' }, { alg: 'RS256', kid: 'unknown' }]) {
      const browser = new Browser()
      const { to } = await browser.start()
      const claims = {
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        exp: NOW / 1000 + 3600,
        nonce: to.searchParams.get('nonce'),
        email: 'unsigned@example.com',
        email_verified: true,
      }
      idToken = header.alg === 'RS256' ? sign(claims, google.privateKey, header) : `${encode(header)}.${encode(claims)}.`
      await expectNothing(browser, await browser.callback(to.searchParams.get('state')!))
    }
    expect(await logFor('unsigned@example.com')).toEqual(['refused', 'refused', 'refused'])
  })

  test('without an address', async () => {
    const browser = new Browser()
    await expectNothing(browser, await browser.signIn({}))
  })
})

test('a wrong state gets nothing, and Google is not even asked', async () => {
  await t.owner.query(`insert into ekakeibo.allowed_emails values ('state@example.com')`)
  tokenRequests = []
  const browser = new Browser()
  await expectNothing(browser, await browser.signIn({ email: 'state@example.com' }, { state: 'made-up-state' }))
  // The state of somebody else's sign-in is as wrong.
  const other = new Browser()
  const { to } = await other.start()
  await expectNothing(browser, await browser.signIn({ email: 'state@example.com' }, { state: to.searchParams.get('state')! }))
  expect(tokenRequests).toEqual([])
  expect(await logFor('state@example.com')).toEqual([])
  // And a state works once: the cookie is cleared on the way back.
  const again = new Browser()
  const first = await again.start()
  idToken = 'not.a.token'
  await again.callback(first.to.searchParams.get('state')!)
  await expectNothing(again, await again.callback(first.to.searchParams.get('state')!))
})

describe('the settings', () => {
  const all = { GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: CLIENT_SECRET, PUBLIC_ORIGIN: `${ORIGIN}/` }

  test('are read from the environment', () => {
    expect(readGoogleSettings(all)).toEqual({ clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, publicOrigin: ORIGIN })
  })

  test.each(Object.keys(all))('without %s there is an error that names it', (name) => {
    expect(() => readGoogleSettings({ ...all, [name]: undefined })).toThrow(`${name} not set`)
    expect(() => readGoogleSettings({ ...all, [name]: ' ' })).toThrow(`${name} not set`)
  })
})
