// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentType } from 'react'
import { createMemoryRouter, MemoryRouter, RouterProvider, useLocation } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Nav } from '../../app/components/Nav.tsx'
import { HOLD_MS } from '../../app/components/useHold.ts'
import { addAmounts, compareShares } from '../../app/data/money.ts'
import { DataContext } from '../../app/data/queries.ts'
import { createSampleSource } from '../../app/data/sample/source.ts'
import { createServerSource } from '../../app/data/server-source.ts'
import type {
  AccountSummary,
  BudgetLine,
  CashFlowMonth,
  DataSource,
  Transaction,
  TransactionPage,
} from '../../app/data/types.ts'
import Budgets from '../../app/routes/budgets.tsx'
import CashFlow from '../../app/routes/cash-flow.tsx'
import Home from '../../app/routes/home.tsx'
import routes from '../../app/routes.ts'
import Transactions from '../../app/routes/transactions.tsx'

/** The 28th of December: the rent of 1 January may be entered already. */
const DAY = new Date(2030, 11, 28, 12)

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false
  }
  // jsdom has no layout, so every row of the list of budgets is given a height.
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(50)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(DAY)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

test('shares are compared exactly, also where rounded percentages are the same', () => {
  expect(compareShares('5.20', '100.00', '5.40', '100')).toBe(-1)
  expect(compareShares('-30', '100', '-10', '100')).toBe(-1)
  expect(compareShares('1', '3', '2', '6')).toBe(0)
})

const line = (item: string, used: string, budget = '100.00', values: Partial<BudgetLine> = {}): BudgetLine => ({
  id: item,
  categoryId: item,
  item,
  category: 'Made up',
  kind: 'spending',
  period: 'monthly',
  currency: 'CAD',
  budget,
  accrued: budget,
  used,
  budgetToDate: budget,
  remaining: (Number(budget) - Number(used)).toFixed(2),
  ...values,
})

const LINES = [
  line('Fine', '10.00'),
  line('Exactly a quarter left', '75.00'),
  line('Used up', '100.00'),
  line('Low', '80.00'),
  line('Lower', '95.00'),
  line('Over', '110.00'),
  line('Far over', '200.00'),
  line('Yearly and over', '900.00', '100.00', { period: 'yearly' }),
  line('Salary', '10.00', '100.00', { kind: 'income' }),
]

const ACCOUNTS = [
  { id: 'a', name: 'Daily', currency: 'CAD', ownerId: 'me', isMine: true },
  { id: 'b', name: 'Spare', currency: 'CAD', ownerId: 'me', isMine: true },
  { id: 'c', name: 'Island', currency: 'PHP', ownerId: 'me', isMine: true },
]
const CAD_ONLY = ACCOUNTS.slice(0, 2)

function Where() {
  const { pathname, search } = useLocation()
  return <p data-testid="where">{`${pathname}${search}`}</p>
}

const currency = (name: string, balance: string) => ({ currency: name, balance, in: '0', out: '0', months: [] })
const summaryOf = (...currencies: [name: string, balance: string][]): AccountSummary => ({
  balances: [],
  currencies: currencies.map(([name, balance]) => currency(name, balance)),
})
const SUMMARY = summaryOf(['CAD', '1000.00'], ['PHP', '-5.50'])

const kept = (month: string, income: string, spending: string, net: string, of = 'CAD'): CashFlowMonth => ({
  month,
  currency: of,
  income,
  spending,
  net,
})
const MONTHS = [
  kept('2030-11', '0.00', '-40.00', '-40.00'),
  kept('2030-12', '300.00', '-275.00', '25.00'),
  kept('2030-12', '50.00', '-60.00', '-10.00', 'PHP'),
]

type Answers = Partial<
  Pick<
    DataSource,
    | 'listAccounts'
    | 'getAccountSummary'
    | 'getCashFlow'
    | 'listCashFlowMonths'
    | 'listBudgets'
    | 'listFavourites'
    | 'saveFavourites'
  >
>

/** As the server answers. With its type, so that nothing the page needs can be missing here. */
const transactionPage = (payments: number): TransactionPage => ({
  items: [],
  notes: [],
  noteCount: 0,
  total: payments,
  payments,
  nextCursor: null,
  totals: [],
  flows: [],
  days: [],
})

function show({
  savesBooks = false,
  lines = LINES,
  accounts = ACCOUNTS,
  summary = SUMMARY,
  answers = {},
}: {
  savesBooks?: boolean
  lines?: BudgetLine[]
  accounts?: typeof ACCOUNTS
  summary?: AccountSummary
  answers?: Answers
} = {}) {
  const source = {
    savesBooks,
    listAccounts: () => Promise.resolve(accounts),
    listCategories: () => Promise.resolve([]),
    // A favourite among the budgets.
    listFavourites: () => Promise.resolve([{ categoryId: 'Over', currency: 'CAD' }]),
    getAccountSummary: () => Promise.resolve(summary),
    // The month itself comes with the others: Home takes only the first month from here.
    getCashFlow: () => Promise.resolve({ lines: [], totals: [], firstMonth: '2029-05' }),
    listCashFlowMonths: () => Promise.resolve(MONTHS),
    listBudgets: () => Promise.resolve({ lines, totals: [] }),
    ...answers,
  } as unknown as DataSource
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const page = () => (
    <QueryClientProvider client={client}>
      <DataContext value={source}>
        <MemoryRouter>
          <Home />
          <Where />
        </MemoryRouter>
      </DataContext>
    </QueryClientProvider>
  )
  const { rerender } = render(page())
  return { again: () => rerender(page()), client }
}

const text = (element: Element) => element.textContent.replaceAll('\u00a0', ' ')
const group = (name: string | RegExp) => screen.getByRole('region', { name })
const groups = () => screen.getAllByRole('region').map((one) => text(within(one).getByRole('heading', { level: 2 })))
const rowsOf = async (name: string | RegExp) =>
  within(await screen.findByRole('region', { name }))
    .findAllByRole('link')
    .then((links) => links.map((link) => `${text(link)} > ${link.getAttribute('href')}`))
