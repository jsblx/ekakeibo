import { afterEach, expect, test, vi } from 'vitest'
import { api } from '../../app/data/api.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

test('every change says which day it is where the person is, and a read does not', async () => {
  // The last evening of the month here, which can be the next month in UTC.
  vi.useFakeTimers({ now: new Date(2030, 0, 31, 23, 30), toFake: ['Date'] })
  const fetch = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })))
  vi.stubGlobal('fetch', fetch)
  await api('PATCH', 'budgets/1', { amount: '1' })
  await api('DELETE', 'budgets/1')
  await api('GET', 'budgets')
  expect(fetch.mock.calls.map((call) => (call as unknown as [string, RequestInit])[1].headers)).toEqual([
    { 'Content-Type': 'application/json', 'X-Today': '2030-01-31' },
    { 'X-Today': '2030-01-31' },
    {},
  ])
})
