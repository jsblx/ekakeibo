// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ComponentType } from 'react'
import { createMemoryRouter, MemoryRouter, RouterProvider, useLocation } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { accountShares, changeOf, monthEnds, runningKept } from '../../app/components/HomeGraphPage.tsx'
import { Nav } from '../../app/components/Nav.tsx'
import { countText } from '../../app/components/PagedList.tsx'
import { READ_MS } from '../../app/components/Page.tsx'
import { HOLD_MS } from '../../app/components/useHold.ts'
import { addAmounts, compareShares, subtract } from '../../app/data/money.ts'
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
import CategoryRules from '../../app/routes/category-rules.tsx'
import Home from '../../app/routes/home.tsx'
import Reports from '../../app/routes/reports.tsx'
import routes from '../../app/routes.ts'
import Transactions from '../../app/routes/transactions.tsx'
import Transfers from '../../app/routes/transfers.tsx'
import { moreFromServer } from '../more-from-server.ts'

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
  // The server's forecast, as the Reports page and the server's own source ask for it. Nothing is suggested.
  vi.stubGlobal('fetch', (url: string) => Promise.resolve(Response.json(url.includes('suggestions') ? [] : forecastFor(url))))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** At the end of the year, by currency. */
const AHEAD: Record<string, string> = { CAD: '4321.00', PHP: '-765.40' }

const figures = { soFar: '0.00', rest: '0.00', forecast: '0.00' }

/** The server's forecast for what the address asks. */
function forecastFor(url: string, values: object = {}) {
  const asked = new URL(url, 'http://localhost').searchParams
  const currency = asked.get('currency')!
  return {
    currency,
    firstMonth: '2029-05',
    // Without a year in the question, that of the day asked from, as the server has it.
    year: Number((asked.get('year') ?? asked.get('today')!).slice(0, 4)),
    basedOn: 12,
    lines: [],
    income: figures,
    spending: figures,
    net: figures,
    cashNow: '1000.00',
    cashAtYearEnd: AHEAD[currency],
    ...values,
  }
}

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

/** `ends` is what was in the accounts at the end of each month, `balance` also has what is dated later. */
const currency = (name: string, ends: string[], balance = ends.at(-1)!) => ({
  currency: name,
  balance,
  in: '0',
  out: '0',
  months: [],
  cash: { before: ends[0]!, months: ends },
})
/** A year in which nothing moved. */
const summaryOf = (...currencies: [name: string, balance: string][]): AccountSummary => ({
  balances: [],
  currencies: currencies.map(([name, balance]) => currency(name, Array<string>(12).fill(balance))),
})
/** `count` months, of which the last ones are these; before them it was as at the first of these. */
const ending = (...last: string[]) => [...Array<string>(12 - last.length).fill(last[0]!), ...last]
/** The CAD balance has a rent of next January in it, which the end of December has not. */
const SUMMARY: AccountSummary = {
  balances: [],
  currencies: [
    currency('CAD', ending('900.00', '850.00', '975.00', '1000.00'), '-800.00'),
    currency('PHP', ending('4.50', '-5.50')),
  ],
}

const forecast = (name: string, cashAtYearEnd: string, basedOn = 12) =>
  ({ currency: name, year: 2030, basedOn, cashAtYearEnd }) as Awaited<ReturnType<DataSource['getForecast']>>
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

/** For sources of which a test is about something else. */
const QUIET = {
  getForecast: (name: string) => Promise.resolve(forecast(name, '1234.00')),
  countSuggestions: () => Promise.resolve({ pairs: 0, rules: 0 }),
  listTransactions: () => Promise.resolve(transactionPage(0)),
}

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

const PAIRS_ASKED = 'GET /api/transfer-suggestions'
const RULES_ASKED = 'GET /api/rule-suggestions'
type Suggestions = { pairs: number | 'fails'; rules: number | 'fails' }

/**
 * A server that suggests so many, as `answers` has it when it is asked. Returns what was asked of the
 * two, as it is asked.
 */
function suggest(answers: Suggestions) {
  const asked: string[] = []
  vi.stubGlobal('fetch', (url: string, request?: RequestInit) => {
    const name = url === '/api/transfer-suggestions' ? 'pairs' : url === '/api/rule-suggestions' ? 'rules' : null
    if (!name) return Promise.resolve(Response.json(url.includes('reports') ? forecastFor(url) : []))
    asked.push(`${request?.method ?? 'GET'} ${url}`)
    const count = answers[name]
    if (count === 'fails') return Promise.resolve(Response.json({}, { status: 500 }))
    return Promise.resolve(Response.json(name === 'pairs' ? pairsOf(count) : rulesOf(count)))
  })
  return asked
}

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
    | 'getForecast'
    | 'countSuggestions'
    | 'listTransactions'
  >
>

/** The year's figure asked of the server as the app asks it, which `fetch` answers. */
const FROM_SERVER: Answers = { getForecast: (currency) => createServerSource().getForecast(currency) }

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
    ...QUIET,
    ...answers,
  } as unknown as DataSource
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const page = () => (
    <QueryClientProvider client={client}>
      <DataContext value={moreFromServer(source)}>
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

/** What stands for each currency beside an amount. */
const SYMBOLS: Record<string, string> = { CAD: 'C$', PHP: '₱', USD: '$' }
const text = (element: Element) => element.textContent.replaceAll('\u00a0', ' ')
const group = (name: string | RegExp) => screen.getByRole('region', { name })
const groups = () => screen.getAllByRole('region').map((one) => text(within(one).getByRole('heading', { level: 2 })))
const rowsOf = async (name: string | RegExp) =>
  within(await screen.findByRole('region', { name }))
    .findAllByRole('link')
    .then((links) => links.map((link) => `${text(link)} > ${link.getAttribute('href')}`))
const hero = () => document.querySelector<HTMLElement>('[data-hero]')!
const figure = () => text(hero().querySelector('dd')!)
/** The name under the graph, which a tap changes: of the one that shows. */
const graphSwitch = () => within(screen.getByRole('group', { name: 'Graph' })).getByRole('button')
/** As a click that goes to that graph, if it is not the one that shows. */
const graphName = (name: 'In the accounts' | 'Monthly') =>
  graphSwitch().textContent === name ? document.createElement('button') : graphSwitch()
const lineOfAccounts = () => screen.findByRole('img', { name: /^Money in [A-Z]{3} accounts at the end of each month/ })
const lineSays = async () => (await lineOfAccounts()).getAttribute('aria-label')!.replaceAll('\u00a0', ' ')
/** Changes to the bars, if they are not there, and finds them. */
const bars = async () => {
  await screen.findByRole('group', { name: 'Graph' })
  fireEvent.click(graphName('Monthly'))
  return screen.findByRole('img', { name: /^Kept in each month of / })
}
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
  expect(figure()).toBe('C$1,000.00')
  // Beside the figure: by how much the money changed this month.
  await waitFor(() => expect(text(hero())).toContain('in 2 accounts, +C$25.00 this month'))
  expect(others()).toBe('-₱5.50')
  // The line is the graph at first.
  expect(graphSwitch().textContent).toBe('In the accounts')
  expect(await lineSays()).toContain('Sep 900.00, Oct 850.00, Nov 975.00, Dec 1,000.00')
  expect(screen.queryByRole('img', { name: /^Kept/ })).toBeNull()
  expect(await barsSay()).toContain('Nov -40.00, Dec +25.00')
  expect(text(hero())).toContain('+C$25.00 in Dec so far, -C$40.00 in Nov')

  // The symbol stands small before the number, and is in the amount itself for a screen reader.
  await waitFor(async () =>
    expect(await rowsOf('December so far')).toEqual([
      'KeptC$300.00 in, -C$275.00 out+C$25.00 > /cash-flow?currency=CAD',
      // 800 budgeted for spending, the yearly one included, and 1570 spent.
      'Over the budgetsAll CAD budgets togetherC$770.00 over > /budgets?currency=CAD',
    ]),
  )
  // The three with the smallest share left: not the used up, the yearly or the income ones.
  // The favourite has its star, and nothing below the name of what is over: the amount says it.
  await waitFor(async () =>
    expect(await budgetsNamed()).toEqual([
      'Far overC$100.00 over',
      'Over favouriteC$10.00 over',
      'LowerRunning lowC$5.00 left',
    ]),
  )
  expect(tones()).toEqual(['over', 'over', 'low'])
  expect(text(group('Budgets low or over'))).toContain('monthly, 3 days to go')
  expect(screen.queryByRole('button', { name: 'Add transaction' })).toBeNull()
  await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull())
})

