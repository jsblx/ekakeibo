// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { subtract } from '../../app/data/money.ts'
import { DataContext } from '../../app/data/queries.ts'
import { addMonths, today } from '../../app/data/dates.ts'
import type { BudgetLine, BudgetMonth, DataSource } from '../../app/data/types.ts'
import Budgets from '../../app/routes/budgets.tsx'
import styles from '../../app/components/budgetRows.module.css'
import graphStyles from '../../app/components/BudgetGraph.module.css'
import { BudgetDetails } from '../../app/components/BudgetGraph.tsx'
import { daysLeft, leftPerDay, paceShare } from '../../app/data/budget-figures.ts'
import { createSampleSource } from '../../app/data/sample/source.ts'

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

let router: ReturnType<typeof createMemoryRouter>

function show(lines: BudgetLine[], months: BudgetMonth[] = []) {
  const source = {
    listBudgets: ({ search = '', categoryIds = [] }: { search?: string; categoryIds?: string[] }) =>
      Promise.resolve({
        lines: lines.filter(
          ({ item, categoryId }) =>
            item.toLowerCase().includes(search) && (!categoryIds.length || categoryIds.includes(categoryId)),
        ),
        totals: [],
      }),
    listCategories: () => Promise.resolve([]),
    listFavourites: () => Promise.resolve([]),
    listBudgetMonths: () => Promise.resolve(months.length ? [{ currency: 'CAD', months }] : []),
  } as Partial<DataSource> as DataSource
  router = createMemoryRouter([
    { path: '/', element: <Budgets /> },
    { path: '/transactions', element: <p>Transactions</p> },
  ])
  render(
    <QueryClientProvider client={new QueryClient()}>
      <DataContext value={source}>
        <RouterProvider router={router} />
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
    return `${row.includes('₱') ? 'PHP' : 'CAD'} ${button.getAttribute('aria-label')}`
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
  expect(screen.getByText('₱', { selector: '[data-currency]' })).toBeTruthy()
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
  expect(document.querySelector('[data-hero]')!.textContent).toContain('₱')
  expect(screen.queryByRole('button', { name: /^Currency: / })).toBeNull()
})

/** Twelve months up to this one: the first two from before budgets were kept, the last one over. */
const MONTHS: BudgetMonth[] = Array.from({ length: 12 }, (_, i) => ({
  month: addMonths(today().slice(0, 7), i - 11),
  spent: i === 0 ? '500.00' : i === 5 ? '130.00' : i === 11 ? '100.01' : '40.00',
  budget: i < 2 ? null : i === 5 ? '120.00' : '100.00',
}))

const slider = () => screen.findByRole<HTMLInputElement>('slider', { name: /^Spent against budget/ })
const columns = () => [...document.querySelectorAll('[data-month]')]

test('the graph has a bar for each month and a line for the budgets, and marks the months that went over', async () => {
  show([budget({})], MONTHS)
  const input = await slider()
  expect(columns().map((column) => column.getAttribute('data-month'))).toEqual(MONTHS.map(({ month }) => month))
  // An arrow only where more was spent than what was planned then, also by one cent.
  expect(columns().flatMap((column, i) => (column.querySelector('u') ? [i] : []))).toEqual([5, 11])
  // The budgets are one line through the middle of each month. Before budgets were kept it is dashed
  // and at today's budget, however much was spent. The scale starts at zero here, as the smallest
  // amount is far below the largest, and ends a tenth of what lies between them above the largest:
  // at 546, so 500 spent is 92% of the height and a budget of 100 is 18%.
  const line = (which: string) => document.querySelector(`polyline[data-budget="${which}"]`)!
  expect(line('guessed').getAttribute('class')).toBe(graphStyles.guess)
  expect(line('guessed').getAttribute('points')).toBe('0.5,82 1.5,82 2.5,82')
  expect(line('kept').getAttribute('points')).toBe(
    '2.5,82 3.5,82 4.5,82 5.5,78 6.5,82 7.5,82 8.5,82 9.5,82 10.5,82 11.5,82',
  )
  expect((columns()[0]!.querySelector('i') as HTMLElement).style.height).toBe('92%')
  expect(document.querySelector('[data-cut], [data-scale-cut]')).toBeNull()
  expect(screen.getByText('Dashed: today’s budget, not that of then.')).toBeTruthy()
  expect(input.getAttribute('aria-label')).toMatch(/Over the budget in \w+ \d{4} and \w+ \d{4}$/)
})

