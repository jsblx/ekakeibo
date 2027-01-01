// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { SessionInfo } from '../../app/data/sharing-types.ts'
import App from '../../app/root.tsx'
import Sharing from '../../app/routes/sharing.tsx'
import Transactions from '../../app/routes/transactions.tsx'

// Every request about the session waits here until the test answers it or lets it fail.
let sessionRequests: { answer: (session: SessionInfo) => void; fail: () => void }[]

beforeEach(() => {
  vi.useFakeTimers()
  sessionRequests = []
  vi.stubGlobal('fetch', (url: string) => {
    if (url !== '/api/session') return Promise.reject(new TypeError('Failed to fetch'))
    return new Promise<Response>((resolve, reject) =>
      sessionRequests.push({
        answer: (session) => resolve(Response.json(session)),
        fail: () => reject(new TypeError('Failed to fetch')),
      }),
    )
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

async function settle(change: () => void) {
  change()
  // Long enough for the pages to stop trying again, too short for the next request about the session.
  await pass(5_000)
}

async function open(url: string) {
  const children = [
    { path: 'transactions', element: <Transactions /> },
    { path: 'sharing', element: <Sharing /> },
  ]
  const router = createMemoryRouter([{ path: '/', element: <App />, children }], { initialEntries: [url] })
  render(<RouterProvider router={router} />)
  await pass(0)
}

test('shows only the empty frame until the first answer', async () => {
  await open('/transactions')
  expect(sessionRequests).toHaveLength(1)
  expect(screen.getByRole('navigation', { name: 'Main' })).toBeTruthy()
  expect(screen.queryByRole('heading')).toBeNull()

  await settle(() => sessionRequests[0]!.answer({ person: null, signInMethods: [{ id: 'google', label: 'Google', url: '/api/sign-in' }] }))
  expect(screen.getByRole('link', { name: 'Sign in' })).toBeTruthy()
})

test('the page stays in place while the server is asked again and cannot be reached', async () => {
  await open('/transactions')
  await settle(() => sessionRequests[0]!.fail())
  // The field takes the place of the header once search is asked for.
  fireEvent.click(screen.getByRole('button', { name: 'Search and filter' }))
  const heading = screen.getByRole('heading', { name: 'Transactions' })
  expect(screen.getByRole('status').textContent).toContain('offline')
  const search = screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search descriptions' })
  fireEvent.change(search, { target: { value: 'rice' } })
  search.focus()
  await pass(5_000)
  const expectInPlace = () => {
    // The very same elements: new ones would have lost what was typed, the focus and what was dismissed.
    expect(screen.queryByRole('heading', { name: 'Transactions' })).toBe(heading)
    // The notice was said once and has gone away by itself.
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByRole('searchbox')).toBe(search)
    expect(search.value).toBe('rice')
    expect(document.activeElement).toBe(search)
    expect(screen.queryByText('Loading…')).toBeNull()
  }
  expectInPlace()

  const askAgain: (() => Promise<unknown>)[] = [
    () => pass(15_000),
    () => pass(15_000),
    // Coming back to the window asks at once.
    async () => {
      act(() => void window.dispatchEvent(new Event('visibilitychange')))
      await pass(0)
    },
  ]
  for (const [index, ask] of askAgain.entries()) {
    await ask()
    expect(sessionRequests).toHaveLength(index + 2)
    // While it is asked, which takes seconds when the connection to the database times out.
    await pass(1_000)
    expectInPlace()
    await settle(() => sessionRequests[index + 1]!.fail())
    expectInPlace()
  }

  // The first answer still replaces the page.
  await pass(15_000)
  await settle(() => sessionRequests.at(-1)!.answer({ person: null, signInMethods: [{ id: 'google', label: 'Google', url: '/api/sign-in' }] }))
  expect(screen.getByRole('link', { name: 'Sign in' })).toBeTruthy()
  expect(screen.queryByRole('searchbox')).toBeNull()
})

test('"Try again" on the sharing page leaves the page in place', async () => {
  await open('/sharing')
  await settle(() => sessionRequests[0]!.fail())
  const heading = screen.getByRole('heading', { name: 'Accounts and sharing' })
  const button = screen.getByRole('button', { name: 'Try again' })
  button.focus()
  await act(async () => {
    fireEvent.click(button)
    await vi.advanceTimersByTimeAsync(1_000)
  })
  expect(sessionRequests).toHaveLength(2)
  const expectInPlace = () => {
    expect(screen.queryByRole('heading', { name: 'Accounts and sharing' })).toBe(heading)
    expect(screen.queryByRole('button', { name: 'Try again' })).toBe(button)
    expect(document.activeElement).toBe(button)
  }
  expectInPlace()
  await settle(() => sessionRequests[1]!.fail())
  expectInPlace()
})