test.each([
  ['with the server', true],
  ['with sample data', false],
])('%s, Home shows where the year is going and what is suggested, and each line leads to its page', async (_, savesBooks) => {
  const asked = suggest({ pairs: 2, rules: 1 })
  const { client } = show({
    savesBooks,
    answers: {
      getForecast: (name) => Promise.resolve(forecast(name, '1500.00')),
      listTransactions: () => Promise.resolve(transactionPage(4)),
    },
  })
  await budgetsNamed()
  await screen.findByRole('link', { name: /category rule suggested/ })
  await waitFor(() => expect(client.isFetching()).toBe(0))
  expect(groups()).toEqual(['December so far', 'Budgets low or over', 'Where this is going', 'To look at'])
  const year = group('Where this is going')
  await waitFor(() => expect(text(year)).toContain('CAD at the end of 2030'))
  expect(text(year)).toContain('If December goes on like the months before')
  expect(text(year)).toContain('C$1,500.00')
  expect([...year.querySelectorAll('a')].map((one) => one.getAttribute('href'))).toEqual([
    '/reports/forecast?currency=CAD',
  ])
  expect(asked.sort()).toEqual([RULES_ASKED, PAIRS_ASKED])
  expect(await rowsOf('To look at')).toEqual([
    '4 transactions without a category > /transactions?category=none',
    '2 pairs that look like transfers > /transfers',
    '1 category rule suggested > /category-rules',
  ])
})

test.each([
  ['with the server', true],
  ['with sample data', false],
])('%s, with nothing suggested Home has exactly its three groups', async (_, savesBooks) => {
  show({ savesBooks })
  await budgetsNamed()
  expect(groups()).toEqual(['December so far', 'Budgets low or over', 'Where this is going'])
})

test('with nothing suggested there is nothing to look at, and with no month to go by no sum for the year', async () => {
  show({ answers: { getForecast: (name) => Promise.resolve(forecast(name, '1000.00', 0)) } })
  await budgetsNamed()
  const year = group('Where this is going')
  await waitFor(() => expect(text(year)).toContain('No complete month to go by yet'))
  expect(text(year)).not.toContain('1,000.00')
  expect(screen.queryByRole('region', { name: 'To look at' })).toBeNull()
})

test('the year and the suggestions each say when they could not be loaded, and try again', async () => {
  const year = failing(() => Promise.resolve(forecast('CAD', '1500.00')))
  const answers: Suggestions = { pairs: 'fails', rules: 'fails' }
  suggest(answers)
  show({ savesBooks: true, answers: { getForecast: year.ask } })
  const going = await screen.findByRole('region', { name: 'Where this is going' })
  const look = await screen.findByRole('region', { name: 'To look at' })
  await within(going).findByRole('alert')
  year.fails = false
  fireEvent.click(within(going).getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(text(going)).toContain('1,500.00'))
  expect(text(look)).not.toMatch(/\d/)
  answers.pairs = 50
  answers.rules = 3
  fireEvent.click(within(look).getByRole('button', { name: 'Try again' }))
  // The server suggests no more than fifty at a time.
  await waitFor(() => expect(text(group('To look at'))).toContain('50 or more pairs that look like transfers'))
  await waitFor(() => expect(text(group('To look at'))).toContain('3 category rules suggested'))
  expect(screen.queryByRole('alert')).toBeNull()
})

// The pairs that look like transfers, and the suggested category rules.

test.each([
  [1, 1, ['1 pair that looks like a transfer', '1 category rule suggested']],
  [2, 3, ['2 pairs that look like transfers', '3 category rules suggested']],
  [49, 50, ['49 pairs that look like transfers', '50 category rules suggested']],
  [50, 0, ['50 or more pairs that look like transfers']],
  [0, 2, ['2 category rules suggested']],
  [0, 0, []],
])('with %i pairs and %i rules, Home says so', async (pairs, rules, words) => {
  suggest({ pairs, rules })
  const { client } = show({ savesBooks: true })
  await budgetsNamed()
  await waitFor(() => expect(client.isFetching()).toBe(0))
  const shown = screen.queryByRole('region', { name: 'To look at' })
  expect([...(shown?.querySelectorAll('a') ?? [])].map(text)).toEqual(words)
  expect(shown === null).toBe(words.length === 0)
})

test.each([
  ['pairs', '1 category rule suggested', '2 pairs that look like transfers', PAIRS_ASKED],
  ['rules', '2 pairs that look like transfers', '1 category rule suggested', RULES_ASKED],
] as const)('when the %s fail, the rest stays, and only they are asked for again', async (name, stays, comes, again) => {
  const answers: Suggestions = { pairs: 2, rules: 1, [name]: 'fails' }
  const asked = suggest(answers)
  const count = vi.fn(withoutCategory(4))
  show({ savesBooks: true, answers: { listTransactions: count } })
  const look = await screen.findByRole('region', { name: 'To look at' })
  await within(look).findByRole('alert')
  await within(look).findByRole('link', { name: stays })
  await within(look).findByRole('link', { name: '4 transactions without a category' })
  expect(text(look)).toContain('Not all of this could be loaded.')
  expect(within(look).queryByRole('link', { name: comes })).toBeNull()
  // Neither a zero for what did not come.
  expect(look.querySelectorAll('a')).toHaveLength(2)

  asked.length = 0
  answers[name] = name === 'pairs' ? 2 : 1
  fireEvent.click(within(look).getByRole('button', { name: 'Try again' }))
  await within(look).findByRole('link', { name: comes })
  expect(screen.queryByRole('alert')).toBeNull()
  expect(asked).toEqual([again])
  expect(count).toHaveBeenCalledTimes(1)
})

