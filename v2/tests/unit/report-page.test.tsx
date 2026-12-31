// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { DataContext } from '../../app/data/queries.ts'
import type { Account, DataSource } from '../../app/data/types.ts'
import Reports from '../../app/routes/reports.tsx'
import { moreFromServer } from '../more-from-server.ts'

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false
  }
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(50)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true })
})

const figures = (soFar: string) => ({ soFar, rest: '0', forecast: soFar })

function show(currencies: string[], { phone = false } = {}) {
  vi.stubGlobal('matchMedia', () => ({ matches: phone, addEventListener: () => undefined, removeEventListener: () => undefined }))
  vi.stubGlobal('fetch', (url: string) => {
    const currency = /currency=(\w+)/.exec(url)![1]!
    return Promise.resolve(
      Response.json({
        currency,
        firstMonth: '2029-01',
        year: 2030,
        basedOn: 3,
        lines: [],
        income: figures('500.00'),
        spending: figures('200.00'),
        net: figures('300.00'),
        cashNow: '900.00',
        cashAtYearEnd: currency === 'CAD' ? '-1234.50' : '77.00',
      }),
    )
  })
  const source = {
    listAccounts: () => Promise.resolve(currencies.map((currency) => ({ id: currency, currency }) as Account)),
  } as Partial<DataSource> as DataSource
  const router = createMemoryRouter([{ path: '/reports/:report', element: <Reports /> }], {
    initialEntries: ['/reports/forecast'],
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DataContext value={moreFromServer(source)}>
        <RouterProvider router={router} />
      </DataContext>
    </QueryClientProvider>,
  )
}

const hero = () => document.querySelector<HTMLElement>('[data-hero]')!
const loaded = () => screen.findByText('at the end of 2030')

test('the small header names the currency and the figure', async () => {
  show(['CAD'])
  await loaded()
  Object.defineProperty(window, 'scrollY', { value: 300, configurable: true })
  fireEvent.scroll(window)
  const small = await screen.findByRole('button', { name: /Reports, Forecast/ })
  expect(within(small).getByText('-C$1,234.50 at the end of 2030')).toBeTruthy()
})

test('with one currency it is named at the figure and there is nothing to choose', async () => {
  show(['CAD'])
  await loaded()
  expect(hero().textContent).toContain('C$')
  expect(screen.queryByRole('button', { name: /^Currency/ })).toBeNull()
})

test('with several currencies the one at the figure changes the report', async () => {
  show(['CAD', 'PHP'])
  await loaded()
  fireEvent.click(screen.getByRole('button', { name: 'Currency: CAD. Change' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'PHP' }))
  await waitFor(() => expect(hero().textContent).toContain('77.00'))
  expect(screen.getByRole('button', { name: 'Currency: PHP. Change' })).toBeTruthy()
})

test('a wide screen has the totals in the header', async () => {
  show(['CAD'])
  await loaded()
  expect(hero().textContent).toContain('Cash now')
  expect(screen.queryByLabelText('Totals')).toBeNull()
})

test('a phone has the figure and one line in the header, and the totals after the rows', async () => {
  show(['CAD'], { phone: true })
  await loaded()
  expect(hero().textContent).not.toContain('Cash now')
  expect(hero().textContent).toContain('If the rest of the year goes like the last 3 complete months')
  const totals = screen.getByLabelText('Totals')
  expect(totals.textContent).toContain('Cash nowC$900.00')
  // The code is there for a screen reader, but not seen.
  expect(within(totals).getAllByText('C$', { exact: false, selector: 'span' }).length).toBe(4)
  expect(screen.getByText('No transactions in this time.').compareDocumentPosition(totals) & 4).toBeTruthy()
})
