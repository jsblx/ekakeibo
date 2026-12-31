// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { Nav } from '../../app/components/Nav.tsx'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { KeptBars } from '../../app/components/CashFlowGraph.tsx'
import { averageMonth, savingsRate, yearMonths } from '../../app/components/CashFlowYear.tsx'
import { addAmounts } from '../../app/data/money.ts'
import { DataContext } from '../../app/data/queries.ts'
import { createSampleSource } from '../../app/data/sample/source.ts'
import { cashFlowTotals } from '../../app/data/totals.ts'
import type { CashFlowLine, CashFlowMonth, Category, DataSource, Favourite, Kind } from '../../app/data/types.ts'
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
  // Only the date is made up; timers run as they do.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2030, 5, 15))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const line = (
  kind: Kind,
  category: string,
  item: string,
  amount: string,
  currency = 'CAD',
  count = 1,
): CashFlowLine => ({
  id: `${item} ${currency}`,
  categoryId: item,
  item,
  category,
  ownerName: null,
  kind,
  money: { amount, currency },
  count,
})

// Food has money coming in and going out. In the order that a data source gives.
const LINES = [
  line('income', 'Food', 'Cashback', '15.00'),
  line('income', 'Income', 'Salary', '2000.00'),
  line('spending', 'Food', 'Dining out', '-40.50'),
  line('spending', 'Food', 'Groceries', '-100.00', 'CAD', 7),
  line('spending', 'Food', 'Groceries', '-900.00', 'PHP'),
  line('spending', 'Housing', 'Rent', '-1200.00'),
]

/** The first cell of each row under the column names, where a heading is one cell with its sum. */
const firstCells = (table: HTMLElement) =>
  within(table)
    .getAllByRole('row')
    .slice(1)
    .map((row) => within(row).getAllByRole('cell')[0]!.textContent.replaceAll('\u00a0', ' '))

function Where() {
  const { pathname, search } = useLocation()
  return <p>{`At ${pathname}${search}`}</p>
}

const CATEGORIES = [...new Map(LINES.map((one) => [one.item, one])).values()].map(
  ({ item, category, kind }): Category => ({ id: item, ownerId: 'me', isMine: true, code: item, item, category, kind }),
)

/** Every month that has begun has the same lines, so May and June are alike but for what is kept. */
const sourceOf = (asked: { month: string; categoryIds?: string[]; hideZero?: boolean }[] = []) =>
  ({
    getCashFlow: (query: { month: string; search?: string; categoryIds?: string[]; hideZero?: boolean }) => {
      asked.push(query)
      const { search = '', categoryIds = [] } = query
      const lines = LINES.filter(
        ({ item }) =>
          item.toLowerCase().includes(search.toLowerCase()) && (!categoryIds.length || categoryIds.includes(item)),
      )
      return Promise.resolve({ lines, totals: cashFlowTotals(lines), firstMonth: '2029-11' })
    },
    listCashFlowMonths: ({ from }: { from: string }) =>
      Promise.resolve(
        (from.startsWith('2030') ? ['2030-05', '2030-06'] : ['2029-11', '2029-12']).flatMap((month): CashFlowMonth[] =>
          cashFlowTotals(LINES).map((total) => ({
            month,
            ...total,
            ...(month === '2030-05' && total.currency === 'CAD' ? { net: '500.00' } : {}),
          })),
        ),
      ),
    listCategories: () => Promise.resolve(CATEGORIES),
    listAccounts: () =>
      Promise.resolve(['CAD', 'PHP'].map((currency) => ({ id: currency, name: currency, currency, ownerId: 'me', isMine: true }))),
  }) as Partial<DataSource> as DataSource

function mount(source: DataSource, address = '/cash-flow', menu = false) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DataContext value={source}>
        <MemoryRouter initialEntries={[address]}>
          {menu && <Nav />}
          <Routes>
            <Route path="/cash-flow" element={<CashFlow />} />
            <Route path="/transactions" element={<Where />} />
          </Routes>
        </MemoryRouter>
      </DataContext>
    </QueryClientProvider>,
  )
}