test('when only the count of transactions fails, the suggestions are not asked for again', async () => {
  const asked = suggest({ pairs: 2, rules: 1 })
  const count = failing(withoutCategory(4))
  show({ savesBooks: true, answers: { listTransactions: count.ask } })
  const look = await screen.findByRole('region', { name: 'To look at' })
  await within(look).findByRole('alert')
  await within(look).findByRole('link', { name: '1 category rule suggested' })
  asked.length = 0
  count.fails = false
  fireEvent.click(within(look).getByRole('button', { name: 'Try again' }))
  await within(look).findByRole('link', { name: '4 transactions without a category' })
  expect(asked).toEqual([])
})

test('the pairs and rules are of all currencies, and stay when another one is shown', async () => {
  const asked = suggest({ pairs: 2, rules: 1 })
  show({ savesBooks: true })
  await screen.findByRole('link', { name: '1 category rule suggested' })
  const before = await rowsOf('To look at')
  swipe(-120)
  expect(figure()).toBe('-₱5.50')
  expect(await rowsOf('To look at')).toEqual(before)
  expect(asked.sort()).toEqual([RULES_ASKED, PAIRS_ASKED])
})

/** As many pairs and rules as the server could answer with. */
const pairsOf = (count: number) =>
  Array.from({ length: count }, (_, at) => {
    const side = (id: string, accountName: string, amount: string) => ({
      id,
      date: '2030-12-20',
      description: `Jar ${at}`,
      accountName,
      money: { amount, currency: 'CAD' },
    })
    return { id: `pair-${at}`, out: side(`out-${at}`, 'Daily', '-10.00'), in: side(`in-${at}`, 'Spare', '10.00') }
  })
const rulesOf = (count: number) =>
  Array.from({ length: count }, (_, at) => ({
    words: `harbour ${at}`,
    categoryId: 'Food',
    category: 'Living',
    item: 'Food',
    count: 2,
    ruleId: null,
  }))

test.each([
  [/pairs that look like transfers/, '/transfers', 'Transfers', /^Not a transfer: /, 3],
  [/category rules suggested/, '/category-rules', 'Category rules', /^Dismiss the suggested rule: /, 2],
])('the line %s opens its page, which has the same number', async (name, path, heading, ofOne, count) => {
  suggest({ pairs: 3, rules: 2 })
  const source = {
    savesBooks: true,
    listAccounts: () => Promise.resolve(ACCOUNTS),
    listCategories: () => Promise.resolve([]),
    listFavourites: () => Promise.resolve([]),
    getAccountSummary: () => Promise.resolve(SUMMARY),
    ...QUIET,
    getCashFlow: () => Promise.resolve({ lines: [], totals: [], firstMonth: '2029-05' }),
    listCashFlowMonths: () => Promise.resolve(MONTHS),
    listBudgets: () => Promise.resolve({ lines: LINES, totals: [] }),
  } as unknown as DataSource
  const router = createMemoryRouter(
    [
      { path: '/', element: <Home /> },
      { path: '/transfers', element: <Transfers /> },
      { path: '/category-rules', element: <CategoryRules /> },
    ],
    { initialEntries: ['/'] },
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DataContext value={moreFromServer(source)}>
        <RouterProvider router={router} />
      </DataContext>
    </QueryClientProvider>,
  )
  const link = await screen.findByRole('link', { name })
  expect(text(link)).toMatch(new RegExp(`^${count} `))
  fireEvent.click(link)

  expect(router.state.location.pathname).toBe(path)
  await screen.findByRole('heading', { level: 1, name: heading })
  // Each of them can be said no to, once.
  await waitFor(() => expect(screen.getAllByRole('button', { name: ofOne })).toHaveLength(count))
})

// How many transactions have no category.

/** A first page with fewer rows than match: the number is not that of the rows, nor of the lines. */
const withoutCategory = (payments: number) => () =>
  Promise.resolve({ ...transactionPage(payments), total: payments + 3, nextCursor: 'more' })
const NONE_LINK = '/transactions?category=none'
const lineWithout = () => screen.queryByRole('link', { name: /without a category/ })

test('asks for exactly what Transactions does with only "No category" chosen', async () => {
  const asked: unknown[] = []
  show({
    answers: {
      listTransactions: (query) => {
        asked.push(query)
        return withoutCategory(2)()
      },
    },
  })
  await screen.findByRole('link', { name: '2 transactions without a category' })
  expect(asked).toStrictEqual([{ search: '', accountIds: [], categoryIds: ['none'], cursor: undefined }])
})

test.each([
  [1234, '1,234 transactions without a category'],
  [1, '1 transaction without a category'],
])('%i without a category is the first line to look at, in the last group', async (payments, words) => {
  suggest({ pairs: 2, rules: 1 })
  show({ savesBooks: true, answers: { listTransactions: withoutCategory(payments) } })
  await budgetsNamed()
  await screen.findByRole('link', { name: words })
  await screen.findByRole('link', { name: /category rule suggested/ })
  expect(groups()).toEqual(['December so far', 'Budgets low or over', 'Where this is going', 'To look at'])
  expect(await rowsOf('To look at')).toEqual([
    `${words} > ${NONE_LINK}`,
    '2 pairs that look like transfers > /transfers',
    '1 category rule suggested > /category-rules',
  ])
})

test('with none without a category there is no line for it', async () => {
  suggest({ pairs: 1, rules: 0 })
  const { client } = show({ savesBooks: true })
  await screen.findByRole('region', { name: 'To look at' })
  await waitFor(() => expect(client.isFetching()).toBe(0))
  expect(lineWithout()).toBeNull()
  expect(text(group('To look at'))).not.toContain('without a category')
})

test('the count says when it could not be loaded, tries again, and the rest of Home works', async () => {
  const count = failing(withoutCategory(4))
  show({ answers: { listTransactions: count.ask } })
  const look = await screen.findByRole('region', { name: 'To look at' })
  expect(within(look).getByRole('alert').textContent).toContain('This could not be loaded.')
  expect(text(look)).not.toMatch(/\d/)
  await budgetsNamed()
  expect(await rowsOf('December so far')).toHaveLength(2)
  expect(figure()).toBe('C$1,000.00')

  count.fails = false
  fireEvent.click(within(look).getByRole('button', { name: 'Try again' }))
  await screen.findByRole('link', { name: '4 transactions without a category' })
  expect(screen.queryByRole('alert')).toBeNull()
})

test('a failed count stands below the suggestions that did come', async () => {
  suggest({ pairs: 0, rules: 1 })
  show({ savesBooks: true, answers: { listTransactions: () => Promise.reject(new Error('No answer')) } })
  const look = await screen.findByRole('region', { name: 'To look at' })
  await waitFor(() => expect(text(look)).toContain('Not all of this could be loaded.'))
  expect(text(look)).toContain('1 category rule suggested')
  expect(text(look)).not.toContain('without a category')
})

test('the number is of all currencies, and stays when another one is shown', async () => {
  const ask = vi.fn(withoutCategory(7))
  show({ answers: { listTransactions: ask } })
  await screen.findByRole('link', { name: '7 transactions without a category' })
  swipe(-120)
  expect(figure()).toBe('-₱5.50')
  expect(screen.getByRole('link', { name: '7 transactions without a category' })).not.toBeNull()
  expect(ask).toHaveBeenCalledTimes(1)
})

