// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { subtract } from '../../app/data/money.ts'
import { DataContext } from '../../app/data/queries.ts'
import type { BudgetLine, DataSource } from '../../app/data/types.ts'
import Budgets from '../../app/routes/budgets.tsx'
import styles from '../../app/routes/budgets.module.css'

// jsdom has no layout, so every row is given a height, and it cannot scroll.
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(50)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

async function showLine(kind: BudgetLine['kind'], used: string, budgetToDate: string) {
  const line: BudgetLine = {
    id: 'line',
    categoryId: 'category',
    item: 'Sample item',
    category: 'Sample category',
    kind,
    period: 'monthly',
    currency: 'CAD',
    budget: budgetToDate,
    accrued: budgetToDate,
    used,
    budgetToDate,
    remaining: subtract(budgetToDate, used),
  }
  const source = {
    listBudgets: () => Promise.resolve({ lines: [line], totals: [] }),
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
  const label = await screen.findByText(/^-?\d+%/)
  const fill = label.parentElement?.querySelector(`.${styles.fill}`)
  const tone = (['good', 'warning', 'bad'] as const).find((name) => fill?.classList.contains(styles[name]!))
  return { text: label.textContent, tone }
}

// The number shown is rounded; the words and the colour follow the exact amounts.
test.each([
  ['income', '4300.00', '4300.00', '100% · Target reached', 'good'],
  ['income', '4290.00', '4300.00', '100% · Below target', 'warning'],
  ['income', '4299.99', '4300.00', '100% · Below target', 'warning'],
  ['income', '50.00', '100.00', '50% · Below target', 'warning'],
  ['income', '49.99', '100.00', '50% · Below target', 'bad'],
  ['income', '0.00', '0.00', '0% · Below target', 'bad'],
  ['spending', '602.00', '600.00', '100% · Over budget', 'bad'],
  ['spending', '600.01', '600.00', '100% · Over budget', 'bad'],
  ['spending', '600.00', '600.00', '100% · Fully used', 'bad'],
  ['spending', '597.60', '600.00', '100% · Near limit', 'warning'],
  ['spending', '450.00', '600.00', '75% · Near limit', 'warning'],
  ['spending', '449.99', '600.00', '75%', 'good'],
  ['spending', '0.00', '0.00', '0%', 'good'],
] as const)('%s of %s from a budget of %s says "%s"', async (kind, used, budgetToDate, text, tone) => {
  expect(await showLine(kind, used, budgetToDate)).toEqual({ text, tone })
})