const hero = () => document.querySelector<HTMLElement>('[data-hero]')!
const figure = () => text(hero().querySelector('dd')!)
const bars = () => screen.findByRole('img', { name: /^Kept in each month of / })
const barsSay = async () => (await bars()).getAttribute('aria-label')!.replaceAll('\u00a0', ' ')
const others = () => text(screen.getByRole('list', { name: 'In other currencies' }))
/** The rows of the budgets that are named, in their order. */
const budgetRows = () => [...group('Budgets low or over').querySelectorAll<HTMLElement>('[role="row"][data-index]')]
/** What a stacked row shows: name, words and amount. The other cells are those of a table. */
const rowText = (row: Element) => [0, 3, 4].map((cell) => text(row.querySelectorAll('[role="cell"]')[cell]!)).join('')
/** The budgets that are named, once they are there. */
const budgetsNamed = async () => {
  await waitFor(() => {
    expect(group('Budgets low or over').textContent).not.toContain('Loading…')
    expect(budgetRows().length).toBeGreaterThan(0)
  })
  return budgetRows().map(rowText)
}
/** The row of one budget, and what lies over it to tap. */
const budgetRow = (item: string) =>
  waitFor(() => {
    const found = budgetRows().find((row) => text(row).startsWith(item))
    expect(found).toBeDefined()
    return found!
  })
const tapOn = (row: HTMLElement) => row.querySelector<HTMLElement>('[data-row-button]')!
/** Waits until the budgets have come, named or not. */
const budgetsAreThere = () => waitFor(() => expect(text(group('Budgets low or over'))).not.toContain('Loading…'))
/** The colours of their amounts. */
const tones = () => [...group('Budgets low or over').querySelectorAll('[data-tone]')].map((one) => one.getAttribute('data-tone'))

/** A finger moved sideways on the green area. */
function swipe(by: number) {
  fireEvent.touchStart(hero(), { touches: [{ clientX: 200, clientY: 100 }] })
  fireEvent.touchEnd(hero(), { changedTouches: [{ clientX: 200 + by, clientY: 100 }] })
}

test('the app opens on Home, and its entry in the bar is the current one', () => {
  expect(routes[0]).toEqual(expect.objectContaining({ index: true, file: 'routes/home.tsx' }))

  const router = createMemoryRouter([{ path: '*', element: <Nav /> }], { initialEntries: ['/'] })
  render(<RouterProvider router={router} />)
  expect(screen.getByRole('link', { current: 'page' }).textContent).toBe('Home')
})

test('leads with what is in the accounts, then the month and the budgets low or over', async () => {
  show()
  await screen.findByRole('button', { name: 'Currency: CAD. Change' })
  expect(figure()).toBe('CAD 1,000.00')
  await waitFor(() => expect(text(hero())).toContain('in 2 accounts'))
  expect(others()).toBe('PHP -5.50')
  expect(await barsSay()).toContain('Nov -40.00, Dec +25.00')
  expect(text(hero())).toContain('+CAD 25.00 in Dec so far, -CAD 40.00 in Nov')
  expect(text(hero())).toContain('Month by month')
  // Nothing says by how much the accounts changed: that is in the row "Kept" only, of what was kept.
  expect(text(hero())).not.toContain('this month')

  // The code stands small before the amount, and is in the amount itself for a screen reader.
  await waitFor(async () =>
    expect(await rowsOf('December so far')).toEqual([
      'KeptCAD 300.00 in, CAD 275.00 outCAD +CAD 25.00 > /cash-flow?currency=CAD',
      // 800 budgeted for spending, the yearly one included, and 1570 spent.
      'Over the budgetsAll CAD budgets togetherCAD CAD 770.00 over > /budgets?currency=CAD',
    ]),
  )
  // The three with the smallest share left: not the used up, the yearly or the income ones.
  // The favourite has its star, and nothing below the name of what is over: the amount says it.
  await waitFor(async () =>
    expect(await budgetsNamed()).toEqual([
      'Far overCAD 100.00 over',
      'Over favouriteCAD 10.00 over',
      'LowerRunning lowCAD 5.00 left',
    ]),
  )
  expect(tones()).toEqual(['over', 'over', 'low'])
  expect(text(group('Budgets low or over'))).toContain('monthly, 3 days to go')
  expect(screen.queryByRole('button', { name: 'Add transaction' })).toBeNull()
  expect(screen.queryByText('Loading…')).toBeNull()
})

test.each([
  ['with the server', true],
  ['with sample data', false],
])('%s, Home has exactly the two groups', async (_, savesBooks) => {
  show({ savesBooks })
  await budgetsNamed()
  expect(groups()).toEqual(['December so far', 'Budgets low or over'])
})