test.each([
  ['with the server', true],
  ['with sample data', false],
])('%s, the line is there and leads to Transactions', async (_, savesBooks) => {
  show({ savesBooks, answers: { listTransactions: withoutCategory(3) } })
  const link = await screen.findByRole('link', { name: '3 transactions without a category' })
  expect(link.getAttribute('href')).toBe(NONE_LINK)
})

test('two sample payments have no category, and the line of the sample data says so', async () => {
  const source = createSampleSource()
  const { payments } = await source.listTransactions({ search: '', accountIds: [], categoryIds: ['none'] })
  expect(payments).toBe(2)
  open(Home, source)
  await waitFor(() => expect(lineWithout()).not.toBeNull())
  expect(text(lineWithout()!)).toContain('2 transactions without a category')
})

test('the line opens Transactions with "No category" chosen and the same number', async () => {
  const sample = createSampleSource()
  // The sample data has only two without a category. Those of one category stand in here: more than a page.
  const source: DataSource = {
    ...sample,
    listTransactions: (query) =>
      sample.listTransactions(query.categoryIds?.includes('none') ? { ...query, categoryIds: ['Groceries'] } : query),
  }
  const { items, payments } = await source.listTransactions({ categoryIds: ['none'] })
  expect(payments).toBeGreaterThan(items.length)
  const router = pages(source)
  const words = countText(payments, ['transaction without a category', 'transactions without a category'])
  fireEvent.click(await screen.findByRole('link', { name: words }))

  await screen.findByRole('heading', { level: 1, name: 'Transactions' })
  expect(router.state.location.pathname + router.state.location.search).toBe(NONE_LINK)
  await screen.findByText(countText(payments, ['transaction', 'transactions']))
})

/** The line, 390 wide as it is drawn, with a finger or a mouse at `x`. */
function slideTo(x: number) {
  const reading = hero().querySelector<HTMLElement>('[data-reads]')!
  vi.spyOn(reading, 'getBoundingClientRect').mockReturnValue({ left: 0, width: 390 } as DOMRect)
  pointer(reading, 'pointermove', x)
}

/** As a mouse event, which carries a position in jsdom for certain. */
const pointer = (element: Element, type: 'pointerdown' | 'pointermove' | 'click', x: number) =>
  fireEvent(element, new MouseEvent(type, { clientX: x, clientY: 100, detail: 1, bubbles: true }))

test('a slide over the line reads an earlier month, and the arrow keys do too', async () => {
  show()
  await lineOfAccounts()
  await waitFor(() => expect(text(hero())).toContain('in 2 accounts'))

  slideTo((390 * 9) / 11)
  expect(text(hero())).toContain('C$850.00 at the end of Oct')
  expect(text(hero())).not.toContain('this month')
  // The large figure stays.
  expect(figure()).toBe('C$1,000.00')
  slideTo(-20)
  expect(text(hero())).toContain('C$900.00 at the end of Jan')
  slideTo(500)
  expect(text(hero())).toContain('C$1,000.00 now')

  const slider = screen.getByRole('slider', { name: 'Money in CAD accounts, choose a month' })
  fireEvent.change(slider, { target: { value: '10' } })
  expect(text(hero())).toContain('C$975.00 at the end of Nov')
  expect(slider.getAttribute('aria-valuetext')!.replaceAll('\u00a0', ' ')).toBe('C$975.00 at the end of Nov')

  // Another currency starts at the present again, and so does the other graph.
  swipe(-120)
  expect(text(hero())).toContain('in 1 account, -₱10.00 this month')
  slideTo(0)
  expect(text(hero())).toContain('₱4.50 at the end of Jan')
  // With the bars, what was kept stands there instead.
  fireEvent.click(graphName('Monthly'))
  expect(text(hero())).toContain('in Dec so far')
  fireEvent.click(graphName('In the accounts'))
  expect(text(hero())).toContain('this month')
})

test('a slow slide over the line reads and does not change the currency, a quick swipe does', async () => {
  show()
  await lineOfAccounts()
  const finger = (held: number) => {
    const reading = hero().querySelector<HTMLElement>('[data-reads]')!
    const at = (type: string, x: number, time: number) => {
      const event = new Event(type, { bubbles: true })
      const touch = [{ clientX: x, clientY: 100 }]
      Object.defineProperties(event, {
        timeStamp: { value: time },
        touches: { value: touch },
        changedTouches: { value: touch },
      })
      fireEvent(reading, event)
    }
    at('touchstart', 300, 1000)
    at('touchend', 100, 1000 + held)
  }
  finger(READ_MS + 100)
  expect(figure()).toBe('C$1,000.00')
  finger(100)
  expect(figure()).toBe('-₱5.50')
})

/** A tap, without moving. */
function tap(element: Element) {
  pointer(element, 'pointerdown', 100)
  pointer(element, 'click', 100)
}

test('a tap on the green area or on the name below it switches between the two graphs', async () => {
  show()
  await lineOfAccounts()
  const shows = async (graph: 'line' | 'bars') => {
    expect(screen.queryByRole('img', { name: /^Money in / }) !== null).toBe(graph === 'line')
    if (graph === 'bars') await screen.findByRole('img', { name: /^Kept in/ })
    else expect(screen.queryByRole('img', { name: /^Kept in/ })).toBeNull()
    expect(graphSwitch().textContent).toBe(graph === 'line' ? 'In the accounts' : 'Monthly')
    expect(graphSwitch().querySelectorAll('i')).toHaveLength(2)
  }

  tap(hero())
  await shows('bars')
  tap(await screen.findByRole('img', { name: /^Kept in/ }))
  await shows('line')
  tap(await lineOfAccounts())
  await shows('bars')
  fireEvent.click(graphSwitch())
  await shows('line')
  fireEvent.click(graphSwitch())
  await shows('bars')

  // A drag is not a tap.
  pointer(hero(), 'pointerdown', 100)
  pointer(hero(), 'click', 180)
  await shows('bars')
  // Nor does choosing the currency switch.
  fireEvent.click(screen.getByRole('button', { name: 'Currency: CAD. Change' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'PHP' }))
  await shows('bars')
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
  expect(figure()).toBe('-₱5.50')
  expect(others()).toBe('C$1,000.00')
  await waitFor(() => expect(text(hero())).toContain('in 1 account'))
  expect(await barsSay()).toContain('in PHP: ')
  expect(text(hero())).toContain('-₱10.00 in Dec so far')
  await waitFor(async () =>
    expect(await rowsOf('December so far')).toEqual([
      'Kept₱50.00 in, -₱60.00 out-₱10.00 > /cash-flow?currency=PHP',
      'Left in the budgetsAll PHP budgets together₱10.00 > /budgets?currency=PHP',
    ]),
  )
  expect(await budgetsNamed()).toEqual(['FareRunning low₱10.00 left'])

  // And back, round the end.
  if (how === 'swipe') swipe(-120)
  else {
    fireEvent.click(screen.getByRole('button', { name: 'Currency: PHP. Change' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'CAD' }))
  }
  expect(figure()).toBe('C$1,000.00')
  expect(await barsSay()).toContain('in CAD: ')
})

