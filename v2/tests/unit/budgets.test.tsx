// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { subtract } from '../../app/data/money.ts'
import { DataContext } from '../../app/data/queries.ts'
import type { BudgetLine, DataSource } from '../../app/data/types.ts'
import Budgets from '../../app/routes/budgets.tsx'
import styles from '../../app/routes/budgets.module.css'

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

const budget = (values: Partial<BudgetLine>): BudgetLine => ({
  id: `${values.item} ${values.currency}`,
  categoryId: 'category',
  item: 'Sample item',
  category: 'Sample category',
  kind: 'spending',
  period: 'monthly',
  currency: 'CAD',
  budget: '100.00',
  accrued: '100.00',
  used: '40.00',
  budgetToDate: '100.00',
  remaining: '60.00',
  ...values,
})

function show(lines: BudgetLine[]) {
  const source = {
    listBudgets: ({ search = '' }: { search?: string }) =>
      Promise.resolve({ lines: lines.filter(({ item }) => item.toLowerCase().includes(search)), totals: [] }),
    listCategories: () => Promise.resolve([]),
    listFavourites: () => Promise.resolve([]),
  } as Partial<DataSource> as DataSource
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DataContext value={source}>
        <Budgets />
      </DataContext>
    </QueryClientProvider>,
  )
}

async function showLine(kind: BudgetLine['kind'], used: string, budgetToDate: string) {
  const remaining = subtract(budgetToDate, used)
  show([budget({ kind, used, budgetToDate, remaining, budget: budgetToDate, accrued: budgetToDate })])
  const label = await screen.findByText(/^-?\d+%/)
  const fill = label.parentElement?.querySelector(`.${styles.fill}`)
  const tone = (['good', 'warning', 'bad', 'done'] as const).find((name) => fill?.classList.contains(styles[name]!))
  // What a stacked row shows: the amount that is left, in the colour of its state.
  const amount = screen.getByRole('table').querySelector('[data-tone]')
  return { text: label.textContent, tone, amount: amount?.getAttribute('data-tone') ?? null }
}

// The number shown is rounded; the words and the colour follow the exact amounts. The last column is the
// colour of what is left in a stacked row: red over, amber with less than a quarter left, grey at exactly 0.
test.each([
  ['income', '4300.00', '4300.00', '100% · Target reached', 'good', 'done'],
  ['income', '4290.00', '4300.00', '100% · Below target', 'warning', null],
  ['income', '4299.99', '4300.00', '100% · Below target', 'warning', null],
  ['income', '50.00', '100.00', '50% · Below target', 'warning', null],
  ['income', '49.99', '100.00', '50% · Below target', 'bad', null],
  ['income', '0.00', '0.00', '0% · Below target', 'bad', 'done'],
  ['spending', '602.00', '600.00', '100% · Over budget', 'bad', 'over'],
  ['spending', '600.01', '600.00', '100% · Over budget', 'bad', 'over'],
  ['spending', '600.00', '600.00', '100% · Fully used', 'done', 'done'],
  ['spending', '597.60', '600.00', '100% · Running low', 'warning', 'low'],
  ['spending', '450.01', '600.00', '75% · Running low', 'warning', 'low'],
  ['spending', '450.00', '600.00', '75%', 'good', null],
  ['spending', '449.99', '600.00', '75%', 'good', null],
  ['spending', '0.00', '0.00', '0%', 'good', 'done'],
] as const)('%s of %s from a budget of %s says "%s"', async (kind, used, budgetToDate, text, tone, amount) => {
  expect(await showLine(kind, used, budgetToDate)).toEqual({ text, tone, amount })
})

const LINES = [
  budget({ item: 'Coffee' }),
  budget({ item: 'Coffee', currency: 'PHP', period: 'yearly' }),
  budget({ item: 'Jeepney', currency: 'PHP', period: 'yearly' }),
]

/** The budgets that are listed, each with its currency. */
const listed = () =>
  [...screen.getByRole('table', { name: 'Budgets' }).querySelectorAll('[data-row-button]')].map((button) => {
    const row = button.closest('[role=row]')!.textContent
    return `${row.includes('PHP') ? 'PHP' : 'CAD'} ${button.getAttribute('aria-label')}`
  })

function choosePhp() {
  fireEvent.click(screen.getByRole('button', { name: 'Currency: CAD. Change' }))
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Currency' })).getByRole('button', { name: 'PHP' }))
}

function searchFor(text: string) {
  if (!screen.queryByRole('searchbox')) fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: text } })
}

test('a search names its currency, and offers the others that have matches', async () => {
  show(LINES)
  await screen.findByRole('table', { name: 'Budgets' })
  searchFor('coffee')
  expect(await screen.findByText('1 budget in CAD · 1 in PHP')).toBeTruthy()
  expect(listed()).toEqual(['CAD Coffee'])
  choosePhp()
  expect(listed()).toEqual(['PHP Coffee'])
  expect(screen.getByRole('button', { name: 'Currency: PHP. Change' })).toBeTruthy()
})

test('a search that only matches in another currency than the one shown says which', async () => {
  show(LINES)
  await screen.findByRole('table', { name: 'Budgets' })
  searchFor('jeep')
  await waitFor(() => expect(listed()).toEqual(['PHP Jeepney']))
  expect(screen.getByText('PHP', { selector: '[data-currency]' })).toBeTruthy()
  expect(screen.getByText('1 budget in PHP')).toBeTruthy()
})

test('a type that only another currency has shows that one, not "No budgets match"', async () => {
  show(LINES)
  await screen.findByRole('table', { name: 'Budgets' })
  expect(listed()).toEqual(['CAD Coffee'])
  fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Filter' })).getByRole('button', { name: 'Yearly' }))
  expect(screen.queryByText('No budgets match.')).toBeNull()
  expect(listed()).toEqual(['PHP Coffee', 'PHP Jeepney'])
  // The figure is there, and names it. CAD has no yearly budget, so it is not offered.
  expect(document.querySelector('[data-hero]')!.textContent).toContain('PHP')
  expect(screen.queryByRole('button', { name: /^Currency: / })).toBeNull()
})