test('a tap on the green area changes nothing, and there is no line to slide over nor a button for a graph', async () => {
  show()
  await bars()
  await screen.findByText(/in 2 accounts/)
  const before = hero().innerHTML
  for (const element of [hero(), await bars(), within(hero()).getByText('Month by month')]) {
    fireEvent.pointerDown(element, { clientX: 100, clientY: 100 })
    fireEvent.click(element, { clientX: 100, clientY: 100, detail: 1 })
  }
  expect(hero().innerHTML).toBe(before)
  expect(screen.queryByRole('slider')).toBeNull()
  expect(screen.queryByRole('group', { name: 'Graph' })).toBeNull()
  // Choosing the currency is all that the green area has to press.
  expect(within(hero()).getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual([
    'Currency: CAD. Change',
  ])
  expect(text(hero())).not.toContain('Tap to switch')
})

test.each([
  ['chosen at the figure', 'choice'],
  ['swiped to', 'swipe'],
])('another currency, %s, changes the whole page, and the links go there in it', async (_, how) => {
  show({ lines: [...LINES, line('Fare', '90.00', '100.00', { currency: 'PHP' })] })
  await screen.findByRole('button', { name: 'Currency: CAD. Change' })
  if (how === 'swipe') swipe(-120)
  else {
    fireEvent.click(screen.getByRole('button', { name: 'Currency: CAD. Change' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'PHP' }))
  }
  expect(figure()).toBe('-PHP 5.50')
  expect(others()).toBe('CAD 1,000.00')
  await waitFor(() => expect(text(hero())).toContain('in 1 account'))
  expect(await barsSay()).toContain('in PHP: ')
  expect(text(hero())).toContain('-PHP 10.00 in Dec so far')
  await waitFor(async () =>
    expect(await rowsOf('December so far')).toEqual([
      'KeptPHP 50.00 in, PHP 60.00 outPHP -PHP 10.00 > /cash-flow?currency=PHP',
      'Left in the budgetsAll PHP budgets togetherPHP PHP 10.00 > /budgets?currency=PHP',
    ]),
  )
  expect(await budgetsNamed()).toEqual(['FareRunning lowPHP 10.00 left'])

  // And back, round the end.
  if (how === 'swipe') swipe(-120)
  else {
    fireEvent.click(screen.getByRole('button', { name: 'Currency: PHP. Change' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'CAD' }))
  }
  expect(figure()).toBe('CAD 1,000.00')
  expect(await barsSay()).toContain('in CAD: ')
})

test('spending without any budget is furthest over, and with none low or over it says so', async () => {
  show({ lines: [line('Far over', '200.00'), line('Unplanned', '5.00', '0.00'), line('Nothing at all', '0.00', '0.00')] })
  await waitFor(async () =>
    expect(await budgetsNamed()).toEqual([
      'UnplannedCAD 5.00 over',
      'Far overCAD 100.00 over',
    ]),
  )
  cleanup()

  show({ lines: [line('Fine', '10.00'), line('Used up', '100.00')] })
  const none = await screen.findByRole('region', { name: 'Budgets low or over' })
  expect(await within(none).findByText('None in CAD')).not.toBeNull()
  expect(within(none).queryByRole('link')).toBeNull()
})

/** Holds a row until its menu is there, and lets go. */
async function holdRow(row: HTMLElement) {
  fireEvent.pointerDown(tapOn(row), { clientX: 100, clientY: 100, button: 0 })
  await act(() => new Promise((resolve) => setTimeout(resolve, HOLD_MS + 100)))
  fireEvent.pointerUp(tapOn(row), { clientX: 100, clientY: 100 })
  fireEvent.click(tapOn(row), { detail: 1 })
  return screen.getByRole('dialog')
}
const entriesOf = (menu: HTMLElement) => within(menu).getAllByRole('button').map((button) => text(button))

test('a tap on a budget shows its details there, as on Budgets', async () => {
  show()
  const row = await budgetRow('Lower')
  expect(tapOn(row).getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(tapOn(row))
  expect(tapOn(row).getAttribute('aria-expanded')).toBe('true')
  for (const fact of ['SpentCAD 95.00 of CAD 100.00', 'Left5.0% (low is under 25%)', 'Counts forDecember']) {
    expect(text(row)).toContain(fact)
  }
  expect(screen.getByTestId('where').textContent).toBe('/')
  fireEvent.click(tapOn(row))
  expect(text(row)).not.toContain('Counts for')
})

test.each([
  ['with the server', true, ['Remove from favourites', 'See transactions', 'Edit budget', 'Delete budget…']],
  ['with sample data', false, ['Remove from favourites', 'See transactions']],
])('%s, holding a budget offers its actions, and none moves a favourite', async (_, savesBooks, entries) => {
  // Two favourites among those named, which on Budgets could change places.
  const favourites = [
    { categoryId: 'Over', currency: 'CAD' },
    { categoryId: 'Lower', currency: 'CAD' },
  ]
  show({ savesBooks, answers: { listFavourites: () => Promise.resolve(favourites) } })
  await waitFor(async () => expect((await budgetsNamed())[1]).toContain('favourite'))
  expect(entriesOf(await holdRow(await budgetRow('Over')))).toEqual(entries)
})

test('the menu of a budget leads to its transactions', async () => {
  show()
  const menu = await holdRow(await budgetRow('Far over'))
  expect(entriesOf(menu)[0]).toBe('Add to favourites')
  fireEvent.click(within(menu).getByRole('button', { name: 'See transactions' }))
  expect(screen.getByTestId('where').textContent).toBe('/transactions?category=Far+over&currency=CAD')
})

test.each([
  ['Edit budget', 'Budget for Far over'],
  ['Delete budget…', 'Delete budget?'],
])('the menu of a budget has "%s", which opens its dialog', async (entry, title) => {
  show({ savesBooks: true })
  const menu = await holdRow(await budgetRow('Far over'))
  fireEvent.click(within(menu).getByRole('button', { name: entry }))
  expect(text(screen.getByRole('dialog'))).toContain(title)
})

test('the dialog of a budget stays while the budget stops being low, and does not come back later', async () => {
  let lines = [line('Food', '95.00')]
  const { client } = show({ savesBooks: true, answers: { listBudgets: () => Promise.resolve({ lines, totals: [] }) } })
  fireEvent.click(within(await holdRow(await budgetRow('Food'))).getByRole('button', { name: 'Edit budget' }))

  // As after a change made elsewhere.
  lines = [line('Food', '1.00')]
  await act(() => client.invalidateQueries())
  await waitFor(() => expect(text(group('Budgets low or over'))).toContain('None in CAD'))
  expect(text(screen.getByRole('dialog'))).toContain('Budget for Food')
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('a budget becomes a favourite from its menu, and shows its star', async () => {
  const saved: unknown[] = []
  let favourites: { categoryId: string; currency: string }[] = []
  show({
    answers: {
      listFavourites: () => Promise.resolve(favourites),
      saveFavourites: (list, next) => {
        saved.push([list, next])
        favourites = next
        return Promise.resolve()
      },
    },
  })
  await waitFor(async () => expect(await budgetsNamed()).toHaveLength(3))
  expect(text(group('Budgets low or over'))).not.toContain('favourite')
  const menu = await holdRow(await budgetRow('Lower'))
  fireEvent.click(within(menu).getByRole('button', { name: 'Add to favourites' }))
  // Where it was: Home keeps its order.
  await waitFor(async () =>
    expect(await budgetsNamed()).toEqual([
      'Far overCAD 100.00 over',
      'OverCAD 10.00 over',
      'Lower favouriteRunning lowCAD 5.00 left',
    ]),
  )
  expect(saved).toEqual([['budgets', [{ categoryId: 'Lower', currency: 'CAD' }]]])
})

test.each([
  ['with the server', true, ['Favourite', 'See transactions', 'Edit budget', 'Delete budget']],
  ['with sample data', false, ['Favourite', 'See transactions']],
])('%s, a wide screen has buttons for the same in each row', async (_, savesBooks, names) => {
  // Wide enough for a table.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 1000, top: 0, bottom: 0 } as DOMRect)
  show({ savesBooks })
  const row = await budgetRow('Over')
  await waitFor(() =>
    expect(within(row).getAllByRole('button').map(nameOf)).toEqual(names.map((name) => `${name}: Over (CAD)`)),
  )
  expect(within(row).getByRole('button', { name: 'Favourite: Over (CAD)' }).getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(within(row).getByRole('button', { name: 'See transactions: Over (CAD)' }))
  expect(screen.getByTestId('where').textContent).toBe('/transactions?category=Over&currency=CAD')
})

/** What a button is called. */
const nameOf = (button: Element) => button.getAttribute('aria-label') ?? text(button)

test.each([
  ['with the server', true],
  ['with sample data', false],
])('%s, outside its budgets Home has nothing to press but adding and the currency', async (_, savesBooks) => {
  show({ savesBooks, lines: [...LINES, line('Fare', '90.00', '100.00', { currency: 'PHP' })] })
  await budgetsNamed()
  for (const name of ['CAD', 'PHP']) {
    expect(await barsSay()).toContain(`in ${name}: `)
    const outside = screen.getAllByRole('button').filter((button) => !group('Budgets low or over').contains(button))
    // Adding, where the books are saved. Every link leads to a page.
    expect(outside.map(nameOf)).toEqual([...(savesBooks ? ['Add transaction'] : []), `Currency: ${name}. Change`])
    expect(screen.queryByRole('link', { name: /add|edit|delete|favourite/i })).toBeNull()
    swipe(-120)
  }
})

test('opening Home and changing its currency asks only for accounts, budgets, favourites and cash flow, and changes nothing', async () => {
  // The server's own source, so that every request that leaves the page is seen.
  const requests: string[] = []
  vi.stubGlobal('fetch', (url: string, request?: RequestInit) => {
    const path = url.replace(/\?.*/, '')
    requests.push(`${request?.method ?? 'GET'} ${path}`)
    const answers: Record<string, unknown> = {
      '/api/accounts': ACCOUNTS,
      '/api/account-summary': SUMMARY,
      '/api/cash-flow': { lines: [], totals: [], firstMonth: '2029-05' },
      '/api/cash-flow/months': MONTHS,
      '/api/budgets': { lines: LINES, totals: [] },
      '/api/favourites/budgets': [],
    }
    return Promise.resolve(path in answers ? Response.json(answers[path]) : Response.json({}, { status: 404 }))
  })
  open(Home, createServerSource())
  await budgetsNamed()
  for (const name of ['PHP', 'CAD']) {
    swipe(-120)
    expect(await barsSay()).toContain(`in ${name}: `)
  }
  fireEvent.click(screen.getByRole('button', { name: 'Currency: CAD. Change' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'PHP' }))
  await budgetsAreThere()

  // Each one once: no report, no suggestion, no list of transactions.
  expect(requests.sort()).toEqual([
    'GET /api/account-summary',
    'GET /api/accounts',
    'GET /api/budgets',
    'GET /api/cash-flow',
    'GET /api/cash-flow/months',
    'GET /api/favourites/budgets',
  ])
})

test('one currency has nothing to choose, and January has no month before it', async () => {
  vi.setSystemTime(new Date(2031, 0, 3, 12))
  show({
    accounts: CAD_ONLY.slice(0, 1),
    summary: summaryOf(['CAD', '700.00']),
    answers: { listCashFlowMonths: () => Promise.resolve([kept('2031-01', '0.00', '-1800.00', '-1800.00')]) },
  })
  await waitFor(() => expect(text(hero())).toContain('in 1 account'))
  expect(figure()).toBe('CAD 700.00')
  expect(await barsSay()).toBe('Kept in each month of 2031, in CAD: Jan -1,800.00')
  expect(text(hero())).toContain('-CAD 1,800.00 in Jan so far')
  expect(text(hero())).not.toContain('in Dec')
  expect((await rowsOf('January so far'))[0]).toContain('-CAD 1,800.00 >')
  expect(screen.queryByRole('button', { name: /^Currency/ })).toBeNull()
  expect(screen.queryByRole('list', { name: 'In other currencies' })).toBeNull()
  // Nor does a swipe go anywhere.
  swipe(-120)
  expect(figure()).toBe('CAD 700.00')
})

test('a currency without any payment has its balance, and nothing kept', async () => {
  show({ summary: summaryOf(['CAD', '1000.00'], ['USD', '50.00']) })
  fireEvent.click(await screen.findByRole('button', { name: 'Currency: CAD. Change' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'USD' }))
  expect(figure()).toBe('USD 50.00')
  expect(await barsSay()).toContain('Nov 0.00, Dec 0.00')
  expect((await rowsOf('December so far')).map((row) => row.replace(/>.*/, ''))).toEqual([
    'KeptUSD 0.00 in, USD 0.00 outUSD USD 0.00 ',
    'Left in the budgetsNo USD spending budgets yet ',
  ])
  expect(text(group('Budgets low or over'))).toContain('None in USD')
})

test('without accounts it says so, and how to add one', async () => {
  show({ accounts: [], summary: summaryOf() })
  expect(await screen.findByText(/No accounts yet/)).not.toBeNull()
  expect(screen.getByRole('link', { name: 'Add an account' }).getAttribute('href')).toBe('/sharing')
  expect(document.querySelector('[data-hero]')).toBeNull()
})

/** An answer that fails until it is mended. */
function failing<Answer>(answer: () => Promise<Answer>) {
  const state = { fails: true, ask: () => (state.fails ? Promise.reject(new Error('No answer')) : answer()) }
  return state
}

test('the figure loads, fails and comes back with the account summary', async () => {
  const summary = failing(() => Promise.resolve(SUMMARY))
  show({ answers: { getAccountSummary: summary.ask } })
  expect(screen.getByText('Loading…')).not.toBeNull()
  expect(document.querySelector('[data-hero]')).toBeNull()

  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toContain('Your data could not be loaded.')
  expect(document.querySelector('[data-hero]')).toBeNull()

  summary.fails = false
  fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
  await bars()
  expect(figure()).toBe('CAD 1,000.00')
  expect(screen.queryByText('Your data could not be loaded.')).toBeNull()
})

test('the figure waits for nothing else, and says nothing of the accounts until they are known', async () => {
  const never = () => new Promise<never>(() => undefined)
  show({ answers: { listAccounts: never, listCashFlowMonths: never, listBudgets: never, getCashFlow: never } })
  await screen.findByRole('button', { name: 'Currency: CAD. Change' })
  expect(figure()).toBe('CAD 1,000.00')
  expect(text(hero())).not.toMatch(/\d accounts?/)
  expect(text(hero())).toContain('Loading…')
  expect(screen.queryByRole('img', { name: /^Kept/ })).toBeNull()
  for (const name of ['December so far', 'Budgets low or over']) expect(text(group(name))).toContain('Loading…')
})

test('without the accounts, their number fails on its own and comes back', async () => {
  const accounts = failing(() => Promise.resolve(ACCOUNTS))
  show({ answers: { listAccounts: accounts.ask } })
  const alert = await screen.findByRole('alert')
  expect(hero().contains(alert)).toBe(true)
  expect(alert.textContent).toContain('The accounts could not be counted.')
  expect(figure()).toBe('CAD 1,000.00')
  expect(text(hero())).not.toMatch(/\d accounts?/)
  await bars()

  accounts.fails = false
  fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(text(hero())).toContain('in 2 accounts'))
  expect(screen.queryByRole('alert')).toBeNull()
})

test.each([
  ['the months of Cash Flow', 'listCashFlowMonths'],
  ['the first month', 'getCashFlow'],
] as const)('without %s the graph fails on its own and comes back', async (_, name) => {
  const answer = failing<never>(() =>
    Promise.resolve((name === 'getCashFlow' ? { lines: [], totals: [], firstMonth: '2029-05' } : MONTHS) as never),
  )
  show({ answers: { [name]: answer.ask } })
  await screen.findByRole('button', { name: 'Currency: CAD. Change' })
  const alert = await within(hero()).findByRole('alert')
  expect(alert.textContent).toContain('The graph could not be loaded.')
  expect(figure()).toBe('CAD 1,000.00')
  expect(screen.queryByRole('img', { name: /^Kept/ })).toBeNull()
  answer.fails = false
  fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
  await bars()
})

test('the month and the budgets low or over each say what failed, and try again', async () => {
  const months = failing(() => Promise.resolve(MONTHS))
  const budgets = failing(() => Promise.resolve({ lines: LINES, totals: [] }))
  show({ answers: { listCashFlowMonths: months.ask, listBudgets: budgets.ask } })
  const month = await screen.findByRole('region', { name: 'December so far' })
  const low = group('Budgets low or over')
  await within(month).findByRole('alert')
  await within(low).findByRole('alert')
  // The row is of the same answer as the bars.
  expect(text(month)).not.toContain('Kept')

  budgets.fails = false
  fireEvent.click(within(low).getByRole('button', { name: 'Try again' }))
  await budgetsNamed()
  await within(month).findByRole('link', { name: /the budgets/ })
  months.fails = false
  fireEvent.click(within(month).getByRole('button', { name: 'Try again' }))
  await within(month).findByRole('link', { name: /^Kept/ })
  expect(within(month).queryByRole('alert')).toBeNull()
})

test('when a month begins, the figures of the one before are not shown as those of the new one', async () => {
  vi.setSystemTime(new Date(2030, 11, 31, 23))
  let answer: (summary: AccountSummary) => void = () => undefined
  let answerBudgets: (lines: BudgetLine[]) => void = () => undefined
  const { again } = show({
    accounts: CAD_ONLY,
    answers: {
      // The server and the sample data give the budgets of the day on which they are asked.
      listBudgets: () =>
        new Date().getMonth() === 11
          ? Promise.resolve({ lines: LINES, totals: [] })
          : new Promise((resolve) => {
              answerBudgets = (lines) => resolve({ lines, totals: [] })
            }),
      getAccountSummary: ({ month }) =>
        month === '2030-12'
          ? Promise.resolve(summaryOf(['CAD', '2500.00']))
          : new Promise((resolve) => {
              answer = resolve
            }),
    },
  })
  await bars()
  expect(figure()).toBe('CAD 2,500.00')
  expect(await budgetsNamed()).toHaveLength(3)

  vi.setSystemTime(new Date(2031, 0, 1, 8))
  again()
  expect(await screen.findByText('Loading…')).not.toBeNull()
  expect(document.querySelector('[data-hero]')).toBeNull()
  expect(document.body.textContent).not.toContain('2,500.00')

  answer(summaryOf(['CAD', '700.00']))
  await waitFor(() => expect(figure()).toBe('CAD 700.00'))
  await waitFor(() => expect(text(hero())).toContain('in Jan so far'))
  expect(text(hero())).not.toContain('in Dec')
  // The budgets of January have not come: those of December do not stand in for them.
  expect(text(group('January so far'))).not.toMatch(/the budgets/)
  expect(text(group('Budgets low or over'))).toContain('Loading…')
  expect(budgetRows()).toEqual([])

  answerBudgets([line('Food', '1.00')])
  await waitFor(() => expect(text(group('January so far'))).toContain('Left in the budgets'))
  expect(text(group('Budgets low or over'))).toContain('None in CAD')
})

test('after a transaction is added on Transactions, Home shows the new figures', async () => {
  const data = { balance: '1000.00', kept: '25.00', used: '80.00', payments: 0 }
  const posted: string[] = []
  vi.stubGlobal('fetch', (_: string, request?: RequestInit) => {
    if (request?.method === 'POST') {
      posted.push(request.body as string)
      Object.assign(data, { balance: '900.00', kept: '-75.00', used: '180.00', payments: 1 })
      return Promise.resolve(Response.json({ id: 'new' }, { status: 201 }))
    }
    return Promise.resolve(Response.json([]))
  })
  const source = {
    savesBooks: true,
    listAccounts: () => Promise.resolve(CAD_ONLY),
    listCategories: () => Promise.resolve([]),
    listFavourites: () => Promise.resolve([]),
    getAccountSummary: () =>
      Promise.resolve({
        balances: [],
        currencies: [{ currency: 'CAD', balance: data.balance, in: '0', out: '0', months: Array(12).fill('0') }],
      }),
    getCashFlow: () => Promise.resolve({ lines: [], totals: [], firstMonth: '2029-05' }),
    listCashFlowMonths: () => Promise.resolve([kept('2030-12', '300.00', '-275.00', data.kept)]),
    listBudgets: () => Promise.resolve({ lines: [line('Food', data.used)], totals: [] }),
    listTransactions: () => Promise.resolve(transactionPage(data.payments)),
    listLooseEntries: () => Promise.resolve({ items: [], total: 0, nextCursor: null, totals: [] }),
  } as unknown as DataSource
  const router = createMemoryRouter(
    [
      { path: '/', element: <Home /> },
      { path: '/transactions', element: <Transactions /> },
    ],
    { initialEntries: ['/'] },
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DataContext value={source}>
        <RouterProvider router={router} />
      </DataContext>
    </QueryClientProvider>,
  )
  await budgetsAreThere()
  await waitFor(() => expect(figure()).toBe('CAD 1,000.00'))

  await act(() => router.navigate('/transactions'))
  fireEvent.click(await screen.findByRole('button', { name: 'Add transaction' }))
  const dialog = screen.getByRole('dialog')
  await within(dialog).findByLabelText('Amount in CAD')
  fireEvent.change(within(dialog).getByLabelText('What for'), { target: { value: 'Kite string' } })
  fireEvent.change(within(dialog).getByLabelText('Amount in CAD'), { target: { value: '100' } })
  fireEvent.submit(dialog.querySelector('form')!)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(posted).toHaveLength(1)

  await act(() => router.navigate('/'))
  await waitFor(() => expect(figure()).toBe('CAD 900.00'))
  await waitFor(() => expect(text(hero())).toContain('-CAD 75.00 in Dec so far'))
  await waitFor(async () =>
    expect((await rowsOf('December so far')).join()).toMatch(/-CAD 75\.00 > .*CAD 80\.00 over/),
  )
  await waitFor(async () =>
    expect(await budgetsNamed()).toEqual(['FoodCAD 80.00 over']),
  )
})

test('after a budget is edited on Budgets, Home shows the new figures', async () => {
  const data = { budget: '100.00' }
  const sent: string[] = []
  vi.stubGlobal('fetch', (url: string, request?: RequestInit) => {
    if (request?.method && request.method !== 'GET') {
      sent.push(`${request.method} ${url}`)
      data.budget = (JSON.parse(request.body as string) as { amount: string }).amount
    }
    return Promise.resolve(Response.json([]))
  })
  const source = {
    savesBooks: true,
    listAccounts: () => Promise.resolve(CAD_ONLY),
    listCategories: () => Promise.resolve([]),
    listFavourites: () => Promise.resolve([]),
    getAccountSummary: () => Promise.resolve(summaryOf(['CAD', '1000.00'])),
    getCashFlow: () => Promise.resolve({ lines: [], totals: [], firstMonth: '2029-05' }),
    listCashFlowMonths: () => Promise.resolve(MONTHS),
    listBudgets: () => Promise.resolve({ lines: [line('Food', '95.00', data.budget)], totals: [] }),
    listBudgetMonths: () => Promise.resolve([]),
  } as unknown as DataSource
  const router = pages(source)
  await waitFor(async () =>
    expect(await budgetsNamed()).toEqual(['FoodRunning lowCAD 5.00 left']),
  )
  expect((await rowsOf('December so far'))[1]).toContain('CAD 5.00 >')

  await act(() => router.navigate('/budgets'))
  fireEvent.click(await screen.findByRole('button', { name: 'Edit budget: Food (CAD)' }))
  const dialog = screen.getByRole('dialog')
  fireEvent.change(within(dialog).getByLabelText('CAD for a month'), { target: { value: '50' } })
  fireEvent.submit(dialog.querySelector('form')!)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(sent).toEqual([expect.stringMatching(/^PATCH \S*budgets\/Food$/)])

  await act(() => router.navigate('/'))
  await waitFor(async () => expect(await budgetsNamed()).toEqual(['FoodCAD 45.00 over']))
  expect((await rowsOf('December so far'))[1]).toContain('CAD 45.00 over >')
})

// A new transaction from Home is in the currency that Home shows.

/** Home with these accounts, showing PHP or CAD, with "Add transaction" tapped. */
async function addFromHome(shown: 'CAD' | 'PHP', accounts: typeof ACCOUNTS, answers: Answers = {}) {
  const posted: unknown[] = []
  vi.stubGlobal('fetch', (_: string, request?: RequestInit) => {
    if (request?.method !== 'POST') return Promise.resolve(Response.json([]))
    posted.push(JSON.parse(request.body as string))
    return Promise.resolve(Response.json({ id: 'new' }, { status: 201 }))
  })
  show({ savesBooks: true, accounts, answers })
  await budgetsAreThere()
  if (shown === 'PHP') swipe(-120)
  expect(figure()).toContain(shown)
  fireEvent.click(screen.getByRole('button', { name: 'Add transaction' }))
  return { posted, dialog: screen.getByRole('dialog') }
}

const offered = (dialog: HTMLElement) =>
  [...within(dialog).getByLabelText<HTMLSelectElement>('Account').options].map((one) => one.text)

function fillAndSave(dialog: HTMLElement, currency: string) {
  fireEvent.change(within(dialog).getByLabelText('What for'), { target: { value: 'Kite string' } })
  fireEvent.change(within(dialog).getByLabelText(`Amount in ${currency}`), { target: { value: '100' } })
  fireEvent.submit(dialog.querySelector('form')!)
}

test.each([
  ['CAD', 'a', ['Daily (CAD)', 'Spare (CAD)']],
  ['PHP', 'c', ['Island (PHP)']],
] as const)('a transaction added on Home while it shows %s goes to an account in it', async (name, account, names) => {
  const { posted, dialog } = await addFromHome(name, ACCOUNTS)
  await within(dialog).findByLabelText(`Amount in ${name}`)
  await waitFor(() => expect(offered(dialog)).toEqual(names))
  fillAndSave(dialog, name)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(posted).toEqual([expect.objectContaining({ accountId: account, amount: '-100' })])
})

test('with no account of one\'s own in the currency on Home, no other takes the transaction', async () => {
  const shared = { id: 'd', name: 'Theirs', currency: 'PHP', ownerId: 'them', isMine: false }
  const { dialog } = await addFromHome('PHP', [...CAD_ONLY, shared])
  await waitFor(() => expect(text(dialog)).toContain('you have none of your own in PHP yet'))
  expect(dialog.querySelector('form')).toBeNull()
  expect(within(dialog).queryByRole('button', { name: 'Save' })).toBeNull()
})

test('while the accounts are not there, the drawer from Home stays in its currency and saves nothing', async () => {
  const { posted, dialog } = await addFromHome('PHP', ACCOUNTS, { listAccounts: () => new Promise(() => undefined) })
  fillAndSave(dialog, 'PHP')
  expect(text(dialog)).toContain('Your accounts could not be loaded')
  expect(posted).toEqual([])
})

// Home next to the other pages, on the same data. Its figures are theirs.

/** Home and the pages its rows lead to, one at a time, so that a row can be followed. */
function pages(source: DataSource) {
  cleanup()
  const router = createMemoryRouter(
    [
      { path: '/', element: <Home /> },
      { path: '/budgets', element: <Budgets /> },
      { path: '/cash-flow', element: <CashFlow /> },
    ],
    { initialEntries: ['/'] },
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DataContext value={source}>
        <RouterProvider router={router} />
      </DataContext>
    </QueryClientProvider>,
  )
  return router
}

/** One page on its own, as if it were the one that is open. */
function open(Page: ComponentType, source: DataSource) {
  cleanup()
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DataContext value={source}>
        <MemoryRouter>
          <Page />
        </MemoryRouter>
      </DataContext>
    </QueryClientProvider>,
  )
}

/** The amount of the large figure with its sign, once it is there. */
const large = async () => {
  await waitFor(() => expect(hero().querySelector('dd')?.textContent).toMatch(/\d\.\d\d/))
  return /-?\D*?([\d,]+\.\d\d)/.exec(figure())![0].replace(/[A-Z]{3}\s/, '')
}
const amountsIn = (value: string) => value.match(/[+-]?(?:[A-Z]{3} )?[\d,]+\.\d\d/g)!.map((one) => one.replace(/[A-Z]{3} /, ''))

/** What Home shows in one currency. */
async function homeFigures(source: DataSource, name: string) {
  open(Home, source)
  fireEvent.click(await screen.findByRole('button', { name: /^Currency: / }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }))
  const balance = await large()
  const otherBalances = within(screen.getByRole('list', { name: 'In other currencies' }))
    .getAllByRole('listitem')
    .map((item) => text(item).split(' '))
  const inDecember = amountsIn(text((await within(hero()).findByText(/in Dec so far/)).closest('p')!))[0]!
  const bar = /Dec ([+-]?[\d,]+\.\d\d)/.exec(await barsSay())![1]!
  const [keptRow, budgetRow] = await waitFor(async () => {
    const rows = await rowsOf('December so far')
    expect(rows).toHaveLength(2)
    return rows
  })
  // Scrolled, the header names the large figure.
  vi.spyOn(window, 'scrollY', 'get').mockReturnValue(500)
  const box = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: 0, bottom: 0 } as DOMRect)
  fireEvent.scroll(window)
  const short = text(screen.getByRole('button', { name: /^What we have/ }))
  box.mockRestore()
  vi.spyOn(window, 'scrollY', 'get').mockReturnValue(0)
  return {
    balance,
    short,
    others: otherBalances,
    // The last amount of the row is the figure of the row; before it are what came in and went out.
    kept: amountsIn(keptRow!.replace(/ >.*/, '')).at(-1)!,
    inDecember,
    bar,
    budget: amountsIn(budgetRow!.replace(/ >.*/, '')).at(-1)!,
  }
}