/** Months that are much alike: between 4,200 and 5,000 spent, against a budget of 4,800. */
const ALIKE: BudgetMonth[] = ['4200.00', '4600.00', '5000.00', '4400.00'].map((spent, i) => ({
  month: addMonths(today().slice(0, 7), i - 3),
  spent,
  budget: '4800.00',
}))
const heights = () => columns().map((column) => parseFloat((column.querySelector('i') as HTMLElement).style.height))

test('months of similar spending are zoomed in on, and the graph says where its scale starts', async () => {
  show([budget({})], ALIKE)
  const input = await slider()
  // From 4,200 less 15% of the 800 between the months, to 5,000 and 10% more: 4,080 to 5,080.
  expect(heights()).toEqual([12, 52, 92, 32])
  expect(Math.min(...heights())).toBeLessThan(Math.max(...heights()) / 2)
  // The budget and the arrow of the month that went over are on the same scale.
  expect(document.querySelector('polyline[data-budget="kept"]')!.getAttribute('points')).toBe('0.5,28 1.5,28 2.5,28 3.5,28')
  expect((columns()[2]!.querySelector('u') as HTMLElement).style.bottom).toBe('92%')
  expect(document.querySelector(`.${graphStyles.bars}`)!.hasAttribute('data-cut')).toBe(true)
  expect(document.querySelector('[data-scale-cut]')!.textContent).toBe('from C$4,080.00')
  expect(input.getAttribute('aria-label')).toMatch(/; the scale starts at C\$4,080\.00, not at zero$/)
})

test('with a month in which nothing was spent the scale starts at zero, without the mark', async () => {
  show([budget({})], [...ALIKE.slice(0, 3), { ...ALIKE[3]!, spent: '0.00' }])
  const input = await slider()
  expect(heights()).toEqual([84, 92, 100, 0])
  expect(document.querySelector('[data-cut], [data-scale-cut]')).toBeNull()
  expect(input.getAttribute('aria-label')).not.toContain('scale starts')
})

test('the slider of the graph reads out each month with both amounts', async () => {
  show([budget({})], MONTHS)
  const input = await slider()
  const said = () => input.getAttribute('aria-valuetext')!.replaceAll('\u00a0', ' ')
  expect(said()).toMatch(/so far: -C\$100\.01 spent, C\$100\.00 budget, C\$0\.01 over$/)
  fireEvent.change(input, { target: { value: '5' } })
  expect(said()).toMatch(/: -C\$130\.00 spent, C\$120\.00 budget, C\$10\.00 over$/)
  fireEvent.change(input, { target: { value: '4' } })
  expect(said()).toMatch(/: -C\$40\.00 spent, C\$100\.00 budget, C\$60\.00 under$/)
  fireEvent.change(input, { target: { value: '0' } })
  expect(said()).toMatch(/: -C\$500\.00 spent, the budget of then is not known, today’s budget is C\$100\.00$/)
})

