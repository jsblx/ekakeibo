// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, test, vi, type Mock } from 'vitest'
import { DataContext } from '../../app/data/queries.ts'
import { SAMPLE_PERSON } from '../../app/data/sample/sharing.ts'
import { createSampleSource } from '../../app/data/sample/source.ts'
import { PersonContext } from '../../app/data/sharing.ts'
import More from '../../app/routes/more.tsx'
import Sharing from '../../app/routes/sharing.tsx'
import Transfers from '../../app/routes/transfers.tsx'

beforeEach(() => {
  // jsdom has no layout, so every row is given a height, and it cannot scroll or open dialogs.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(50)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }))
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
  // The sample books have no server.
  vi.stubGlobal('fetch', () => Promise.reject(new Error('The sample source asked the server.')))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** One of the pages with the sample books and the sample person, as the sample build shows it. */
function show(address: string) {
  const source = createSampleSource()
  const spies = { change: vi.spyOn(source, 'change'), signOut: vi.spyOn(source, 'signOut') }
  const router = createMemoryRouter(
    [
      { path: '/more', element: <More /> },
      { path: '/sharing', element: <Sharing /> },
      { path: '/transfers', element: <Transfers /> },
    ],
    { initialEntries: [address] },
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PersonContext value={{ person: SAMPLE_PERSON, refresh: () => Promise.resolve() }}>
        <DataContext value={source}>
          <RouterProvider router={router} />
        </DataContext>
      </PersonContext>
    </QueryClientProvider>,
  )
  return spies
}

const words = (element: Element | null | undefined) => element?.textContent?.replace(/\s+/g, ' ').trim()
const tableRow = (name: string) => words(screen.getByRole('button', { name }).closest('[role="row"]'))

function noError() {
  expect(screen.queryByRole('alert')).toBeNull()
  expect(screen.queryByText('Your data could not be loaded.')).toBeNull()
}

/** The call went through the source and came back, and nothing says that it went wrong. */
async function done(call: Mock<(...sent: never[]) => Promise<void>>, times = 1) {
  await waitFor(() => expect(call).toHaveBeenCalledTimes(times))
  await waitFor(() => expect(call.mock.settledResults.at(-1)?.type).toBe('fulfilled'))
  noError()
}

test('More names the accounts and the group, and the You row shows the sample person', async () => {
  show('/more')
  expect(await screen.findByText('6 accounts, 1 group')).toBeTruthy()
  expect(tableRow('Sample Person')).toContain('sample.person@example.com')
  noError()
})

test('on More, renaming and signing out finish without an error, and the person stays', async () => {
  const source = show('/more')
  await screen.findByText('6 accounts, 1 group')
  fireEvent.click(screen.getByRole('button', { name: 'Rename' }))
  const dialog = screen.getByRole('dialog', { name: 'Your name' })
  fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Somebody Else' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await done(source.change)
  expect(source.change).toHaveBeenCalledWith({ method: 'PATCH', path: 'me', body: { name: 'Somebody Else' } }, expect.anything())

  // The Anthropic key is kept for the browser, not for the person: signing out takes it away.
  localStorage.setItem('ekakeibo.anthropic-key', 'made-up-key')
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
  await done(source.signOut)
  await waitFor(() => expect(localStorage.getItem('ekakeibo.anthropic-key')).toBeNull())
  expect(tableRow('Sample Person')).toContain('sample.person@example.com')
})

test('Accounts and sharing shows the invitation, the accounts, the group and the person', async () => {
  show('/sharing')
  const accounts = await screen.findByRole('region', { name: 'Accounts' })
  noError()
  const invitation = screen.getByRole('region', { name: 'Invitations for you' })
  expect(words(invitation)).toContain('Lake cabin')
  expect(words(invitation)).toContain('From Kim Sample')
  expect(within(accounts).getAllByRole('row').length).toBeGreaterThanOrEqual(5)
  expect(tableRow('Everyday Chequing')).toContain('You and Robin Sample')
  expect(tableRow('Everyday Chequing')).toContain('C$')
  expect(tableRow('Peso Savings')).toContain('Only you')
  expect(tableRow('Joint Household')).toContain('Belongs to Robin Sample')
  const group = screen.getByRole('group', { name: 'Household' })
  expect(words(group)).toContain('Sample Person')
  expect(words(group)).toContain('robin.sample@example.com')
  expect(tableRow('Robin Sample')).toContain('Everyday Chequing')
  expect(tableRow('alex.sample@example.com')).toContain('Invited, not accepted yet')
  expect(words(screen.getByRole('region', { name: 'You' }))).toContain('sample.person@example.com')
})

test('on Accounts and sharing, a save closes its dialog without an error and changes nothing', async () => {
  const source = show('/sharing')
  await screen.findByRole('region', { name: 'Accounts' })
  fireEvent.click(screen.getByRole('button', { name: 'Rename group Household' }))
  const dialog = screen.getByRole('dialog', { name: 'Rename group' })
  fireEvent.change(within(dialog).getByRole('textbox'), { target: { value: 'Flat' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await done(source.change)
  expect(screen.getByRole('group', { name: 'Household' })).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Accept Lake cabin' }))
  await done(source.change, 2)
  expect(screen.getByRole('region', { name: 'Invitations for you' })).toBeTruthy()
})

test('on Accounts and sharing, both ways to sign out finish without an error, and the person stays', async () => {
  const source = show('/sharing')
  await screen.findByRole('region', { name: 'Accounts' })
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
  await done(source.signOut)
  await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Sign out on all devices' }).disabled).toBe(false))
  fireEvent.click(screen.getByRole('button', { name: 'Sign out on all devices' }))
  await done(source.signOut, 2)
  expect(source.signOut).toHaveBeenLastCalledWith('sign-out-everywhere')
  expect(words(screen.getByRole('region', { name: 'You' }))).toContain('Sample Person')
})

test('Transfers lists the one suggested pair, and pairing it finishes without an error', async () => {
  const source = show('/transfers')
  const pair = await screen.findByRole('button', { name: /^Pair: / })
  noError()
  expect(screen.getAllByText('1 to decide').length).toBeGreaterThan(0)
  expect(screen.getAllByRole('button', { name: /^Pair: / })).toHaveLength(1)
  expect(pair.getAttribute('aria-label')).toMatch(/^Pair: C\$[\d.]+ from Everyday Chequing to Rainy Day Savings, /)
  fireEvent.click(pair)
  await done(source.change)
  expect(screen.getAllByRole('button', { name: /^Pair: / })).toHaveLength(1)
})