/** A figure of another page, in one currency. */
async function figureOf(Page: ComponentType, source: DataSource, name: string) {
  open(Page, source)
  const button = await screen.findByRole('button', { name: /^Currency: / })
  if (!button.getAttribute('aria-label')!.includes(name)) {
    fireEvent.click(button)
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }))
  }
  const amount = await large()
  return { amount, words: text(hero()) }
}

/** The balance of one currency on Transactions, with all accounts. */
async function balanceOnTransactions(source: DataSource, name: string) {
  open(Transactions, source)
  await waitFor(() => expect(hero().querySelector('dd')?.textContent).toMatch(/\d\.\d\d/))
  if (figure().includes(name)) return large()
  const row = within(hero()).getByRole('rowheader', { name: new RegExp(`^${name}`) })
  return amountsIn(text(row))[0]!
}

const unsigned = (amount: string) => amount.replace(/^[+-]/, '')

test.each(['CAD', 'PHP'])('the figures in %s are those of Transactions, Cash Flow and Budgets', async (name) => {
  vi.setSystemTime(new Date(2026, 11, 28, 12))
  const source = createSampleSource({ today: '2026-12-28' })
  const home = await homeFigures(source, name)

  expect(await balanceOnTransactions(source, name)).toBe(home.balance)
  expect(home.short).toContain(unsigned(home.balance))
  for (const [code, amount] of home.others) expect(await balanceOnTransactions(source, code!)).toBe(amount)

  const flow = await figureOf(CashFlow, source, name)
  expect(flow.amount).toBe(unsigned(home.kept))
  expect(home.kept.startsWith('-')).toBe(flow.words.includes('more out than in'))
  expect(home.bar).toBe(home.kept)
  expect(home.inDecember).toBe(home.kept)

  expect((await figureOf(Budgets, source, name)).amount).toBe(home.budget)
})

