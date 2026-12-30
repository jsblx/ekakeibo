// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { HOLD_MS } from '../../app/components/useHold.ts'
import { DataContext } from '../../app/data/queries.ts'
import { monthlyReport } from '../../app/data/reports.ts'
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
  // Only the date is made up, until a test holds a row.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2030, 5, 15))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

type Sums = Record<string, string>

function reportOf(year: number, income: Sums = {}, spending: Sums = {}, transfers?: Sums) {
  const line = (kind: 'income' | 'spending', item: string, sums: Sums) => ({
    id: item,
    item,
    category: item,
    code: item,
    ownerName: null,
    kind,
    sums,
  })
  return {
    ...monthlyReport({
      year,
      thisMonth: '2030-06',
      firstMonth: '2029-01',
      decimals: 2,
      lines: [line('income', 'Salary', income), line('spending', 'Rent', spending)],
      cashBefore: '1000.00',
      transfers,
    }),
    currency: 'CAD',
    firstMonth: '2029-01',
  }
}

function Where() {
  const { pathname, search } = useLocation()
  return <p>{`At ${pathname}${search}`}</p>
}

async function show(report: ReturnType<typeof reportOf>, { phone = true } = {}) {
  vi.stubGlobal('matchMedia', () => ({ matches: phone, addEventListener: () => undefined, removeEventListener: () => undefined }))
  vi.stubGlobal('fetch', () => Promise.resolve(Response.json(report)))
  const source = {
    listAccounts: () => Promise.resolve([{ id: 'CAD', currency: 'CAD' } as Account]),
  } as Partial<DataSource> as DataSource
  const router = createMemoryRouter(
    [
      { path: '/reports/:report', element: <Reports /> },
      { path: '/cash-flow', element: <Where /> },
    ],
    { initialEntries: [`/reports/monthly?year=${report.year}`] },
  )
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DataContext value={moreFromServer(source)}>
        <RouterProvider router={router} />
      </DataContext>
    </QueryClientProvider>,
  )
  await screen.findByRole('table')
}

const text = (element: Element) => element.textContent.replaceAll('\u00a0', ' ')
const list = () => screen.getByRole('table', { name: 'Kept each month' })
/** The month and what was kept, row by row. */
const months = () =>
  within(list())
    .getAllByRole('row')
    .slice(2)
    .map((row) => within(row).getAllByRole('cell').slice(0, 2).map(text).join(' '))
const row = (month: string) => within(list()).getByRole('button', { name: month })
const rowOf = (month: string) => row(month).closest<HTMLElement>('[role=row]')!
const facts = (month: string) => [...rowOf(month).querySelectorAll('dl > div')].map(text)

test('a full past year has its twelve months, the newest first', async () => {
  await show(reportOf(2029, { '2029-01': '500.00', '2029-12': '812.40' }))
  expect(months()).toHaveLength(12)
  expect(months()[0]).toBe('Dec +C$812.40')
  expect(months()[11]).toBe('Jan +C$500.00')
  expect(text(list())).not.toContain('so far')
  expect(screen.getByText('The full table, every item by every month, opens on a bigger screen.')).toBeTruthy()
  expect(screen.queryByRole('table', { name: 'Actual by month' })).toBeNull()
})

test('the current year has no month that is still to come, and says which is not over', async () => {
  await show(reportOf(2030, { '2030-06': '100.00' }))
  expect(months().map((one) => one.slice(0, 3))).toEqual(['Jun', 'May', 'Apr', 'Mar', 'Feb', 'Jan'])
  expect(months()[0]).toBe('Junso far +C$100.00')
})

test('a year with nothing in it still lists its months', async () => {
  await show(reportOf(2029))
  expect(months()).toHaveLength(12)
  expect(months().every((one) => one.endsWith(' C$0.00'))).toBe(true)
  fireEvent.click(row('Mar'))
  expect(facts('Mar')).toEqual(['Money at the endC$1,000.00'])
})

test('a month with more out than in is marked, also by its sign', async () => {
  await show(reportOf(2029, { '2029-03': '100.00' }, { '2029-03': '-318.30' }))
  expect(within(rowOf('Mar')).getByText('218.30', { exact: false, selector: '[data-tone=over]' })).toBeTruthy()
  expect(months()[9]).toBe('Mar -C$218.30')
  expect(rowOf('Apr').querySelector('[data-tone]')).toBeNull()
})

test('a tap shows the figures of a month, with transfers only where there were some', async () => {
  await show(reportOf(2029, { '2029-01': '500.00' }, {}, { '2029-02': '-200.00' }))
  fireEvent.click(row('Feb'))
  expect(facts('Feb')).toEqual(['Transfers-C$200.00', 'Money at the endC$1,300.00'])
  fireEvent.click(row('Jan'))
  expect(facts('Jan')).toEqual(['Money at the endC$1,500.00'])
  expect(facts('Feb')).toEqual([])
})

test('without transfers a tap shows the money at the end alone', async () => {
  await show(reportOf(2029, { '2029-01': '500.00' }))
  fireEvent.click(row('Feb'))
  expect(facts('Feb')).toEqual(['Money at the endC$1,500.00'])
})

test('holding a month offers the way to it in Cash Flow', async () => {
  await show(reportOf(2029, { '2029-03': '100.00' }))
  vi.useFakeTimers()
  fireEvent.pointerDown(row('Mar'), { button: 0 })
  act(() => void vi.advanceTimersByTime(HOLD_MS))
  vi.useRealTimers()
  const menu = screen.getByRole('dialog', { name: 'Actions for Mar' })
  fireEvent.click(within(menu).getByRole('button', { name: 'See this month' }))
  expect(await screen.findByText('At /cash-flow?month=2029-03&currency=CAD')).toBeTruthy()
})

test('a wide screen has the full table and no list', async () => {
  await show(reportOf(2029), { phone: false })
  expect(screen.getByRole('table', { name: 'Actual by month' })).toBeTruthy()
  expect(screen.queryByRole('table', { name: 'Kept each month' })).toBeNull()
  expect(screen.queryByText(/opens on a bigger screen/)).toBeNull()
})
