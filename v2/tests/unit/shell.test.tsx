// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { ConnectionNotice } from '../../app/components/ConnectionNotice.tsx'
import { Nav } from '../../app/components/Nav.tsx'
import { fetchHealth } from '../../app/data/health.ts'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

test('the navigation marks the current page', () => {
  const router = createMemoryRouter([{ path: '*', element: <Nav /> }], { initialEntries: ['/cash-flow'] })
  render(<RouterProvider router={router} />)
  expect(screen.getAllByRole('link').map((link) => link.textContent)).toEqual([
    'Home',
    'Budgets',
    'Cash Flow',
    'Transactions',
    'Reports',
    'Projects',
    'Categories',
    'Import',
    'Export',
    'More',
  ])
  expect(screen.getByRole('link', { current: 'page' }).textContent).toBe('Cash Flow')
})

describe('connection notice', () => {
  const renderNotice = (fetchStub: () => Promise<Response>) => {
    vi.stubGlobal('fetch', vi.fn(fetchStub))
    const client = new QueryClient()
    render(
      <QueryClientProvider client={client}>
        <ConnectionNotice />
      </QueryClientProvider>,
    )
    return client
  }

  test('says when the database cannot be reached', async () => {
    renderNotice(() => Promise.resolve(Response.json({ database: 'unreachable' }, { status: 503 })))
    expect((await screen.findByRole('status')).textContent).toContain('database cannot be reached')
  })

  test('says when there is no connection', async () => {
    renderNotice(() => Promise.reject(new TypeError('Failed to fetch')))
    expect((await screen.findByRole('status')).textContent).toContain('offline')
  })

  test('goes away by itself after some time', async () => {
    vi.useFakeTimers()
    try {
      renderNotice(() => Promise.reject(new TypeError('Failed to fetch')))
      await act(() => vi.advanceTimersByTimeAsync(1_000))
      expect(screen.getByRole('status').textContent).toContain('offline')
      await act(() => vi.advanceTimersByTimeAsync(6_000))
      expect(screen.queryByRole('status')).toBeNull()
      // Asked again and still no connection: nothing new to say.
      await act(() => vi.advanceTimersByTimeAsync(20_000))
      expect(screen.queryByRole('status')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  test('stays away when all is well', async () => {
    const client = renderNotice(() => Promise.resolve(Response.json({ database: 'ok' })))
    await vi.waitFor(() => expect(client.getQueryData(['health'])).toBe('ok'))
    expect(screen.queryByRole('status')).toBeNull()
  })

  test('takes an answer that is not from the server as no connection', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('<html>Hotel Wi-Fi</html>')))
    expect(await fetchHealth()).toBe('server-unreachable')
  })
})

test('the offer of a new version goes away by itself after some time', async () => {
  vi.resetModules()
  vi.stubEnv('PROD', true)
  vi.doMock('../../app/service-worker.ts', () => ({
    watchForUpdate: (onUpdate: (apply: () => void) => void) => {
      onUpdate(() => undefined)
      return () => undefined
    },
  }))
  vi.useFakeTimers()
  try {
    const { UpdatePrompt } = await import('../../app/components/UpdatePrompt.tsx')
    render(<UpdatePrompt />)
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(screen.getByRole('status').textContent).toContain('A new version is ready.')
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(screen.queryByRole('status')).toBeNull()
  } finally {
    vi.useRealTimers()
    vi.unstubAllEnvs()
    vi.doUnmock('../../app/service-worker.ts')
  }
})