test('spending without any budget is furthest over, and with none low or over it says so', async () => {
  show({ lines: [line('Far over', '200.00'), line('Unplanned', '5.00', '0.00'), line('Nothing at all', '0.00', '0.00')] })
  await waitFor(async () =>
    expect(await budgetsNamed()).toEqual([
      'UnplannedC$5.00 over',
      'Far overC$100.00 over',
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
  for (const fact of ['Spent-C$95.00 of C$100.00', 'Left5.0% (low is under 25%)', 'Counts forDecember']) {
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
      'Far overC$100.00 over',
      'OverC$10.00 over',
      'Lower favouriteRunning lowC$5.00 left',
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
    expect(outside.map(nameOf)).toEqual([
      ...(savesBooks ? ['Add transaction'] : []),
      `Currency: ${name}. Change`,
      'Monthly',
    ])
    expect(screen.queryByRole('link', { name: /add|edit|delete|favourite/i })).toBeNull()
    swipe(-120)
  }
})

test('opening Home and changing its currency asks only for what it shows, and changes nothing', async () => {
  // The server's own source, so that every request that leaves the page is seen.
  const requests: string[] = []
  const asked: string[] = []
  vi.stubGlobal('fetch', (url: string, request?: RequestInit) => {
    const path = url.replace(/\?.*/, '')
    requests.push(`${request?.method ?? 'GET'} ${path}`)
    if (path === '/api/reports/forecast') asked.push(url.replace(/^[^?]*\?/, ''))
    const answers: Record<string, unknown> = {
      '/api/reports/forecast': forecast(/currency=(\w+)/.exec(url)?.[1] ?? '', '1500.00'),
      '/api/transfer-suggestions': [{}],
      '/api/rule-suggestions': [{}, {}],
      '/api/accounts': ACCOUNTS,
      '/api/account-summary': SUMMARY,
      '/api/cash-flow': { lines: [], totals: [], firstMonth: '2029-05' },
      '/api/cash-flow/months': MONTHS,
      '/api/budgets': { lines: LINES, totals: [] },
      '/api/favourites/budgets': [],
      '/api/transactions': transactionPage(0),
    }
    return Promise.resolve(path in answers ? Response.json(answers[path]) : Response.json({}, { status: 404 }))
  })
  open(Home, createServerSource())
  await budgetsNamed()
  await screen.findByRole('link', { name: /^CAD at the end of 2030/ })
  swipe(-120)
  expect(await barsSay()).toContain('in PHP: ')
  await screen.findByRole('link', { name: /^PHP at the end of 2030/ })
  // The forecast once for each currency, and everything else once, also the count of what has no
  // category. No other report.
  const once = [
    'GET /api/account-summary',
    'GET /api/accounts',
    'GET /api/budgets',
    'GET /api/cash-flow',
    'GET /api/cash-flow/months',
    'GET /api/favourites/budgets',
    'GET /api/rule-suggestions',
    'GET /api/transactions',
    'GET /api/transfer-suggestions',
  ]
  const year = 'GET /api/reports/forecast'
  const inCurrency = (name: string) => `currency=${name}&today=2030-12-28`
  expect([...requests].sort()).toEqual([...once, year, year].sort())
  expect(asked).toEqual([inCurrency('CAD'), inCurrency('PHP')])

  swipe(-120)
  expect(await barsSay()).toContain('in CAD: ')
  fireEvent.click(screen.getByRole('button', { name: 'Currency: CAD. Change' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'PHP' }))
  await budgetsAreThere()

  const look = await screen.findByRole('region', { name: 'To look at' })
  expect(text(look)).toContain('1 pair that looks like a transfer')
  expect(text(look)).toContain('2 category rules suggested')

  // Going back and forth asks for nothing else again, and for the year only in a currency shown.
  expect(requests.filter((one) => one !== year).sort()).toEqual(once)
  expect(new Set(asked)).toEqual(new Set(['CAD', 'PHP'].map(inCurrency)))
})

// What is expected in the accounts at the end of the year.

const AHEAD_GROUP = 'Where this is going'

test('with the server, what is expected at the end of the year leads to the forecast', async () => {
  show({ savesBooks: true, answers: FROM_SERVER })
  await waitFor(async () =>
    expect(await rowsOf(AHEAD_GROUP)).toEqual([
      'CAD at the end of 2030If December goes on like the months beforeC$4,321.00 > /reports/forecast?currency=CAD',
    ]),
  )
  expect(groups().at(-1)).toBe(AHEAD_GROUP)
})

test('another currency shows its own figure, and never the one before under its name', async () => {
  let answer = () => {}
  vi.stubGlobal('fetch', (url: string) => {
    const response = () => Response.json(forecastFor(url))
    if (!url.includes('currency=PHP')) return Promise.resolve(response())
    return new Promise<Response>((resolve) => {
      answer = () => resolve(response())
    })
  })
  show({ savesBooks: true, answers: FROM_SERVER })
  await waitFor(() => expect(text(group(AHEAD_GROUP))).toContain('C$4,321.00'))

  swipe(-120)
  expect(text(group(AHEAD_GROUP))).toBe(`${AHEAD_GROUP}Loading…`)

  answer()
  await waitFor(async () =>
    expect(await rowsOf(AHEAD_GROUP)).toEqual([
      'PHP at the end of 2030If December goes on like the months before-₱765.40 > /reports/forecast?currency=PHP',
    ]),
  )
})

test.each([
  ['currency', { currency: 'PHP' }],
  ['year', { year: 2029 }],
])('an answer for another %s than asked for is not shown', async (_, values) => {
  vi.stubGlobal('fetch', (url: string) => Promise.resolve(Response.json(forecastFor(url, values))))
  const { client } = show({ savesBooks: true, answers: FROM_SERVER })
  await budgetsNamed()
  // The answer is there. The query from before the currency was known stays pending.
  const reports = () => client.getQueryCache().findAll({ queryKey: ['data', 'forecast'] })
  await waitFor(() => expect(reports().map((query) => query.state.status)).toContain('success'))
  expect(text(group(AHEAD_GROUP))).toBe(`${AHEAD_GROUP}Loading…`)
})

test('without a complete month, it says that there is none to go by', async () => {
  vi.stubGlobal('fetch', (url: string) =>
    Promise.resolve(Response.json(forecastFor(url, { basedOn: 0, cashAtYearEnd: '1000.00' }))),
  )
  show({ savesBooks: true, answers: FROM_SERVER })
  await waitFor(async () =>
    expect(await rowsOf(AHEAD_GROUP)).toEqual([
      'CAD at the end of 2030No complete month to go by yet > /reports/forecast?currency=CAD',
    ]),
  )
})

test('a failed forecast says so and tries again, and the rest of Home works', async () => {
  let fails = true
  vi.stubGlobal('fetch', (url: string) => {
    // Only the forecast fails here.
    if (url.includes('suggestions')) return Promise.resolve(Response.json([]))
    return Promise.resolve(fails ? Response.json({}, { status: 500 }) : Response.json(forecastFor(url)))
  })
  show({ savesBooks: true, answers: FROM_SERVER })
  const alert = await screen.findByRole('alert')
  expect(group(AHEAD_GROUP).contains(alert)).toBe(true)
  expect(alert.textContent).toContain('This could not be loaded.')
  await budgetsNamed()
  expect(await rowsOf('December so far')).toHaveLength(2)
  expect(figure()).toBe('C$1,000.00')

  fails = false
  fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(text(group(AHEAD_GROUP))).toContain('C$4,321.00'))
  expect(screen.queryByRole('alert')).toBeNull()
})

test('with sample data Home shows the four lines with sample figures, each leads to its page, and no server is asked', async () => {
  const fetched = vi.fn()
  vi.stubGlobal('fetch', fetched)
  const source = createSampleSource()
  // The sample source alone, as in the app: nothing here goes to a server.
  cleanup()
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DataContext value={source}>
        <MemoryRouter>
          <Home />
        </MemoryRouter>
      </DataContext>
    </QueryClientProvider>,
  )
  await waitFor(() => expect(text(group(AHEAD_GROUP))).toMatch(/CAD at the end of 2030.*C\$[\d,]+\.\d\d/))
  expect(await rowsOf(AHEAD_GROUP)).toEqual([expect.stringMatching(/ > \/reports\/forecast\?currency=CAD$/)])
  // As many as the pages they lead to list.
  const without = (await source.listTransactions({ search: '', accountIds: [], categoryIds: ['none'] })).payments
  expect(without).toBe(2)
  expect(await source.listTransferSuggestions()).toHaveLength(1)
  expect(await source.listRuleSuggestions()).toHaveLength(1)
  await waitFor(async () =>
    expect(await rowsOf('To look at')).toEqual([
      '2 transactions without a category > /transactions?category=none',
      '1 pair that looks like a transfer > /transfers',
      '1 category rule suggested > /category-rules',
    ]),
  )
  expect(fetched).not.toHaveBeenCalled()
})

test('the line opens the Forecast page on the same figure', async () => {
  const source = {
    savesBooks: true,
    listAccounts: () => Promise.resolve(ACCOUNTS),
    listCategories: () => Promise.resolve([]),
    listFavourites: () => Promise.resolve([]),
    getAccountSummary: () => Promise.resolve(SUMMARY),
    getCashFlow: () => Promise.resolve({ lines: [], totals: [], firstMonth: '2029-05' }),
    listCashFlowMonths: () => Promise.resolve(MONTHS),
    listBudgets: () => Promise.resolve({ lines: LINES, totals: [] }),
    ...FROM_SERVER,
    countSuggestions: QUIET.countSuggestions,
  } as unknown as DataSource
  const router = createMemoryRouter(
    [
      { path: '/', element: <Home /> },
      { path: '/reports/:report', element: <Reports /> },
    ],
    { initialEntries: ['/'] },
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DataContext value={moreFromServer(source)}>
        <RouterProvider router={router} />
      </DataContext>
    </QueryClientProvider>,
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Currency: CAD. Change' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'PHP' }))
  fireEvent.click(await screen.findByRole('link', { name: /^PHP at the end of 2030/ }))

  expect(router.state.location.pathname).toBe('/reports/forecast')
  expect(router.state.location.search).toBe('?currency=PHP')
  await screen.findByRole('heading', { level: 1, name: 'Reports' })
  await waitFor(() => expect(figure()).toBe('-₱765.40'))
  expect(text(hero())).toContain('at the end of 2030')
})

test('in January the line starts from what there was when the year began', async () => {
  vi.setSystemTime(new Date(2031, 0, 3, 12))
  const summary: AccountSummary = {
    balances: [],
    currencies: [{ ...currency('CAD', ['700.00']), cash: { before: '2500.00', months: ['700.00'] } }],
  }
  show({ accounts: CAD_ONLY.slice(0, 1), summary })
  expect(await lineSays()).toBe(
    'Money in CAD accounts at the end of each month of 2031: Start 2,500.00, Jan 700.00; the scale starts at C$430.00, not at zero',
  )
  await waitFor(() => expect(text(hero())).toContain('in 1 account, -C$1,800.00 this month'))
  expect(text(hero())).toContain('Tap to switch')
  slideTo(0)
  expect(text(hero())).toContain('C$2,500.00 when the year began')
})

test('one currency has nothing to choose, and January has no month before it', async () => {
  vi.setSystemTime(new Date(2031, 0, 3, 12))
  show({
    accounts: CAD_ONLY.slice(0, 1),
    summary: summaryOf(['CAD', '700.00']),
    answers: { listCashFlowMonths: () => Promise.resolve([kept('2031-01', '0.00', '-1800.00', '-1800.00')]) },
  })
  await waitFor(() => expect(text(hero())).toContain('in 1 account'))
  expect(figure()).toBe('C$700.00')
  expect(await barsSay()).toBe('Kept in each month of 2031, in CAD: Jan -1,800.00')
  expect(text(hero())).toContain('-C$1,800.00 in Jan so far')
  expect(text(hero())).not.toContain('in Dec')
  expect((await rowsOf('January so far'))[0]).toContain('-C$1,800.00 >')
  expect(screen.queryByRole('button', { name: /^Currency/ })).toBeNull()
  expect(screen.queryByRole('list', { name: 'In other currencies' })).toBeNull()
  // Nor does a swipe go anywhere.
  swipe(-120)
  expect(figure()).toBe('C$700.00')
})

test('a currency without any payment has its balance, and nothing kept', async () => {
  show({ summary: summaryOf(['CAD', '1000.00'], ['USD', '50.00']) })
  fireEvent.click(await screen.findByRole('button', { name: 'Currency: CAD. Change' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'USD' }))
  expect(figure()).toBe('$50.00')
  expect(await barsSay()).toContain('Nov 0.00, Dec 0.00')
  expect((await rowsOf('December so far')).map((row) => row.replace(/>.*/, ''))).toEqual([
    'Kept$0.00 in, $0.00 out$0.00 ',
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
  expect(figure()).toBe('C$1,000.00')
  expect(screen.queryByText('Your data could not be loaded.')).toBeNull()
})

test('the figure waits for nothing else, and says nothing of the accounts until they are known', async () => {
  const never = () => new Promise<never>(() => undefined)
  show({ answers: { listAccounts: never, listCashFlowMonths: never, listBudgets: never, getCashFlow: never } })
  await screen.findByRole('button', { name: 'Currency: CAD. Change' })
  expect(figure()).toBe('C$1,000.00')
  expect(text(hero())).not.toMatch(/\d accounts?/)
  // The line comes with the figure, the bars are still on their way.
  expect(await lineSays()).toContain('Dec 1,000.00')
  fireEvent.click(graphName('Monthly'))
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
  expect(figure()).toBe('C$1,000.00')
  expect(text(hero())).not.toMatch(/\d accounts?/)
  await bars()

  accounts.fails = false
  fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
  // The number stands with the line.
  fireEvent.click(graphName('In the accounts'))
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
  fireEvent.click(graphName('Monthly'))
  const alert = await within(hero()).findByRole('alert')
  expect(alert.textContent).toContain('The graph could not be loaded.')
  expect(figure()).toBe('C$1,000.00')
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
  expect(figure()).toBe('C$2,500.00')
  expect(await budgetsNamed()).toHaveLength(3)

  vi.setSystemTime(new Date(2031, 0, 1, 8))
  again()
  expect(await screen.findByText('Loading…')).not.toBeNull()
  expect(document.querySelector('[data-hero]')).toBeNull()
  expect(document.body.textContent).not.toContain('2,500.00')

  answer(summaryOf(['CAD', '700.00']))
  await waitFor(() => expect(figure()).toBe('C$700.00'))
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
      Promise.resolve({ balances: [], currencies: [currency('CAD', ending('975.00', data.balance))] }),
    ...QUIET,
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
      <DataContext value={moreFromServer(source)}>
        <RouterProvider router={router} />
      </DataContext>
    </QueryClientProvider>,
  )
  await budgetsAreThere()
  await waitFor(() => expect(figure()).toBe('C$1,000.00'))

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
  await waitFor(() => expect(figure()).toBe('C$900.00'))
  await waitFor(() => expect(text(hero())).toContain('-C$75.00 this month'))
  expect(await lineSays()).toContain('Nov 975.00, Dec 900.00')
  fireEvent.click(graphName('Monthly'))
  await waitFor(() => expect(text(hero())).toContain('-C$75.00 in Dec so far'))
  await waitFor(async () =>
    expect((await rowsOf('December so far')).join()).toMatch(/-C\$75\.00 > .*C\$80\.00 over/),
  )
  await waitFor(async () =>
    expect(await budgetsNamed()).toEqual(['FoodC$80.00 over']),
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
    ...QUIET,
    getCashFlow: () => Promise.resolve({ lines: [], totals: [], firstMonth: '2029-05' }),
    listCashFlowMonths: () => Promise.resolve(MONTHS),
    listBudgets: () => Promise.resolve({ lines: [line('Food', '95.00', data.budget)], totals: [] }),
    listBudgetMonths: () => Promise.resolve([]),
  } as unknown as DataSource
  const router = pages(source)
  await waitFor(async () =>
    expect(await budgetsNamed()).toEqual(['FoodRunning lowC$5.00 left']),
  )
  expect((await rowsOf('December so far'))[1]).toContain('C$5.00 >')

  await act(() => router.navigate('/budgets'))
  fireEvent.click(await screen.findByRole('button', { name: 'Edit budget: Food (CAD)' }))
  const dialog = screen.getByRole('dialog')
  fireEvent.change(within(dialog).getByLabelText('CAD for a month'), { target: { value: '50' } })
  fireEvent.submit(dialog.querySelector('form')!)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(sent).toEqual([expect.stringMatching(/^PATCH \S*budgets\/Food$/)])

  await act(() => router.navigate('/'))
  await waitFor(async () => expect(await budgetsNamed()).toEqual(['FoodC$45.00 over']))
  expect((await rowsOf('December so far'))[1]).toContain('C$45.00 over >')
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
  expect(figure()).toContain(SYMBOLS[shown])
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

test('with no account in the currency on Home, no other takes the transaction', async () => {
  const { dialog } = await addFromHome('PHP', CAD_ONLY)
  await waitFor(() => expect(text(dialog)).toContain('you have none in PHP yet'))
  expect(dialog.querySelector('form')).toBeNull()
  expect(within(dialog).queryByRole('button', { name: 'Save' })).toBeNull()
})

test('an account that is shared with the person takes a transaction from Home, named with its owner', async () => {
  const shared = { id: 'd', name: 'Theirs', currency: 'PHP', ownerId: 'them', ownerName: 'Robin Sample', isMine: false }
  const { posted, dialog } = await addFromHome('PHP', [...CAD_ONLY, shared])
  await waitFor(() => expect(offered(dialog)).toEqual(['Theirs (Robin Sample, PHP)']))
  expect(within(dialog).queryByRole('button', { name: 'Split into parts' })).toBeNull()
  fillAndSave(dialog, 'PHP')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(posted).toEqual([expect.objectContaining({ accountId: 'd', amount: '-100' })])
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
      { path: '/transactions', element: <Transactions /> },
    ],
    { initialEntries: ['/'] },
  )
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DataContext value={moreFromServer(source)}>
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
      <DataContext value={moreFromServer(source)}>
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
  return /-?\D*?([\d,]+\.\d\d)/.exec(figure())![0].replace(/C\$|\$|₱/, '')
}
const amountsIn = (value: string) => value.match(/[+-]?(?:C\$|\$|₱)?[\d,]+\.\d\d/g)!.map((one) => one.replace(/C\$|\$|₱/, ''))

/** What Home shows in one currency. */
async function homeFigures(source: DataSource, name: string) {
  open(Home, source)
  fireEvent.click(await screen.findByRole('button', { name: /^Currency: / }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name }))
  const balance = await large()
  const otherBalances = within(screen.getByRole('list', { name: 'In other currencies' }))
    .getAllByRole('listitem')
    .map((item) => {
      const code = Object.keys(SYMBOLS).find((one) => text(item).includes(SYMBOLS[one]!))
      return [code, text(item).replace(SYMBOLS[code!]!, '')]
    })
  // The line, and the words beside the figure about this month.
  const [, inNovember, atTheEnd] = /Nov (-?[\d,]+\.\d\d), Dec (-?[\d,]+\.\d\d)(?:;|$)/.exec(await lineSays())!
  const change = await waitFor(() => /([+-]?)(?:C\$|\$|₱)([\d,]+\.\d\d) this month/.exec(text(hero()))!.slice(1).join(''))
  const year = await waitFor(() => amountsIn(text(group('Where this is going'))).at(-1)!)
  fireEvent.click(graphName('Monthly'))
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
    inNovember: inNovember!,
    atTheEnd: atTheEnd!,
    change,
    year,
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
  if (figure().replace(/^[+-]/, '').startsWith(SYMBOLS[name]!)) return large()
  const row = within(hero()).getByRole('rowheader', { name: new RegExp(`^${SYMBOLS[name]!.replace('$', '\\$')}`) })
  return amountsIn(text(row))[0]!
}

const unsigned = (amount: string) => amount.replace(/^[+-]/, '')

test.each(['CAD', 'PHP'])('the figures in %s are those of Transactions, Cash Flow and Budgets', async (name) => {
  vi.setSystemTime(new Date(2026, 11, 28, 12))
  const source = createSampleSource({ today: '2026-12-28' })
  const home = await homeFigures(source, name)

  expect(await balanceOnTransactions(source, name)).toBe(home.balance)
  expect(home.short).toContain(unsigned(home.balance))
  // The line ends at the figure, its last step is what the words say, and the year goes on from there.
  expect(home.atTheEnd).toBe(home.balance)
  const plain = (amount: string) => amount.replace(/[+,]/g, '')
  expect(plain(home.change)).toBe(subtract(plain(home.atTheEnd), plain(home.inNovember)))
  const report = await source.getForecast(name)
  expect(report.cashNow).toBe(plain(home.balance))
  expect(plain(home.year)).toBe(report.cashAtYearEnd)
  for (const [code, amount] of home.others) expect(await balanceOnTransactions(source, code!)).toBe(amount)

  const flow = await figureOf(CashFlow, source, name)
  expect(flow.amount).toBe(unsigned(home.kept))
  expect(home.kept.startsWith('-')).toBe(flow.words.includes('more out than in'))
  expect(home.bar).toBe(home.kept)
  expect(home.inDecember).toBe(home.kept)

  expect((await figureOf(Budgets, source, name)).amount).toBe(home.budget)
})

test('a payment dated next January is in the balance on Transactions, but not yet in the large figure', async () => {
  vi.setSystemTime(new Date(2026, 11, 28, 12))
  // Data that goes on into January, seen on 28 December. The budgets are those of December.
  const later = createSampleSource({ today: '2027-01-28' })
  const inDecember = createSampleSource({ today: '2026-12-28' })
  const source: DataSource = { ...later, listBudgets: (filter) => inDecember.listBudgets(filter) }

  // The CAD accounts, each with the balance after its newest payment.
  const newest = new Map<string, Transaction>()
  for (const accountId of ['chequing', 'savings', 'joint']) {
    newest.set(accountId, (await later.listTransactions({ accountIds: [accountId] })).items[0]!)
  }
  expect([...newest.values()].some(({ date }) => date >= '2027-01-01')).toBe(true)
  const balance = addAmounts(...[...newest.values()].map((one) => one.balance))
  const inJanuary = (await later.listCashFlowMonths({ from: '2027-01', until: '2027-01' })).find(
    (one) => one.currency === 'CAD',
  )!

  const home = await homeFigures(source, 'CAD')
  expect(home.balance.replaceAll(',', '')).toBe(subtract(balance, inJanuary.net))
  expect((await balanceOnTransactions(source, 'CAD')).replaceAll(',', '')).toBe(balance)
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
  expect(figure()).toContain('₱')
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
      ...QUIET,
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
    expect(text(row)).toContain(SYMBOLS[currency])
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
    ...QUIET,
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
      <DataContext value={moreFromServer(source)}>
        <RouterProvider router={router} />
      </DataContext>
    </QueryClientProvider>,
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Currency: CAD. Change' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'PHP' }))
  fireEvent.click(await screen.findByRole('link', { name: /in the budgets/ }))

  await screen.findByRole('heading', { level: 1, name: 'Budgets' })
  await waitFor(() => expect(screen.getByText('No budgets yet.')).not.toBeNull())
  expect(figure()).toBe('₱0.00')
  expect(text(hero())).toContain('budgeted')
  // None of the CAD budgets is shown under it.
  expect(screen.queryByText('Far over')).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Currency: PHP. Change' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'CAD' }))
  expect((await screen.findAllByText('Far over')).length).toBeGreaterThan(0)
  expect(figure()).toContain('C$')
})

test('the change is an amount and a share of what there was, and there is no share of nothing or of a debt', () => {
  expect(changeOf('1000.00', '1125.00')).toEqual({ amount: '125.00', percent: '12.5' })
  expect(changeOf('800.00', '600.00')).toEqual({ amount: '-200.00', percent: '-25.0' })
  expect(changeOf('0.00', '50.00').percent).toBeNull()
  expect(changeOf('-10.00', '50.00').percent).toBeNull()
})

test('each month end has the change from the month before, January from what the year began with', () => {
  expect(monthEnds({ before: '900.00', months: ['850.00', '975.00', '975.00'] }, '2030-03')).toEqual([
    { month: '2030-01', amount: '850.00', change: '-50.00' },
    { month: '2030-02', amount: '975.00', change: '125.00' },
    { month: '2030-03', amount: '975.00', change: '0.00' },
  ])
})

test('what was kept is added up month by month, from the first month with data, in one currency', () => {
  expect(runningKept(MONTHS, 'CAD', '2030-10', '2030-12')).toEqual([
    { month: '2030-10', kept: '0.00', total: '0.00' },
    { month: '2030-11', kept: '-40.00', total: '-40.00' },
    { month: '2030-12', kept: '25.00', total: '-15.00' },
  ])
  // From January when there was data before the year.
  expect(runningKept(MONTHS, 'PHP', '2029-05', '2030-12').map((one) => one.total).slice(-2)).toEqual(['0.00', '-10.00'])
})

test('the accounts of a currency come largest first with their share of what is held, a debt last and without one', () => {
  const accounts = [...ACCOUNTS, { id: 'd', name: 'Card', currency: 'CAD', ownerId: 'me', isMine: true }]
  const balances = [
    { accountId: 'a', balance: '250.00' },
    { accountId: 'b', balance: '750.00' },
    { accountId: 'c', balance: '99.00' },
    { accountId: 'd', balance: '-120.00' },
  ]
  expect(accountShares(accounts, balances, 'CAD')).toEqual([
    { id: 'b', name: 'Spare', balance: '750.00', share: 75 },
    { id: 'a', name: 'Daily', balance: '250.00', share: 25 },
    { id: 'd', name: 'Card', balance: '-120.00', share: null },
  ])
})

test('on a phone the full page of Home lists the month ends and the accounts of the sample data, and the months kept', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }))
  const source = createSampleSource()
  cleanup()
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DataContext value={source}>
        <MemoryRouter>
          <Home />
        </MemoryRouter>
      </DataContext>
    </QueryClientProvider>,
  )
  fireEvent.click(await screen.findByRole('button', { name: 'Show the graph on the full page' }))
  const section = (name: string) => screen.getByRole('heading', { name }).parentElement!
  const money = /^-?C\$[\d,]+\.\d\d$/

  // The numbers behind the line: every month of the year, each with what there was and the change.
  const ends = within(await waitFor(() => section('At the end of each month'))).getAllByRole('row').slice(1)
  expect(ends.map((row) => within(row).getByRole('rowheader').textContent)).toEqual(
    ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  )
  for (const row of ends) {
    expect(within(row).getAllByRole('cell').map((cell) => cell.textContent)).toEqual([
      expect.stringMatching(money),
      expect.stringMatching(money),
    ])
  }
  expect(within(section('2030 so far')).getByText(/^Change in 2030/)).toBeTruthy()

  // The accounts in CAD, as many as the sample data has, the largest first.
  const cad = (await source.listAccounts()).filter((account) => account.currency === 'CAD')
  const { balances } = await source.getAccountSummary({ month: '2030-12' })
  const expected = accountShares(cad, balances, 'CAD')
  const accounts = await waitFor(() => within(section('Where it is now')).getAllByRole('listitem'))
  expect(accounts.map((item) => item.querySelector('span')!.textContent)).toEqual(expected.map((one) => one.name))
  expect(accounts.length).toBeGreaterThan(1)
  for (const item of accounts) expect(item.querySelector('b')!.textContent).toMatch(money)

  // The other graph has its own numbers under it.
  fireEvent.click(screen.getByRole('button', { name: /In the accounts/ }))
  const kept = within(await waitFor(() => section('Kept each month')))
  expect(kept.getAllByRole('columnheader').map((one) => one.textContent)).toEqual(['Kept', 'Total so far'])
  expect(kept.getAllByRole('row').length).toBeGreaterThan(1)
  expect(screen.queryByRole('heading', { name: 'At the end of each month' })).toBeNull()
  expect(screen.getByRole('heading', { name: 'Where it is now' })).toBeTruthy()
})
