import { expect, test } from 'vitest'
import { readSettings } from '../../server/settings.ts'

/** Made up. */
const FULL = {
  DATABASE_URL: 'postgres://ekakeibo_app:made-up-password@db.example.com:5432/books',
  GOOGLE_CLIENT_ID: 'made-up-id.apps.googleusercontent.com',
  GOOGLE_CLIENT_SECRET: 'made-up-secret',
  PUBLIC_ORIGIN: 'https://money.example.com',
  HOST: '0.0.0.0',
  PORT: '8080',
  TRUSTED_PROXIES: '1',
}

const messageOf = (env: Record<string, string | undefined>) => {
  try {
    readSettings(env)
  } catch (error) {
    return (error as Error).message
  }
  throw new Error('These settings passed.')
}

test('a full set passes', () => {
  expect(readSettings(FULL)).toEqual({
    databaseUrl: FULL.DATABASE_URL,
    google: { clientId: FULL.GOOGLE_CLIENT_ID, clientSecret: FULL.GOOGLE_CLIENT_SECRET, publicOrigin: FULL.PUBLIC_ORIGIN },
    hostname: '0.0.0.0',
    port: 8080,
    trustedProxies: 1,
  })
})

test('the optional settings have defaults', () => {
  const required = { ...FULL, HOST: undefined, PORT: '', TRUSTED_PROXIES: undefined }
  expect(readSettings({ ...required, DATABASE_URL: 'postgresql://app@db.example.com/books', PUBLIC_ORIGIN: 'https://money.example.com/' })).toMatchObject({
    google: { publicOrigin: 'https://money.example.com' },
    hostname: '127.0.0.1',
    port: 4273,
    trustedProxies: 0,
  })
})

test.each(['DATABASE_URL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'PUBLIC_ORIGIN'])('without %s it stops and names it', (name) => {
  for (const value of [undefined, '', '  ']) {
    const message = messageOf({ ...FULL, [name]: value })
    expect(message).toContain(`${name} not set`)
    expect(message.match(/^- /gm)).toHaveLength(1)
  }
})

const MALFORMED: [string, string][] = [
  ['DATABASE_URL', 'mysql://app:bad-secret@db.example.com/books'],
  ['DATABASE_URL', 'db.example.com/bad-secret'],
  ['PUBLIC_ORIGIN', 'http://bad-secret.example.com'],
  ['PUBLIC_ORIGIN', 'https://money.example.com/bad-secret'],
  ['PUBLIC_ORIGIN', 'bad-secret.example.com'],
  ['PORT', '70000'],
  ['PORT', 'bad-secret'],
  ['PORT', '-1'],
  ['TRUSTED_PROXIES', '-1'],
  ['TRUSTED_PROXIES', '1.5'],
  ['TRUSTED_PROXIES', 'bad-secret'],
]

test.each(MALFORMED)('a malformed %s (%s) stops and is named', (name, value) => {
  const message = messageOf({ ...FULL, [name]: value })
  expect(message).toContain(`- ${name} must be`)
  expect(message.match(/^- /gm)).toHaveLength(1)
  expect(message).not.toContain(value)
})

test('one message names every problem and shows no value', () => {
  const env = {
    DATABASE_URL: 'mysql://app:first-secret@db.example.com/books',
    GOOGLE_CLIENT_ID: 'second-secret',
    GOOGLE_CLIENT_SECRET: undefined,
    PUBLIC_ORIGIN: 'http://third-secret.example.com/books',
    HOST: 'fourth-secret',
    PORT: 'fifth-secret',
    TRUSTED_PROXIES: 'sixth-secret',
  }
  const message = messageOf(env)
  for (const name of ['DATABASE_URL', 'GOOGLE_CLIENT_SECRET', 'PUBLIC_ORIGIN', 'PORT', 'TRUSTED_PROXIES']) expect(message).toContain(`- ${name} `)
  expect(message).not.toContain('GOOGLE_CLIENT_ID')
  expect(message).not.toMatch(/secret|mysql|books|example\.com\/|db\./)
})

test('nothing set names the four required settings', () => {
  expect(messageOf({}).match(/^- .*/gm)).toEqual([
    '- DATABASE_URL not set',
    '- GOOGLE_CLIENT_ID not set',
    '- GOOGLE_CLIENT_SECRET not set',
    '- PUBLIC_ORIGIN not set',
  ])
})

test('a valid origin is taken in its normalised form', () => {
  const originOf = (PUBLIC_ORIGIN: string) => readSettings({ ...FULL, PUBLIC_ORIGIN }).google.publicOrigin
  expect(originOf('https://Money.Example.com:443')).toBe('https://money.example.com')
  // What the Playwright web server passes.
  expect(originOf('http://127.0.0.1:4273')).toBe('http://127.0.0.1:4273')
  expect(originOf('http://localhost:4273')).toBe('http://localhost:4273')
})