test('a payment dated next January is in the large figure, as in the balance, but not in December', async () => {
  vi.setSystemTime(new Date(2026, 11, 28, 12))
  // Data that goes on into January, seen on 28 December. The budgets are those of December.
  const later = createSampleSource({ today: '2027-01-28' })
  const inDecember = createSampleSource({ today: '2026-12-28' })
  const source: DataSource = { ...later, listBudgets: (filter) => inDecember.listBudgets(filter) }

  // The CAD accounts, each with the balance after its newest payment.
  const newest = new Map<string, Transaction>()
  for (const accountId of ['chequing', 'savings']) {
    newest.set(accountId, (await later.listTransactions({ accountIds: [accountId] })).items[0]!)
  }
  expect([...newest.values()].some(({ date }) => date >= '2027-01-01')).toBe(true)
  const balance = addAmounts(...[...newest.values()].map((one) => one.balance))

  const home = await homeFigures(source, 'CAD')
  expect(home.balance.replaceAll(',', '')).toBe(balance)
  expect(await balanceOnTransactions(source, 'CAD')).toBe(home.balance)
  const december = (await later.listCashFlowMonths({ from: '2026-12', until: '2026-12' })).find(
    (one) => one.currency === 'CAD',
  )!
  expect(home.kept.replace(/[+,]/g, '')).toBe(december.net)
  expect(home.bar).toBe(home.kept)
  expect((await figureOf(CashFlow, source, 'CAD')).amount).toBe(unsigned(home.kept))
})