function open(source: DataSource) {
  mount(source)
  return screen.findByRole('table', { name: 'Cash flow' })
}

/** As on a wide screen, where the list is a table with its columns, or as on a phone. */
async function show(favourites: Favourite[] = [], { wide = true, asked = [] as Parameters<typeof sourceOf>[0] } = {}) {
  if (wide) {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 1000, top: 0, bottom: 0 } as DOMRect)
  }
  const table = await open({ ...sourceOf(asked), listFavourites: () => Promise.resolve(favourites) })
  if (favourites.length) await within(table).findByText('Favourites')
  return firstCells(table)
}

const rows = () => firstCells(screen.getByRole('table', { name: 'Cash flow' }))
const phone = (favourites: Favourite[] = [], options: { asked?: Parameters<typeof sourceOf>[0] } = {}) =>
  show(favourites, { wide: false, ...options })

/** A space that does not break counts as a space. */
const text = (element: Element) => element.textContent.replaceAll('\u00a0', ' ')

/** Names the currency in the header and picks another. */
function chooseCurrency(from: string, to: string) {
  fireEvent.click(screen.getByRole('button', { name: `Currency: ${from}. Change` }))
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Currency' })).getByRole('button', { name: to }))
  return firstCells(screen.getByRole('table', { name: 'Cash flow' }))
}

test('income comes before spending, and each heading sums only its own kind', async () => {
  expect(await show()).toEqual([
    'Income · Food+C$15.00',
    'Cashback',
    'Income · Income+C$2,000.00',
    'Salary',
    'Spending · Food-C$140.50',
    'Dining out',
    'Groceries',
    'Spending · Housing-C$1,200.00',
    'Rent',
  ])
  // One currency at a time, and its sums are of that currency alone.
  expect(chooseCurrency('CAD', 'PHP')).toEqual(['Spending · Food-₱900.00', 'Groceries'])
})

test('favourites of both kinds say what came in and what was spent, not the difference', async () => {
  const favourites = ['Groceries', 'Cashback'].map((categoryId) => ({ categoryId, currency: 'CAD' }))
  const rows = await show(favourites)
  expect(rows.slice(0, 3)).toEqual(['FavouritesIncome +C$15.00Spending -C$100.00Reorder', 'Groceries', 'Cashback'])
  // The rest no longer counts them, and a heading without lines is gone.
  expect(rows.slice(3)).toEqual([
    'Income · Income+C$2,000.00',
    'Salary',
    'Spending · Food-C$40.50',
    'Dining out',
    'Spending · Housing-C$1,200.00',
    'Rent',
  ])
  // The favourites of one currency are not those of another.
  expect(chooseCurrency('CAD', 'PHP')).toEqual(['Spending · Food-₱900.00', 'Groceries'])
})

/** Searches, and waits for the rows. */
async function searchFor(text: string, rows: string[]) {
  if (!screen.queryByRole('searchbox')) fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: text } })
  await waitFor(() => expect(firstCells(screen.getByRole('table', { name: 'Cash flow' }))).toEqual(rows))
}

test('a search on a phone opens the categories that have matches', async () => {
  await phone()
  await searchFor('dining', ['Spending-C$40.50', 'Food-C$40.50', 'Dining out'])
})

test('a search names its currency, and offers the others that have matches', async () => {
  await show()
  await searchFor('groceries', ['Spending · Food-C$100.00', 'Groceries'])
  expect(screen.getByText('1 item in CAD · 1 in PHP')).toBeTruthy()
  expect(chooseCurrency('CAD', 'PHP')).toEqual(['Spending · Food-₱900.00', 'Groceries'])
  expect(screen.getByRole('button', { name: 'Currency: PHP. Change' })).toBeTruthy()
  expect(screen.getByRole('searchbox')).toBeTruthy()

  // Only the other currency has a match: it is shown, and named where it can be seen.
  await searchFor('rent', ['Spending · Housing-C$1,200.00', 'Rent'])
  expect(screen.getByText('C$', { selector: '[data-currency]' })).toBeTruthy()
  expect(screen.getByText('1 item in CAD')).toBeTruthy()
  expect(screen.queryByRole('button', { name: /^Currency: / })).toBeNull()
})