test('a tap on the figure switches the graph, and so does its name; a drag does not', async () => {
  show([budget({ used: '40.00' })], MONTHS)
  await slider()
  const hero = document.querySelector('[data-hero]')!
  const pressed = () => within(screen.getByRole('group', { name: 'Graph' })).getByRole('button')
  expect(pressed().textContent).toBe('Monthly')

  fireEvent.click(hero.querySelector('dl')!)
  expect(pressed().textContent).toBe('Used so far')
  expect(screen.queryByRole('slider')).toBeNull()
  expect(hero.textContent).toContain('Yearly budgets count from January.')

  expect(pressed().querySelectorAll('i')).toHaveLength(2)
  fireEvent.click(pressed())
  expect(screen.getByRole('slider')).toBeTruthy()

  fireEvent.pointerDown(hero, { clientX: 10, clientY: 10 })
  fireEvent.click(hero, { clientX: 90, clientY: 10, detail: 1 })
  expect(pressed().textContent).toBe('Monthly')
})

test('a slow slide over the months reads them, a quick swipe changes the currency', async () => {
  show([budget({}), budget({ currency: 'PHP' })], MONTHS)
  await slider()
  const slide = (milliseconds: number) => {
    const graph = document.querySelector('[data-reads]')!
    const at = (type: string, x: number, time: number) => {
      const event = new Event(type, { bubbles: true })
      const touches = [{ clientX: x, clientY: 0 }]
      Object.defineProperties(event, {
        touches: { value: touches },
        changedTouches: { value: touches },
        timeStamp: { value: time },
      })
      fireEvent(graph, event)
    }
    at('touchstart', 200, 1000)
    at('touchend', 20, 1000 + milliseconds)
  }
  slide(900)
  expect(screen.getByRole('button', { name: 'Currency: CAD. Change' })).toBeTruthy()
  slide(100)
  expect(screen.getByRole('button', { name: 'Currency: PHP. Change' })).toBeTruthy()
})

/** What a tap on a row opens. */
async function factsOf(name: string) {
  const button = await screen.findByRole('button', { name })
  fireEvent.click(button)
  const facts = button.closest('[role=row]')!.querySelectorAll('dl > div')
  return Object.fromEntries(
    [...facts].map((fact) => [
      fact.querySelector('dt')!.textContent,
      fact.querySelector('dd')!.textContent.replaceAll('C$', ''),
    ]),
  )
}

test('a tap on a row says the exact share, the month, a sum per day and the even pace', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2030, 11, 17, 12) })
  try {
    show([
      budget({ item: 'Groceries', budgetToDate: '600.00', used: '451.80', remaining: '148.20', accrued: '329.03' }),
      budget({ item: 'Coffee', budgetToDate: '70.00', used: '78.65', remaining: '-8.65', accrued: '38.39' }),
    ])
    expect(await factsOf('Groceries')).toEqual({
      Spent: '-451.80 of 600.00',
      Left: '24.7% (low is under 25%)',
      'Counts for': 'December',
      // 148.20 over the 14 days after the 17th, cut to the cent.
      'A day until the 31st': '10.58',
      'On an even pace': '329.03 by today',
    })
    expect(await factsOf('Coffee')).toEqual({
      Spent: '-78.65 of 70.00',
      'Over by': '12.3%',
      'Counts for': 'December',
      'On an even pace': '38.39 by today',
    })
  } finally {
    vi.useRealTimers()
  }
})

test('income comes last under its own heading, and filters narrow the list but not the figure', async () => {
  show(
    [
      budget({ item: 'Salary', category: 'Income', kind: 'income', categoryId: 'Salary' }),
      budget({ item: 'Coffee', category: 'Food', categoryId: 'Coffee' }),
      budget({ item: 'Rent', category: 'Housing', categoryId: 'Rent', period: 'yearly' }),
    ],
    MONTHS,
  )
  await screen.findByRole('table', { name: 'Budgets' })
  expect(listed()).toEqual(['CAD Coffee', 'CAD Rent', 'CAD Salary'])
  const figure = () => document.querySelector('[data-hero] dl')!.textContent
  const before = figure()
  fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Filter' })).getByRole('button', { name: 'Yearly' }))
  expect(listed()).toEqual(['CAD Rent'])
  expect(figure()).toBe(before)
})