/** Follows a row of Home in one currency, and returns the last amount of the row. */
async function follow(source: DataSource, currency: string, row: RegExp) {
  const router = pages(source)
  fireEvent.click(await screen.findByRole('button', { name: /^Currency: / }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: currency }))
  const link = await screen.findByRole('link', { name: row })
  const shown = amountsIn(text(link)).at(-1)!
  fireEvent.click(link)
  await waitFor(() => expect(router.state.location.search).toBe(`?currency=${currency}`))
  return shown
}

test.each([
  ['Kept', /^Kept/],
  ['the budgets', /the budgets/],
])('with PHP chosen, the row for %s opens its page on the PHP figure', async (_, row) => {
  vi.setSystemTime(new Date(2026, 11, 28, 12))
  const source = createSampleSource({ today: '2026-12-28' })
  const shown = await follow(source, 'PHP', row)
  await screen.findByRole('button', { name: 'Currency: PHP. Change' })
  expect(await large()).toBe(unsigned(shown))
  expect(figure()).toContain('PHP')
})

test.each([
  ['28 December', new Date(2030, 11, 28, 12), 'CAD', 'Far over', 'over'],
  ['28 December', new Date(2030, 11, 28, 12), 'CAD', 'Lower', 'left'],
  ['28 December', new Date(2030, 11, 28, 12), 'PHP', 'Fare', 'left'],
  ['28 December', new Date(2030, 11, 28, 12), 'PHP', 'Ferry', 'over'],
  ['3 January', new Date(2031, 0, 3, 12), 'CAD', 'Over', 'over'],
  ['3 January', new Date(2031, 0, 3, 12), 'PHP', 'Fare', 'left'],
])(
  'on %s, the %3$s budget %4$s has the same amount on Home and on Budgets',
  async (_, day, currency, item, words) => {
    vi.setSystemTime(day)
    const lines = [
      ...LINES,
      line('Fare', '90.00', '100.00', { currency: 'PHP' }),
      line('Ferry', '130.00', '100.00', { currency: 'PHP' }),
    ]
    const source = {
      savesBooks: false,
      listAccounts: () => Promise.resolve(ACCOUNTS),
      listCategories: () => Promise.resolve([]),
      listFavourites: () => Promise.resolve([{ categoryId: 'Over', currency: 'CAD' }]),
      getAccountSummary: () => Promise.resolve(SUMMARY),
      getCashFlow: () => Promise.resolve({ lines: [], totals: [], firstMonth: '2029-05' }),
      listCashFlowMonths: () => Promise.resolve(MONTHS),
      listBudgets: () => Promise.resolve({ lines, totals: [] }),
      listBudgetMonths: () => Promise.resolve([]),
    } as unknown as DataSource
    const router = pages(source)
    fireEvent.click(await screen.findByRole('button', { name: /^Currency: / }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: currency }))
    const onHome = await budgetRow(item)
    const shown = amountsIn(rowText(onHome)).at(-1)!
    await act(() => router.navigate(`/budgets?currency=${currency}`))

    await screen.findByRole('heading', { level: 1, name: 'Budgets' })
    await screen.findByRole('button', { name: `Currency: ${currency}. Change` })
    const list = await screen.findByRole('table', { name: 'Budgets' })
    const row = await waitFor(() => {
      const found = within(list)
        .getAllByRole('row')
        .filter((one) => text(one).startsWith(item))
      expect(found).toHaveLength(1)
      return found[0]!
    })
    expect(text(row)).toContain(`${shown} ${words}`)
    expect(text(row)).toContain(`${currency} `)
    // The star of a favourite is here, and so are the actions.
    if (item === 'Over') expect(text(row)).toContain('favourite')
    expect(within(row).getByRole('button', { name: `Favourite: ${item} (${currency})` })).not.toBeNull()
  },
)

