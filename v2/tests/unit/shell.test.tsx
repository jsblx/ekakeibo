// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { ConnectionNotice } from '../../app/components/ConnectionNotice.tsx'
import { moreItems, Nav, useTabSwipe } from '../../app/components/Nav.tsx'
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

test('Net worth is listed only with the sample data', () => {
  const labels = (isSample: boolean) => moreItems(isSample).map(({ label }) => label)
  expect(labels(true)).toEqual(['Reports', 'Projects', 'Categories', 'Net worth', 'Import', 'Export'])
  expect(labels(false)).toEqual(['Reports', 'Projects', 'Categories', 'Import', 'Export'])
})

test('on a phone a swipe under the header goes to the page beside this one in the bar', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  function Page() {
    return (
      <div data-testid="page" {...useTabSwipe()}>
        <div data-hero>figure</div>
        <p>list</p>
      </div>
    )
  }
  const router = createMemoryRouter([{ path: '*', element: <Page /> }], { initialEntries: ['/budgets'] })
  render(<RouterProvider router={router} />)
  const swipe = async (on: Element, x: number, y = 0) => {
    fireEvent.touchStart(on, { touches: [{ clientX: 200, clientY: 300 }] })
    await act(() => fireEvent.touchEnd(on, { changedTouches: [{ clientX: 200 + x, clientY: 300 + y }] }))
    return router.state.location.pathname
  }
  // The figure is swiped for what it shows, and a finger that goes down scrolls.
  expect(await swipe(screen.getByText('figure'), -120)).toBe('/budgets')
  expect(await swipe(screen.getByText('list'), -120, 200)).toBe('/budgets')
  expect(await swipe(screen.getByText('list'), -120)).toBe('/cash-flow')
  expect(await swipe(screen.getByText('list'), 120)).toBe('/budgets')
  expect(await swipe(screen.getByText('list'), 120)).toBe('/')
  // Before the first is the last, and after the last the first.
  expect(await swipe(screen.getByText('list'), 120)).toBe('/more')
  expect(await swipe(screen.getByText('list'), -120)).toBe('/')
})

test('a finger that goes sideways takes the page with it, and one that goes down does not', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  function Page() {
    return (
      <div {...useTabSwipe()}>
        <nav>bar</nav>
        <main>
          <p>list</p>
        </main>
      </div>
    )
  }
  const router = createMemoryRouter([{ path: '*', element: <Page /> }], { initialEntries: ['/budgets'] })
  render(<RouterProvider router={router} />)
  const list = screen.getByText('list')
  const main = screen.getByRole('main')
  const to = (x: number, y: number) => fireEvent.touchMove(list, { touches: [{ clientX: 200 + x, clientY: 300 + y }] })

  fireEvent.touchStart(list, { touches: [{ clientX: 200, clientY: 300 }] })
  to(-4, 30)
  // Once it scrolls, it stays a scroll.
  to(-90, 40)
  expect(main.style.transform).toBe('')
  await act(() => fireEvent.touchEnd(list, { changedTouches: [{ clientX: 110, clientY: 340 }] }))
  expect(router.state.location.pathname).toBe('/budgets')

  fireEvent.touchStart(list, { touches: [{ clientX: 200, clientY: 300 }] })
  to(-6, 2)
  expect(main.style.transform).toBe('')
  to(-90, 5)
  expect(main.style.transform).toBe('translateX(-90px)')
  expect(screen.getByRole('navigation').style.transform).toBe('')
  // Nothing can slide here, so the page changes at once and nothing is left on it.
  await act(() => fireEvent.touchEnd(list, { changedTouches: [{ clientX: 110, clientY: 305 }] }))
  expect(main.style.transform).toBe('')
  expect(router.state.location.pathname).toBe('/cash-flow')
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

  test('reads the longer health answer, with commit and migration, as before', async () => {
    const answer = (database: string, migration: string | null, status: number) => () =>
      Promise.resolve(Response.json({ server: 'ok', database, commit: 'abc123', migration }, { status }))
    vi.stubGlobal('fetch', answer('ok', '0495', 200))
    expect(await fetchHealth()).toBe('ok')
    vi.stubGlobal('fetch', answer('unreachable', null, 503))
    expect(await fetchHealth()).toBe('database-unreachable')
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