const GROUPED = [
  budget({ item: 'Salary', category: 'Pay', kind: 'income', categoryId: 'salary' }),
  budget({ item: 'Coffee', category: 'Food', categoryId: 'coffee' }),
  budget({ item: 'Groceries', category: 'Food', categoryId: 'groceries' }),
  budget({ item: 'Rent', category: 'Housing', categoryId: 'rent', period: 'yearly' }),
]

/** Taps one of the filters. The sheet stays open. */
function filterBy(name: string) {
  if (!screen.queryByRole('dialog')) fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Filter' })).getByRole('button', { name }))
}

test('the filter offers the headings of the list, and one stands for all of its budgets', async () => {
  show(GROUPED, MONTHS)
  await screen.findByRole('table', { name: 'Budgets' })
  filterBy('Food')
  const offered = within(screen.getByRole('group', { name: 'Category' })).getAllByRole('button')
  expect(offered.map((chip) => chip.textContent)).toEqual(['Food', 'Housing', 'Income'])
  await waitFor(() => expect(listed()).toEqual(['CAD Coffee', 'CAD Groceries']))
  expect(screen.getByText('Showing: Food')).toBeTruthy()
  filterBy('Income')
  await waitFor(() => expect(listed()).toEqual(['CAD Coffee', 'CAD Groceries', 'CAD Salary']))
  fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
  await waitFor(() => expect(listed()).toHaveLength(4))
})

test('the figure and its graph stay while the filters match no budget', async () => {
  show([...GROUPED, budget({ item: 'Jeepney', currency: 'PHP', category: 'Transport', categoryId: 'jeepney' })], MONTHS)
  await slider()
  choosePhp()
  const figure = () => document.querySelector('[data-hero] dl')?.textContent
  const before = figure()
  expect(before).toContain('₱')
  filterBy('Food')
  filterBy('Yearly')
  expect(await screen.findByText('No budgets match.')).toBeTruthy()
  // Also in the currency that was chosen, not in the first one.
  expect(figure()).toBe(before)
  expect(columns()).toHaveLength(12)
})

test('choosing a currency at the figure keeps the focus on its button', async () => {
  show([budget({}), budget({ currency: 'PHP' })], MONTHS)
  await slider()
  screen.getByRole('button', { name: 'Currency: CAD. Change' }).focus()
  choosePhp()
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Currency: PHP. Change' }))
})

test('the graph starts at this month again after it was switched away', async () => {
  show([budget({})], MONTHS)
  fireEvent.change(await slider(), { target: { value: '3' } })
  fireEvent.click(screen.getByRole('button', { name: 'Monthly' }))
  fireEvent.click(screen.getByRole('button', { name: 'Used so far' }))
  expect((await slider()).value).toBe('11')
})

test('the actions of a row lead to its transactions, in the currency of the budget', async () => {
  show([budget({ item: 'Coffee', categoryId: 'coffee id', currency: 'PHP' })])
  const row = await screen.findByRole('button', { name: 'Coffee' })
  fireEvent.keyDown(row, { key: 'Enter', shiftKey: true })
  fireEvent.click(await screen.findByRole('button', { name: 'See transactions' }))
  await waitFor(() => expect(router.state.location.pathname).toBe('/transactions'))
  const query = new URLSearchParams(router.state.location.search)
  expect(Object.fromEntries(query)).toEqual({ category: 'coffee id', currency: 'PHP' })
})

test('the pace is the share of the month, or of the year so far, that has passed', () => {
  // The 15th of 30 days.
  expect(paceShare('monthly', '2030-06-15')).toBe(50)
  expect(paceShare('monthly', '2030-12-31')).toBe(100)
  // A yearly budget runs from January to the end of this month: 31 of 59 days.
  expect(paceShare('yearly', '2030-01-31')).toBe(100)
  expect(paceShare('yearly', '2030-02-01')).toBeCloseTo((32 / 59) * 100)
})

