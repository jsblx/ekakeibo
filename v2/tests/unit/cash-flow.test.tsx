// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { DataContext } from '../../app/data/queries.ts'
import { cashFlowTotals } from '../../app/data/totals.ts'
import type { CashFlowLine, DataSource, Favourite, Kind } from '../../app/data/types.ts'
import CashFlow from '../../app/routes/cash-flow.tsx'

// jsdom has no layout, so every row is given a height, and it cannot scroll. It has no windows either.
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
})

const line = (kind: Kind, category: string, item: string, amount: string, currency = 'CAD'): CashFlowLine => ({
  id: `${item} ${currency}`,
  categoryId: item,
  item,
  category,
  ownerName: null,
  kind,
  money: { amount, currency },
})

// Food has money coming in and going out. In the order that a data source gives.
const LINES = [
  line('income', 'Food', 'Cashback', '15.00'),
  line('income', 'Income', 'Salary', '2000.00'),
  line('spending', 'Food', 'Dining out', '-40.50'),
  line('spending', 'Food', 'Groceries', '-100.00'),
  line('spending', 'Food', 'Groceries', '-900.00', 'PHP'),
  line('spending', 'Housing', 'Rent', '-1200.00'),
]

/** The first cell of each row under the column names, where a heading is one cell with its sum. */
const firstCells = (table: HTMLElement) =>
  within(table)
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell')[0]!.textContent.replaceAll('\u00a0', ' '))

async function show(favourites: Favourite[] = []) {
  const source = {
    getCashFlow: ({ search = '' }: { search?: string }) => {
      const lines = LINES.filter(({ item }) => item.toLowerCase().includes(search.toLowerCase()))
      return Promise.resolve({ lines, totals: cashFlowTotals(lines), firstMonth: '2030-01' })
    },
    listCategories: () => Promise.resolve([]),
    listFavourites: () => Promise.resolve(favourites),
  } as Partial<DataSource> as DataSource
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DataContext value={source}>
        <CashFlow />
      </DataContext>
    </QueryClientProvider>,
  )
  const table = await screen.findByRole('table', { name: 'Cash flow' })
  if (favourites.length) await within(table).findByText('Favourites')
  return firstCells(table)
}

/** Names the currency in the header and picks another. */
function chooseCurrency(from: string, to: string) {
  fireEvent.click(screen.getByRole('button', { name: `Currency: ${from}. Change` }))
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Currency' })).getByRole('button', { name: to }))
  return firstCells(screen.getByRole('table', { name: 'Cash flow' }))
}

test('income comes before spending, and each heading sums only its own kind', async () => {
  expect(await show()).toEqual([
    'Income · Food+CAD 15.00',
    'Cashback',
    'Income · Income+CAD 2,000.00',
    'Salary',
    'Spending · Food-CAD 140.50',
    'Dining out',
    'Groceries',
    'Spending · Housing-CAD 1,200.00',
    'Rent',
  ])
  // One currency at a time, and its sums are of that currency alone.
  expect(chooseCurrency('CAD', 'PHP')).toEqual(['Spending · Food-PHP 900.00', 'Groceries'])
})

test('favourites of both kinds say what came in and what was spent, not the difference', async () => {
  const favourites = ['Groceries', 'Cashback'].map((categoryId) => ({ categoryId, currency: 'CAD' }))
  const rows = await show(favourites)
  expect(rows.slice(0, 3)).toEqual(['FavouritesIncome +CAD 15.00Spending -CAD 100.00Reorder', 'Groceries', 'Cashback'])
  // The rest no longer counts them, and a heading without lines is gone.
  expect(rows.slice(3)).toEqual([
    'Income · Income+CAD 2,000.00',
    'Salary',
    'Spending · Food-CAD 40.50',
    'Dining out',
    'Spending · Housing-CAD 1,200.00',
    'Rent',
  ])
  // The favourites of one currency are not those of another.
  expect(chooseCurrency('CAD', 'PHP')).toEqual(['Spending · Food-PHP 900.00', 'Groceries'])
})

/** Searches, and waits for the rows. */
async function searchFor(text: string, rows: string[]) {
  if (!screen.queryByRole('searchbox')) fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: text } })
  await waitFor(() => expect(firstCells(screen.getByRole('table', { name: 'Cash flow' }))).toEqual(rows))
}

test('a search names its currency, and offers the others that have matches', async () => {
  await show()
  await searchFor('groceries', ['Spending · Food-CAD 100.00', 'Groceries'])
  expect(screen.getByText('1 item in CAD · 1 in PHP')).toBeTruthy()
  expect(chooseCurrency('CAD', 'PHP')).toEqual(['Spending · Food-PHP 900.00', 'Groceries'])
  expect(screen.getByRole('button', { name: 'Currency: PHP. Change' })).toBeTruthy()
  expect(screen.getByRole('searchbox')).toBeTruthy()

  // Only the other currency has a match: it is shown, and named where it can be seen.
  await searchFor('rent', ['Spending · Housing-CAD 1,200.00', 'Rent'])
  expect(screen.getByText('CAD', { selector: '[data-currency]' })).toBeTruthy()
  expect(screen.getByText('1 item in CAD')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /^Currency: / })).toBeNull()
})
