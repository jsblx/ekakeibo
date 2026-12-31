// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import Export from '../../app/routes/export.tsx'
import { DataContext } from '../../app/data/queries.ts'
import { moreFromServer } from '../more-from-server.ts'

const api = vi.hoisted(() => ({ apiFile: vi.fn() }))
const accounts = vi.hoisted(() => ({
  data: undefined as { currency: string; isMine: boolean }[] | undefined,
  isError: false,
  refetch: vi.fn(),
}))
vi.mock('../../app/data/api.ts', async (actual) => ({ ...(await actual<object>()), apiFile: api.apiFile }))
vi.mock('../../app/data/sharing.ts', () => ({ useAccountDetails: () => ({ ...accounts }) }))

beforeEach(() => {
  api.apiFile.mockReset()
  accounts.refetch.mockReset()
  accounts.isError = false
  // Somebody else's CAD account is shared with them; their own are in USD and PHP.
  accounts.data = [
    { currency: 'CAD', isMine: false },
    { currency: 'USD', isMine: true },
    { currency: 'PHP', isMine: true },
  ]
  // jsdom does not open dialogs.
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open')
  }
})
afterEach(cleanup)

function page() {
  const client = new QueryClient()
  const tree = () => (
    <QueryClientProvider client={client}>
      <DataContext value={moreFromServer()}>
        <MemoryRouter>
          <Export />
        </MemoryRouter>
      </DataContext>
    </QueryClientProvider>
  )
  const view = render(tree())
  return { again: () => view.rerender(tree()) }
}

const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const group = () => screen.getByRole('group', { name: 'Currency' })
const currencies = () => within(group()).getAllByRole<HTMLButtonElement>('button')
const currencyButton = (code: string) => within(group()).getByRole<HTMLButtonElement>('button', { name: code })
const choose = (code: string) => fireEvent.click(currencyButton(code))
const pressed = () => currencies().map((one) => `${one.textContent} ${one.getAttribute('aria-pressed')}`)
const chosen = (code: string) => ['CAD', 'PHP', 'USD'].map((one) => `${one} ${one === code}`)

/** A download that goes on until it is made to fail. */
function slowDownload() {
  let fail: (error: Error) => void = () => {}
  api.apiFile.mockReturnValue(new Promise((_, reject) => (fail = reject)))
  return async (message: string) => {
    await waitFor(() => expect(api.apiFile).toHaveBeenCalled())
    fail(new Error(message))
  }
}

test('the first currency is one the person has an account of their own in', () => {
  page()
  expect(pressed()).toEqual(chosen('PHP'))
  expect(button('Download PHP file')).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Back to More' }).getAttribute('href')).toBe('/more')
})

test('without an account of their own, the first currency is the first in the list', () => {
  accounts.data = [{ currency: 'USD', isMine: false }]
  page()
  expect(pressed()).toEqual(chosen('CAD'))
})

test('choosing another currency changes what is downloaded', async () => {
  api.apiFile.mockReturnValue(new Promise(() => {}))
  page()
  choose('USD')
  expect(pressed()).toEqual(chosen('USD'))
  expect(screen.queryByRole('button', { name: 'Download PHP file' })).toBeNull()
  fireEvent.click(button('Download USD file'))
  await waitFor(() => expect(api.apiFile).toHaveBeenCalled())
  expect(String(api.apiFile.mock.calls[0]![0])).toContain('currency=USD')
})

test('nothing can be chosen or started during a download, and a failure says why until another is chosen', async () => {
  const fail = slowDownload()
  page()
  fireEvent.click(button('Download PHP file'))
  await screen.findByRole('button', { name: 'Preparing…' })
  expect(button('Preparing…').disabled).toBe(true)
  expect(currencies().map((one) => one.disabled)).toEqual([true, true, true])

  await fail('Too many requests.')
  expect((await screen.findByRole('alert')).textContent).toBe('Too many requests.')
  expect(currencies().map((one) => one.disabled)).toEqual([false, false, false])
  expect(button('Download PHP file').disabled).toBe(false)
  expect(pressed()).toEqual(chosen('PHP'))

  choose('CAD')
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
})

test('accounts that are loaded anew leave the currency and a failure as they are', async () => {
  const fail = slowDownload()
  const view = page()
  accounts.data = [{ currency: 'USD', isMine: true }]
  view.again()
  expect(pressed()).toEqual(chosen('PHP'))

  fireEvent.click(button('Download PHP file'))
  await fail('Too many requests.')
  await screen.findByRole('alert')
  accounts.data = [{ currency: 'CAD', isMine: true }]
  view.again()
  expect(pressed()).toEqual(chosen('PHP'))
  expect(screen.getByRole('alert').textContent).toBe('Too many requests.')
})

test('while the accounts load, and when that fails, the page says so and can try again', () => {
  accounts.data = undefined
  const view = page()
  expect(screen.getByText('Loading…')).toBeTruthy()
  expect(screen.queryByRole('group', { name: 'Currency' })).toBeNull()

  accounts.isError = true
  view.again()
  fireEvent.click(button('Try again'))
  expect(accounts.refetch).toHaveBeenCalled()
})

test('the long explanation opens, with everything about the file', () => {
  page()
  expect(screen.getByText(/Anybody who has the file can read it/)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'About the file' }))
  const text = screen.getByRole('dialog', { name: 'About the file' }).textContent
  for (const fact of [
    '.xlsx',
    'BudgetItemized, Itemization, Categories and Notes',
    'column names of the Google Sheet',
    'upload it to Google Drive or use File, then Import',
    'Nothing has to be set up',
    'one currency',
    'what is yours, not what others share with you',
    'as of today',
  ]) {
    expect(text).toContain(fact)
  }
})

test('the explanation can also be opened while the accounts load and after that failed', () => {
  accounts.data = undefined
  const view = page()
  for (const failed of [false, true]) {
    accounts.isError = failed
    view.again()
    expect(screen.getByText(failed ? /did not work|could not/i : 'Loading…')).toBeTruthy()
    fireEvent.click(button('About the file'))
    expect(screen.getByRole('dialog', { name: 'About the file' }).textContent).toContain('.xlsx')
    fireEvent.click(button('Done'))
    expect(screen.queryByRole('dialog')).toBeNull()
  }
})