test('a currency without any budget still opens Budgets in it, and another can be chosen there', async () => {
  const source = {
    savesBooks: false,
    listAccounts: () => Promise.resolve(ACCOUNTS),
    listCategories: () => Promise.resolve([]),
    listFavourites: () => Promise.resolve([]),
    getAccountSummary: () => Promise.resolve(SUMMARY),
    getCashFlow: () => Promise.resolve({ lines: [], totals: [], firstMonth: '2029-05' }),
    listCashFlowMonths: () => Promise.resolve(MONTHS),
    listBudgets: () => Promise.resolve({ lines: LINES, totals: [] }),
    listBudgetMonths: () => Promise.resolve([]),
  } as unknown as DataSource
  cleanup()
  const router = createMemoryRouter(
    [
      { path: '/', element: <Home /> },
      { path: '/budgets', element: <Budgets /> },
    ],
    { initialEntries: ['/'] },
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DataContext value={source}>
        <RouterProvider router={router} />
      </DataContext>
    </QueryClientProvider>,
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Currency: CAD. Change' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'PHP' }))
  fireEvent.click(await screen.findByRole('link', { name: /in the budgets/ }))

  await screen.findByRole('heading', { level: 1, name: 'Budgets' })
  await waitFor(() => expect(screen.getByText('No budgets yet.')).not.toBeNull())
  expect(figure()).toBe('PHP 0.00')
  expect(text(hero())).toContain('budgeted')
  // None of the CAD budgets is shown under it.
  expect(screen.queryByText('Far over')).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Currency: PHP. Change' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'CAD' }))
  expect((await screen.findAllByText('Far over')).length).toBeGreaterThan(0)
  expect(figure()).toContain('CAD')
})
