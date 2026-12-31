import { afterEach, describe, expect, test, vi } from 'vitest'
import { privateAddress } from '../../scripts/tailscale.ts'
import { createApp } from '../../server/app.ts'
import { DatabaseUnavailable, type Database } from '../../server/database.ts'
import { normalizeEmail } from '../../server/input.ts'
import { addressKey, clientAddress } from '../../server/request.ts'

afterEach(() => vi.restoreAllMocks())

describe('the address of a visitor', () => {
  test.each([
    ['without a proxy, the connection counts', '10.0.0.1', '1.2.3.4', 0, '10.0.0.1'],
    ['with a proxy, what the proxy saw', '127.0.0.1', '1.2.3.4', 1, '1.2.3.4'],
    ['not what the visitor put before it', '127.0.0.1', '6.6.6.6, 1.2.3.4', 1, '1.2.3.4'],
    ['with two proxies, what the first saw', '127.0.0.1', '6.6.6.6, 1.2.3.4, 10.0.0.2', 2, '1.2.3.4'],
    ['without the header, the connection', '127.0.0.1', undefined, 1, '127.0.0.1'],
    ['IPv4 written as IPv6', '::ffff:10.0.0.1', undefined, 0, '10.0.0.1'],
    ['nothing that is not an address', '127.0.0.1', 'nonsense', 1, null],
    ['no zone, which the database does not take', 'fe80::1%en0', undefined, 0, null],
    ['nothing known', undefined, undefined, 0, null],
  ])('%s', (_, connection, forwarded, proxies, expected) => {
    expect(clientAddress(connection, forwarded, proxies)).toBe(expected)
  })

  test.each([
    ['1.2.3.4', '1.2.3.4'],
    ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2'],
    ['2001:0DB8:1:2::9', '2001:db8:1:2'],
    ['2001:db8::1', '2001:db8:0:0'],
    ['::1', '0:0:0:0'],
    [null, 'unknown'],
  ])('limits for %s count by %s', (address, expected) => {
    expect(addressKey(address)).toBe(expected)
  })
})

test.each([
  [' Alex@Example.com ', 'alex@example.com'],
  ['alex', null],
  ['a b@example.com', null],
  ['a@b@example.com', null],
  ['a\0@example.com', null],
  [`${'x'.repeat(250)}@example.com`, null],
  [undefined, null],
])('the email address %j becomes %j', (value, expected) => {
  expect(normalizeEmail(value)).toBe(expected)
})

describe('when the database fails', () => {
  const failing = (error: Error): Database => ({
    query: () => Promise.reject(error),
    check: () => Promise.reject(error),
    highestMigration: () => Promise.reject(error),
    asPerson: () => Promise.reject(error),
  })

  test.each([
    [new DatabaseUnavailable('password of user x is wrong'), 503, 'unavailable'],
    [new Error('relation "secret" does not exist'), 500, 'internal'],
  ])('the client does not learn why: %s', async (error, status, code) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const database = failing(error)
    const response = await createApp({ checkDatabase: database.check, database }).request('/api/accounts')
    expect(response.status).toBe(status)
    expect(await response.json()).toEqual({ error: code })
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(log).toHaveBeenCalledOnce()
  })
})

describe('the address for phones', () => {
  const status = { BackendState: 'Running', Self: { DNSName: 'mac.example.ts.net.' }, CertDomains: ['mac.example.ts.net'] }

  test('is the private one of this computer in the tailnet', () => {
    expect(privateAddress(status, null, 443, 5275)).toEqual({ url: 'https://mac.example.ts.net', isOpen: false })
    expect(privateAddress(status, {}, 8443, 5275)).toEqual({ url: 'https://mac.example.ts.net:8443', isOpen: false })
  })

  const open = (proxy: string, port = 443, host = 'mac.example.ts.net') => ({
    TCP: { [port]: { HTTPS: true } },
    Web: { [`${host}:${port}`]: { Handlers: { '/': { Proxy: proxy } } } },
  })
  const ours = open('http://127.0.0.1:5275')

  test('is used as it is if it is open already and leads to the server for phones', () => {
    expect(privateAddress(status, ours, 443, 5275)).toEqual({ url: 'https://mac.example.ts.net', isOpen: true })
    expect(privateAddress(status, open('http://127.0.0.1:5276', 8443), 8443, 5276)).toEqual({
      url: 'https://mac.example.ts.net:8443',
      isOpen: true,
    })
    // Held open by a "tailscale serve" in some window.
    expect(privateAddress(status, { Foreground: { session: ours } }, 443, 5275).isOpen).toBe(true)
  })

  test('does not mind what other ports serve', () => {
    const other = open('http://127.0.0.1:3000', 8443)
    expect(privateAddress(status, other, 443, 5275).isOpen).toBe(false)
    expect(
      privateAddress(status, { TCP: { ...ours.TCP, ...other.TCP }, Web: { ...ours.Web, ...other.Web } }, 443, 5275).isOpen,
    ).toBe(true)
  })

  test.each([
    ['another port', open('http://127.0.0.1:3000')],
    ['a port that only starts the same', open('http://127.0.0.1:52750')],
    ['another computer', open('http://10.0.0.5:5275')],
    ['a path of the server', open('http://127.0.0.1:5275/api')],
    ['the server, under an old name of this computer', open('http://127.0.0.1:5275', 443, 'old.example.ts.net')],
    ['a text', { ...ours, Web: { 'mac.example.ts.net:443': { Handlers: { '/': { Text: 'Hello' } } } } }],
    ['only a part of the site', { ...ours, Web: { 'mac.example.ts.net:443': { Handlers: { '/app': { Proxy: 'http://127.0.0.1:5275' } } } } }],
    [
      'the server and something beside it',
      {
        ...ours,
        Web: {
          'mac.example.ts.net:443': {
            Handlers: { '/': { Proxy: 'http://127.0.0.1:5275' }, '/files': { Path: '/tmp' } },
          },
        },
      },
    ],
    ['plain TCP', { TCP: { 443: { TCPForward: '127.0.0.1:5275' } } }],
    ['HTTP without the S', { ...ours, TCP: { 443: { HTTP: true } } }],
    ['the server, and something else from another window', { ...ours, Foreground: { session: open('http://127.0.0.1:3000') } }],
    ['something else from another window only', { Foreground: { session: open('http://127.0.0.1:3000') } }],
  ])('is refused if the port leads to %s', (_, serve) => {
    expect(() => privateAddress(status, serve, 443, 5275)).toThrow(/something else on port 443, not only http:\/\/127\.0\.0\.1:5275/)
  })

  test('is refused if anything on this computer is public', () => {
    const funnel = { AllowFunnel: { 'mac.example.ts.net:443': true } }
    expect(() => privateAddress(status, funnel, 443, 5275)).toThrow('public')
    expect(() => privateAddress(status, { ...ours, ...funnel }, 443, 5275)).toThrow('public')
    expect(() => privateAddress(status, { ...ours, Foreground: { session: funnel } }, 443, 5275)).toThrow('public')
  })

  test('is refused if the port is taken, or Tailscale is not ready', () => {
    expect(() => privateAddress(status, { TCP: { 443: {} } }, 443, 5275)).toThrow('V2_TAILNET_PORT')
    expect(() => privateAddress({ ...status, BackendState: 'Stopped' }, null, 443, 5275)).toThrow('not connected')
    expect(() => privateAddress({ ...status, CertDomains: null }, null, 443, 5275)).toThrow('HTTPS')
  })
})