test('on a phone, the categories come first with the largest on top, and a tap shows their items', async () => {
  const asked: Parameters<typeof sourceOf>[0] = []
  expect(await phone([], { asked })).toEqual([
    'SpendingTap a category for its items',
    'Housing-C$1,200.00',
    'Food-C$140.50',
    'IncomeC$2,015.00',
    'Salary',
    'Cashback',
  ])
  // What has no amount is never asked for.
  expect(asked[0]!.hideZero).toBe(true)

  const food = screen.getByRole('button', { name: /^Food/ })
  expect(food.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(food)
  expect(food.getAttribute('aria-expanded')).toBe('true')
  // The largest item first.
  expect(rows().slice(2, 5)).toEqual(['Food-C$140.50', 'Groceries', 'Dining out'])
  // What was spent has its minus, and what came in has a plus. Said as the stacked row says it: the
  // cells of the table's columns are not shown on a phone.
  const valueOf = (name: string) =>
    text(document.getElementById(screen.getByRole('button', { name }).getAttribute('aria-describedby')!)!)
  expect([valueOf('Groceries'), valueOf('Dining out'), valueOf('Salary')]).toEqual([
    '-C$100.00',
    '-C$40.50',
    '+C$2,000.00',
  ])
  fireEvent.click(food)
  expect(rows()).not.toContain('Groceries')
})

test('a row says its share and how many transactions it is, and leads to them', async () => {
  await phone()
  fireEvent.click(screen.getByRole('button', { name: /^Food/ }))
  fireEvent.click(screen.getByRole('button', { name: 'Groceries' }))
  // 100.00 of the 1340.50 spent in the month.
  await waitFor(() => expect(screen.getByText('7.5%')).toBeTruthy())
  expect(screen.getByText('Share of spending')).toBeTruthy()
  expect(screen.getByText('Transactions').nextElementSibling!.textContent).toBe('7')

  fireEvent.click(screen.getByRole('button', { name: 'Actions for Groceries' }))
  const menu = screen.getByRole('dialog', { name: 'Actions for Groceries' })
  fireEvent.click(within(menu).getByRole('button', { name: 'See transactions' }))
  expect(screen.getByText('At /transactions?category=Groceries&currency=CAD&month=2030-06')).toBeTruthy()
})

test('on a phone, favourites stay at the top and what stands under a heading is what it sums', async () => {
  const favourites = [{ categoryId: 'Groceries', currency: 'CAD' }]
  expect((await phone(favourites)).slice(0, 5)).toEqual([
    'Favourites-C$100.00',
    'Groceries',
    'SpendingTap a category for its items',
    'Housing-C$1,200.00',
    'Food-C$40.50',
  ])
})

test('one figure says what was kept, and a tap on the green area changes the graph under it', async () => {
  await phone()
  expect(text(document.querySelector('[data-hero] dl')!)).toBe('keptC$674.50')
  // One name stands there, that of the graph that is shown.
  const shown = () => document.querySelector('[data-hero] button[title="Next graph"]')!.textContent
  expect(shown()).toBe('In and Out')
  const hero = document.querySelector('[data-hero]')!
  expect(text(hero)).toContain('InC$2,015.00')
  expect(text(hero)).toContain('Out-C$1,340.50')

  fireEvent.click(hero)
  expect(shown()).toBe('Monthly')
  // June against May, of which 500.00 was kept.
  await waitFor(() => expect(text(hero)).toContain('C$174.50 more than in May, so far'))
  expect(screen.getByRole('img', { name: /^Kept in each month of 2030, in CAD: Jan 0.00, .*May \+500.00, Jun \+674.50$/ })).toBeTruthy()

  // A tap on the name goes on too: to the waffle of the spending by category, the largest first.
  fireEvent.click(screen.getByRole('button', { name: 'Monthly' }))
  expect(shown()).toBe('Breakdown')
  const waffle = screen.getByRole('img', { name: 'Spending by category' })
  const parts = [...waffle.parentElement!.querySelectorAll('li')].map((one) => one.textContent)
  expect(parts[0]).toBe('Housing90%')
  // A square for each percent, in as many colours as there are parts.
  const squares = [...waffle.querySelectorAll('i')].map((one) => one.className)
  expect(squares.length).toBe(100)
  expect(new Set(squares).size).toBe(parts.length)
  expect(squares.filter((one) => one === squares[0]).length).toBe(90)
  fireEvent.click(screen.getByRole('button', { name: 'Breakdown' }))
  expect(shown()).toBe('In and Out')

  // Choosing a currency does not change the graph, nor does a pointer that was dragged.
  chooseCurrency('CAD', 'PHP')
  expect(shown()).toBe('In and Out')
  fireEvent.pointerDown(hero, { clientX: 200, clientY: 100 })
  fireEvent.click(document.querySelector('[data-hero]')!, { clientX: 100, clientY: 100 })
  expect(shown()).toBe('In and Out')
})

test('a swipe across the green area changes the month, not the graph', async () => {
  await phone()
  const swipe = (from: number, to: number) => {
    const hero = document.querySelector('[data-hero]')!
    fireEvent.touchStart(hero, { touches: [{ clientX: from, clientY: 100 }] })
    fireEvent.touchEnd(hero, { changedTouches: [{ clientX: to, clientY: 100 }] })
  }
  swipe(100, 300)
  expect(await screen.findByRole('button', { name: 'Month: May. Change' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'In and Out' })).toBeTruthy()
  await waitFor(() => expect(document.querySelector('[data-hero]')).toBeTruthy())
  swipe(300, 100)
  expect(await screen.findByRole('button', { name: 'Month: Jun. Change' })).toBeTruthy()
})

test('the months are chosen a year at a time, each with what was kept', async () => {
  await phone()
  fireEvent.click(screen.getByRole('button', { name: 'Month: Jun. Change' }))
  const sheet = screen.getByRole('dialog', { name: 'Which month?' })
  expect(within(sheet).getByText('What was kept, in CAD')).toBeTruthy()
  const months = () => within(within(sheet).getByRole('heading', { level: 3 }).parentElement!.parentElement!)
    .getAllByRole('button', { name: /^[A-Z][a-z]{2}( |$)/ })
    .map(text)
  // None after this month.
  await waitFor(() => expect(months()).toEqual(['Jan C$0.00', 'Feb C$0.00', 'Mar C$0.00', 'Apr C$0.00', 'May +C$500.00', 'Jun +C$674.50']))
  fireEvent.click(within(sheet).getByRole('button', { name: 'Previous year' }))
  // Nor any before the first with data.
  await waitFor(() => expect(months()).toEqual(['Nov +C$674.50', 'Dec +C$674.50']))
  fireEvent.click(within(sheet).getByRole('button', { name: /^Nov/ }))
  expect(await screen.findByRole('button', { name: 'Month: November 2029. Change' })).toBeTruthy()
})

test('the filter chooses categories, and what it leaves is not behind a tap', async () => {
  const asked: Parameters<typeof sourceOf>[0] = []
  await phone([], { asked })
  fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
  const sheet = screen.getByRole('dialog', { name: 'Filter' })
  expect(within(sheet).queryByRole('checkbox')).toBeNull()
  fireEvent.click(within(sheet).getByRole('button', { name: 'Food' }))
  await waitFor(() => expect(rows()).toEqual(['Spending-C$140.50', 'Food-C$140.50', 'Groceries', 'Dining out', 'IncomeC$15.00', 'Cashback']))
  expect(asked.at(-1)!.categoryIds).toEqual(['Cashback', 'Dining out', 'Groceries'])
  expect(screen.getByText('Showing: Food')).toBeTruthy()
})

test('a month with nothing in it still has its figure and its graphs', async () => {
  mount({
    ...sourceOf(),
    getCashFlow: () => Promise.resolve({ lines: [], totals: [], firstMonth: '2029-11' }),
    listFavourites: () => Promise.resolve([]),
  })
  await waitFor(() => expect(text(document.querySelector('[data-hero] dl')!)).toBe('keptC$0.00'))
  expect(screen.getByText('Nothing this month.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'In and Out' })).toBeTruthy()
})

/** What a month has is up to `has`, after the category filter and the search. */
const sourceWith = (has: (line: CashFlowLine, month: string) => boolean): DataSource => ({
  ...sourceOf(),
  getCashFlow: async (query) => {
    const flow = await sourceOf().getCashFlow(query)
    const lines = flow.lines.filter((one) => has(one, query.month))
    return { ...flow, lines, totals: cashFlowTotals(lines) }
  },
  listFavourites: () => Promise.resolve([]),
})

const figure = () => {
  const shown = document.querySelector('[data-hero] dl')
  return shown && text(shown)
}
const swipe = (from: number, to: number) => {
  const hero = document.querySelector('[data-hero]')!
  fireEvent.touchStart(hero, { touches: [{ clientX: from, clientY: 100 }] })
  fireEvent.touchEnd(hero, { changedTouches: [{ clientX: to, clientY: 100 }] })
}

test('the chosen currency stays in a month that has something in another one only', async () => {
  await open(sourceWith((one, month) => month === '2030-06' || one.money.currency === 'CAD'))
  chooseCurrency('CAD', 'PHP')
  expect(figure()).toBe('more out than in₱900.00')

  // Through the month chooser.
  fireEvent.click(screen.getByRole('button', { name: 'Month: Jun. Change' }))
  const sheet = screen.getByRole('dialog', { name: 'Which month?' })
  expect(within(sheet).getByText('What was kept, in PHP')).toBeTruthy()
  fireEvent.click(within(sheet).getByRole('button', { name: /^May/ }))
  await waitFor(() => expect(figure()).toBe('kept₱0.00'))
  expect(screen.getByText('Nothing in PHP this month.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'In and Out' }))
  expect(await screen.findByRole('img', { name: /^Kept in each month of 2030, in PHP: / })).toBeTruthy()

  // Through a swipe and through the arrows.
  swipe(300, 100)
  await waitFor(() => expect(figure()).toBe('more out than in₱900.00'))
  fireEvent.click(screen.getByRole('button', { name: 'Previous month' }))
  await waitFor(() => expect(figure()).toBe('kept₱0.00'))
})

test('a currency without anything in the month can be chosen', async () => {
  await open(sourceWith((one) => one.money.currency === 'CAD'))
  fireEvent.click(await screen.findByRole('button', { name: 'Currency: CAD. Change' }))
  // Not with chooseCurrency, which reads the table: there is none without a row.
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Currency' })).getByRole('button', { name: 'PHP' }))
  expect(figure()).toBe('kept₱0.00')
})

test('with a filter, a month without a match keeps its currency, its figure and its swipe', async () => {
  await open(sourceWith((one, month) => month === '2030-06' || one.category !== 'Food'))
  chooseCurrency('CAD', 'PHP')
  fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Filter' })).getByRole('button', { name: 'Food' }))
  await screen.findByText('Showing: Food')
  await waitFor(() => expect(figure()).toBe('more out than in₱900.00'))

  swipe(100, 300)
  await waitFor(() => expect(figure()).toBe('kept₱0.00'))
  expect(screen.getByText('Nothing this month.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'In and Out' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Month: May. Change' }))
  const sheet = screen.getByRole('dialog', { name: 'Which month?' })
  expect(within(sheet).getByText('What was kept, in PHP')).toBeTruthy()

  swipe(300, 100)
  await waitFor(() => expect(figure()).toBe('more out than in₱900.00'))
})

test('a search that is only spaces does not count currencies as items', async () => {
  await open(sourceWith((one) => one.money.currency === 'CAD'))
  await screen.findByRole('button', { name: 'Currency: CAD. Change' })
  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' ' } })
  expect(await screen.findByText(/^5 items in CAD/)).toBeTruthy()
})

/** The month and currency that the page opens with, at an address. */
async function opensWith(address: string, month: string, currency: string) {
  const asked: { month: string }[] = []
  mount(sourceOf(asked), address)
  await screen.findByRole('button', { name: `Currency: ${currency}. Change` })
  expect(asked.map((query) => query.month)).toContain(month)
  expect(new Set(asked.map((query) => query.month))).toEqual(new Set([month]))
}

test.each([
  ['a valid month', '?month=2030-03&currency=PHP', '2030-03', 'PHP'],
  ['a month of another year', '?month=2029-11', '2029-11', 'CAD'],
  ['a malformed month', '?month=2030-13&currency=PHP', '2030-06', 'PHP'],
  ['a month that is no month', '?month=March', '2030-06', 'CAD'],
  ['a future month', '?month=2030-07', '2030-06', 'CAD'],
  ['no month', '?currency=PHP', '2030-06', 'PHP'],
  ['an unknown currency', '?month=2030-03&currency=XXX', '2030-03', 'CAD'],
])('an address with %s', async (_, address, month, currency) => {
  await opensWith(`/cash-flow${address}`, month, currency)
})

test('opened again from the menu, the page starts as it always does', async () => {
  const asked: { month: string }[] = []
  mount(sourceOf(asked), '/cash-flow?month=2030-03&currency=PHP', true)
  await screen.findByRole('button', { name: 'Currency: PHP. Change' })
  asked.length = 0
  fireEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Cash Flow' }))
  await screen.findByRole('button', { name: 'Currency: CAD. Change' })
  expect(new Set(asked.map((query) => query.month))).toEqual(new Set(['2030-06']))
})

const month = (name: string, income: string, spending: string, currency = 'CAD'): CashFlowMonth => ({
  month: name,
  currency,
  income,
  spending,
  net: addAmounts(income, spending),
})

test('the year has each month with what was kept up to it, the average month and the savings rate', () => {
  const months = [
    month('2030-02', '3000.00', '-2000.00'),
    month('2030-02', '9.00', '-1.00', 'PHP'),
    month('2030-03', '3000.00', '-3500.50'),
    month('2030-05', '1000.00', '-400.00'),
  ]
  // From the first month with data to the one of today; April has nothing.
  const rows = yearMonths(months, 'CAD', '2030-03', '2030-02', '2030-06')
  expect(rows.map((row) => [row.month, row.net, row.running])).toEqual([
    ['2030-02', '1000.00', '1000.00'],
    ['2030-03', '-500.50', '499.50'],
    ['2030-04', '0.00', '499.50'],
    ['2030-05', '600.00', '1099.50'],
    ['2030-06', '0.00', '1099.50'],
  ])
  expect(averageMonth(rows.slice(0, 3), 'CAD')).toEqual({ income: '2000.00', spending: '-1833.50', net: '166.50' })
  expect(averageMonth([], 'CAD').net).toBe('0.00')
  expect(savingsRate('1000.00', '3000.00')).toBe('33.3')
  expect(savingsRate('-500.50', '3000.00')).toBe('-16.7')
  expect(savingsRate('-10.00', '0.00')).toBeNull()
})

test('on the full page, the sample data has the three graphs of the year, the month against the average and every month', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  mount(createSampleSource())
  fireEvent.click(await screen.findByRole('button', { name: 'Show the graph on the full page' }))
  const more = within(document.querySelector<HTMLElement>('[data-hero-more]')!)
  await more.findByRole('heading', { name: '2030, month by month' })
  // Each graph has a bar for every month of the year, and June stands out.
  for (const name of ['Kept', 'Income', 'Spending']) {
    const bars = [...more.getByRole('img', { name: `${name} in each month` }).querySelectorAll<HTMLElement>('[data-month]')]
    expect(bars.length).toBe(12)
    expect(bars.filter((one) => one.className).map((one) => one.dataset.month)).toEqual(['2030-06'])
  }
  // What went out keeps its minus, and its bars stand up as those of what came in.
  const spending = more.getByRole('img', { name: 'Spending in each month' })
  expect(spending.parentElement!.querySelector('figcaption b')!.textContent).toMatch(/^-C\$/)
  expect(spending.querySelector('[data-zero]')).toBeNull()

  const cells = (row: HTMLElement) =>
    within(row)
      .getAllByRole('cell')
      .map((one) => one.textContent)
  const against = within(more.getByRole('heading', { name: /^Jun against the average month, \w+ to Jun, so far$/ }).parentElement!)
  expect(against.getAllByRole('columnheader').map((one) => one.textContent)).toEqual(['Jun', 'Average', 'Difference'])
  const [now, average, difference] = cells(against.getByRole('row', { name: /^Kept/ }))
  expect(now).toMatch(/^-?C\$[\d,]+\.\d\d$/)
  expect(average).toMatch(/^-?C\$[\d,]+\.\d\d$/)
  expect(difference).toMatch(/^-?C\$[\d,]+\.\d\d$/)
  expect(against.getByText('Savings rate, Jun').nextElementSibling!.textContent).toMatch(/^-?[\d.]+%$/)

  // Every month in numbers, to June, and the last of what was kept so far is the sum of what was kept.
  const list = within(more.getByRole('heading', { name: 'Every month' }).parentElement!)
  expect(list.getAllByRole('columnheader').map((one) => one.textContent)).toEqual(['In', 'Out', 'Kept', 'Kept so far'])
  const rows = list.getAllByRole('row').slice(1)
  expect(rows.at(-1)!.textContent).toMatch(/^Jun/)
  expect(rows.at(-1)!.className).not.toBe('')
  const plain = (shown: string) => shown.replace(/[C$,]/g, '')
  expect(plain(cells(rows.at(-1)!)[3]!)).toBe(addAmounts('0.00', ...rows.map((row) => plain(cells(row)[2]!))))
  expect(cells(rows[0]!)[1]).toMatch(/^-C\$/)
  // The categories of the month are still there.
  expect(more.getByRole('heading', { name: 'Spending' })).toBeTruthy()
})