test('what is left per day is spread over the days after today, cut to the cent', () => {
  expect(daysLeft('2030-12-17')).toBe(14)
  expect(leftPerDay('148.20', '2030-12-17', 'CAD')).toBe('10.58')
  // Nothing to spread where nothing is left, or on the last day.
  expect(leftPerDay('-8.65', '2030-12-17', 'CAD')).toBeNull()
  expect(leftPerDay('0.00', '2030-12-17', 'CAD')).toBeNull()
  expect(leftPerDay('148.20', '2030-12-31', 'CAD')).toBeNull()
})

test('the full page has a bar with a pace mark for each sample budget, those over first, and the figures', async () => {
  const today = '2030-06-15'
  const source = createSampleSource({ today })
  const lines = (await source.listBudgets({})).lines.filter((line) => line.currency === 'CAD' && line.kind === 'spending')
  const months = (await source.listBudgetMonths({ from: '2029-07', until: '2030-06' })).find((one) => one.currency === 'CAD')!.months
  const { container } = render(<BudgetDetails currency="CAD" lines={lines} months={months} today={today} />)

  const bars = [...container.querySelectorAll<HTMLElement>('[data-budget-bar]')]
  expect(lines.length).toBeGreaterThan(1)
  expect(bars.map((bar) => bar.dataset.budgetBar).sort()).toEqual(lines.map((line) => line.item).sort())
  // The mark is at the pace, within the part of the bar that is the budget.
  for (const bar of bars) {
    const line = lines.find((one) => one.item === bar.dataset.budgetBar)!
    const left = parseFloat(bar.querySelector<HTMLElement>('[data-pace]')!.style.left)
    expect(left).toBeGreaterThan(0)
    expect(left).toBeLessThanOrEqual(paceShare(line.period, today))
  }
  const over = bars.map((bar) => bar.dataset.over === 'true')
  expect(over).toEqual([...over].sort((a, b) => Number(b) - Number(a)))

  // The figures of the month, and each month of the graph as numbers.
  expect(screen.getByText('Budgeted').nextElementSibling!.textContent).toMatch(/^C\$[\d,]+\.\d\d$/)
  expect(screen.getByText('Spent', { selector: 'dt' }).nextElementSibling!.textContent).toMatch(/^-C\$/)
  expect(container.querySelector('[data-days-left]')!.textContent).toMatch(/^15 days to go/)
  expect(within(screen.getByRole('heading', { name: 'Month by month' }).parentElement!).getAllByRole('row')).toHaveLength(13)
})

test('a budget that went over is listed first and its bar runs on beyond the budget', () => {
  const lines = [
    budget({ item: 'Groceries', budgetToDate: '600.00', used: '300.00', remaining: '300.00' }),
    budget({ item: 'Coffee', budgetToDate: '70.00', used: '140.00', remaining: '-70.00' }),
  ]
  const { container } = render(<BudgetDetails currency="CAD" lines={lines} months={undefined} today="2030-06-15" />)
  const [coffee, groceries] = [...container.querySelectorAll<HTMLElement>('[data-budget-bar]')]
  expect([coffee!.dataset.budgetBar, coffee!.dataset.over]).toEqual(['Coffee', 'true'])
  expect(groceries!.dataset.over).toBeUndefined()
  // The budget is half of the bar, and the pace half of that.
  expect(coffee!.querySelector<HTMLElement>('[data-pace]')!.style.left).toBe('25%')
  expect(groceries!.querySelector<HTMLElement>('[data-pace]')!.style.left).toBe('50%')
  expect(screen.getByRole('rowheader', { name: /^Coffee/ }).closest('tr')!.textContent).toBe('Coffee over-C$140.00C$70.00-C$70.00')
  expect(screen.getByText('Left', { selector: 'dt' }).nextElementSibling!.textContent).toBe('C$230.00')
  expect(container.querySelector('[data-days-left]')!.textContent).toBe('15 days to go: C$15.33 left per day')
})