function keptBars(...nets: string[]) {
  const months: CashFlowMonth[] = nets.map((net, i) => ({ month: `2030-0${i + 1}`, currency: 'CAD', income: '0.00', spending: '0.00', net }))
  const last = months.at(-1)!.month
  const { container } = render(<KeptBars currency="CAD" month={last} thisMonth={last} firstMonth="2030-01" months={months} />)
  const graph = screen.getByRole('img', { name: /^Kept in each month of 2030/ })
  const heights = [...container.querySelectorAll<HTMLElement>('[data-month] i')].map((one) => parseInt(one.style.height))
  return { graph, heights, mark: container.querySelector('[data-scale-cut]'), zero: container.querySelector<HTMLElement>('[data-zero]') }
}

test('what was kept, above zero in every month, rises from a cut base that is marked', () => {
  const { graph, heights, mark, zero } = keptBars('1200.00', '1300.00', '1600.00')
  expect(graph.hasAttribute('data-cut')).toBe(true)
  expect(graph.getAttribute('aria-label')).toMatch(/Mar \+1,600\.00; the scale starts at C\$1,140\.00, not at zero$/)
  expect(mark?.textContent).toBe('from C$1,140.00')
  expect(zero).toBeNull()
  // The months that are yet to come have no bar.
  expect(heights).toEqual([12, 32, 92, 0, 0, 0, 0, 0, 0, 0, 0, 0])
})

test('what was kept, with a month below zero, keeps its zero line and is not cut', () => {
  const { graph, heights, mark, zero } = keptBars('1200.00', '-300.00', '1500.00')
  expect(graph.hasAttribute('data-cut')).toBe(false)
  expect(graph.getAttribute('aria-label')).not.toContain('scale')
  expect(mark).toBeNull()
  expect(zero!.style.top).toBe('83%')
  expect(heights.slice(0, 3)).toEqual([67, 17, 83])
})
