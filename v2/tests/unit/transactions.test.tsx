// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Bars } from '../../app/components/AccountHeader.tsx'
import { balanceFigures } from '../../app/components/AccountMore.tsx'
import { ADD_MENU_SEEN } from '../../app/components/Page.tsx'
import { HOLD_MS } from '../../app/components/useHold.ts'
import { lineDetails, toLines } from '../../app/components/transactionLines.tsx'
import { totalsByCurrency } from '../../app/data/money.ts'
import { DataContext } from '../../app/data/queries.ts'
import type { AccountSummary, DataSource, LooseEntry, LooseEntryFilter, Transaction, TransactionFilter } from '../../app/data/types.ts'
import Moved from '../../app/routes/moved.tsx'
import Transactions from '../../app/routes/transactions.tsx'

// jsdom has no layout, so every row is given a height and the list is narrow, as on a phone.
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true
  }
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false
  }
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(50)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2030, 5, 17, 12))
  // Neither transfers nor rules are suggested.
  vi.stubGlobal('fetch', () => Promise.resolve(Response.json([])))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const ACCOUNTS = [
  { id: 'daily', name: 'Daily', currency: 'CAD', ownerId: 'me', isMine: true },
  { id: 'island', name: 'Island', currency: 'PHP', ownerId: 'me', isMine: true },
]

const transaction = (values: Partial<Transaction> & { id: string }): Transaction => ({
  date: '2030-06-17',
  description: 'Corner shop',
  categoryId: 'food',
  item: 'Food',
  accountId: 'daily',
  accountName: 'Daily',
  money: { amount: '-12.50', currency: 'CAD' },
  balance: '987.50',
  isMine: true,
  isNote: false,
  splitsToAdjust: false,
  ...values,
})

const split = { amount: '-100.00', parts: 2, balance: '887.50' }
const market = { description: 'Market', splitId: 's', split, money: { amount: '-60.00', currency: 'CAD' } }
const ITEMS = [
  transaction({ id: 'coffee', description: 'Coffee stand' }),
  // Newest first, as they come: the second part before the first.
  transaction({ id: 'b', ...market, money: { amount: '-40.00', currency: 'CAD' }, categoryId: null, item: null }),
  transaction({ id: 'a', ...market, partNote: 'Rice and oil' }),
  transaction({ id: 'fare', date: '2030-06-16', description: 'Fare', accountId: 'island', accountName: 'Island', money: { amount: '-415.00', currency: 'PHP' } }),
]

/** Only listed with the filter "Open notes", so that every other list here stays as it is. */
const PLACEHOLDERS = [
  transaction({ id: 'haul', date: '2030-06-15', description: 'Garden haul', isNote: true, note: 'Ask about the receipt' }),
  transaction({ id: 'd', date: '2030-06-14', ...market, description: 'Club trip', splitId: 'n', isNote: true, splitsToAdjust: true, money: { amount: '-40.00', currency: 'CAD' } }),
  transaction({ id: 'c', date: '2030-06-14', ...market, description: 'Club trip', splitId: 'n', isNote: true, splitsToAdjust: true }),
]

const summaryOf = (accountId?: string): AccountSummary => {
  const cad = { currency: 'CAD', balance: '2443.00', in: '30.00', out: '112.50', months: ['0.00', '0.00', '0.00', '0.00', '8.00', '-82.50'], cash: { before: '2517.50', months: ['2517.50', '2517.50', '2517.50', '2517.50', '2525.50', '2443.00'] } }
  const php = { currency: 'PHP', balance: '950.00', in: '0.00', out: '415.00', months: ['0.00', '0.00', '0.00', '0.00', '0.00', '-415.00'], cash: { before: '1365.00', months: ['1365.00', '1365.00', '1365.00', '1365.00', '1365.00', '950.00'] } }
  return {
    balances: [
      { accountId: 'daily', balance: '2443.00' },
      { accountId: 'island', balance: '950.00' },
    ],
    currencies: accountId === 'daily' ? [cad] : accountId === 'island' ? [php] : [cad, php],
  }
}

const entry = (values: Partial<LooseEntry> & { id: string }): LooseEntry => ({
  date: '2030-06-16',
  description: 'Lent for the bus',
  categoryId: 'food',
  item: 'Food',
  money: { amount: '-12.00', currency: 'CAD' },
  note: null,
  version: 'v1',
  ...values,
})
const ENTRIES = [
  entry({ id: 'bus', note: 'Back on Monday' }),
  entry({ id: 'run', description: 'Shared market run', money: { amount: '-850.00', currency: 'PHP' }, categoryId: null, item: null }),
  entry({ id: 'refund', date: '2030-05-02', description: 'Refund to come', money: { amount: '38.00', currency: 'CAD' } }),
]

/** What was last asked for, to see that a filter reached the data. */
let asked: TransactionFilter = {}
let askedLoose: LooseEntryFilter = {}

function show(at = '/', { savesBooks = false, entries = ENTRIES, accounts = ACCOUNTS }: { savesBooks?: boolean; entries?: LooseEntry[]; accounts?: typeof ACCOUNTS } = {}) {
  const source = {
    savesBooks,
    listAccounts: () => Promise.resolve(accounts),
    listCategories: () =>
      Promise.resolve([
        { id: 'food', item: 'Food', category: 'Living', ownerId: 'me', isMine: true, code: 'Outflow:Living', kind: 'spending' },
      ]),
    listTransactions: (filter: TransactionFilter) => {
      asked = filter
      const { accountIds, categoryIds } = filter
      const items = [...ITEMS, ...PLACEHOLDERS].filter(
        (item) =>
          (filter.notes === 'open' ? item.isNote : !PLACEHOLDERS.includes(item)) &&
          (!accountIds?.length || accountIds.includes(item.accountId)) &&
          (!categoryIds?.length || categoryIds.includes(item.categoryId ?? '')),
      )
      return Promise.resolve({
        items,
        nextCursor: null,
        total: items.length,
        payments: new Set(items.map((item) => item.splitId ?? item.id)).size,
        totals: categoryIds?.length ? [{ amount: '-487.50', currency: 'CAD' }] : [],
        flows: [],
        days: [
          { date: '2030-06-17', totals: [{ amount: '-112.50', currency: 'CAD' }] },
          { date: '2030-06-16', totals: [{ amount: '-415.00', currency: 'PHP' }] },
        ],
      })
    },
    listLooseEntries: (filter: LooseEntryFilter) => {
      askedLoose = filter
      const items = entries.filter((one) => !filter.currency || one.money.currency === filter.currency)
      const totals = totalsByCurrency(items.map(({ money }) => money))
      return Promise.resolve({ items, nextCursor: null, total: items.length, totals })
    },
    getAccountSummary: ({ accountId }: { accountId?: string }) => Promise.resolve(summaryOf(accountId)),
  } as Partial<DataSource> as DataSource
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DataContext value={source}>
        <MemoryRouter initialEntries={[at]}>
          <Transactions />
        </MemoryRouter>
      </DataContext>
    </QueryClientProvider>,
  )
}

const list = () => screen.findByRole('table', { name: 'Transactions' })
/** Money has a space in it that does not break. */
const plain = (text: string | null | undefined) => text?.replace(/\s/g, ' ')
const texts = (table: HTMLElement) => within(table).getAllByRole('row').map((row) => plain(row.textContent))
const figure = () => plain(document.querySelector('[data-hero] dl')?.textContent)

test('the parts of a split come after their bank line, in the order they were saved', () => {
  expect(toLines(ITEMS).map((line) => [line.kind, line.id])).toEqual([
    ['one', 'coffee'],
    ['bank', 'split:s'],
    ['part', 'a'],
    ['part', 'b'],
    ['one', 'fare'],
  ])
})

test('the menu of a row offers only what the drawer can do with it', () => {
  const offered = (values: Partial<Transaction>) =>
    toLines([transaction({ id: 'x', ...values })]).map((line) =>
      lineDetails(line, { once: false, suggested: new Set(), onOpen: vi.fn() }).actions!.map(({ label }) => label),
    )
  expect(offered({})).toEqual([['Edit', 'Split into parts…', 'Pair as transfer…', 'Delete…']])
  // A transfer is one payment on each side, so it is not split.
  expect(offered({ transfer: { other: null } })).toEqual([['Edit', 'Delete…']])
  // On somebody else's account, the drawer has the category and the notes.
  expect(offered({ isMine: false })).toEqual([['Category and note']])
  expect(offered({ ...market, isMine: false })).toEqual([[], ['Category and note']])
  expect(offered(market)).toEqual([['Change the parts'], ['Change the parts']])
})

test('days are headings with their sum, and each row says what it was for, then the category', async () => {
  show()
  const rows = texts(await list())
  // The first row names the columns.
  expect(rows[1]).toBe('Mon, Jun 17-C$112.50')
  expect(rows[2]).toContain('Coffee standFood')
  expect(rows[3]).toContain('MarketSplit in 2: Food, No category')
  expect(rows[3]).toContain('-C$100.00')
  // A part says its own note as what it was for, or else the name of the payment.
  expect(rows[4]).toContain('Rice and oil, part of MarketFood')
  expect(rows[5]).toContain('Market, part of MarketNo category')
  expect(rows[6]).toBe('Sun, Jun 16-₱415.00')
})

test('a tap on a part says which payment it belongs to and what share it is', async () => {
  show()
  await list()
  fireEvent.click(screen.getByRole('button', { name: 'Rice and oil, part of Market' }))
  expect(screen.getByText(/^Market, -C\$100\.00$/)).toBeTruthy()
  expect(screen.getByText('60.0%')).toBeTruthy()
})

test('the bank line of a split lists each part with its own sign', () => {
  const bank = toLines(ITEMS).find((line) => line.kind === 'bank')!
  const facts = lineDetails(bank, { once: false, suggested: new Set() }).facts!
  expect(facts.find(([label]) => label === 'Its parts')?.[1]).toBe("-C$60.00, -C$40.00")
})

test('all accounts have a line for each currency, and one account its balance, in and out', async () => {
  show()
  const header = await screen.findByRole('table', { name: '' })
  await waitFor(() => expect(texts(header)).toEqual(['Without transfersIn JunOut Jun', 'C$C$30.00-C$112.50', '₱950.00₱0.00-₱415.00']))
  // The large figure, and nothing added up across currencies.
  expect(figure()).toBe('nowC$2,443.00')

  fireEvent.click(screen.getByRole('button', { name: 'Account: All accounts. Change' }))
  const choices = within(screen.getByRole('dialog', { name: 'Which account?' })).getAllByRole('button')
  expect(choices.map((button) => plain(button.textContent))).toEqual([
    'All accounts',
    'Daily C$2,443.00',
    'Island ₱950.00',
    'Not in an account Lent, owed or paid ahead 3 entries',
  ])
  fireEvent.click(choices[2]!)

  await waitFor(() => expect(figure()).toBe('now₱950.00'))
  expect(plain(screen.getByText('Out Jun').parentElement!.textContent)).toBe('Out Jun -₱415.00')
  expect(screen.getByRole('img', { name: 'Island, 3 of 4' })).toBeTruthy()
  // With one account, the rows have the balance after them.
  await waitFor(() => expect(texts(screen.getByRole('table', { name: 'Transactions' }))[2]).toContain('Balance ₱987.50'))
})

test('month by month shows the change in each month, chosen by name or by a tap on the header', async () => {
  show()
  await list()
  const months = () => screen.queryAllByRole('img', { name: /^Change in each month of 2030/ })
  expect(months()).toHaveLength(0)
  fireEvent.click(screen.getByRole('button', { name: 'In and out' }))
  await waitFor(() => expect(months()).toHaveLength(2))
  expect(screen.getByRole('button', { name: 'Monthly' }).querySelectorAll('i')).toHaveLength(2)
  expect(plain(months()[0]!.getAttribute('aria-label'))).toBe(
    'Change in each month of 2030, in CAD: Jan C$0.00, Feb C$0.00, Mar C$0.00, Apr C$0.00, May +C$8.00, Jun -C$82.50',
  )
  // Above and below zero: the zero line stays, and nothing is cut.
  expect(months()[0]!.hasAttribute('data-cut')).toBe(false)
  expect(months()[0]!.querySelector('[data-zero]')).not.toBeNull()
  expect(months()[0]!.querySelector('[data-scale-cut]')).toBeNull()
  fireEvent.click(document.querySelector('[data-hero] dl')!)
  expect(months()).toHaveLength(0)
  expect(screen.getByRole('button', { name: 'In and out' })).toBeTruthy()
})

test('a swipe on the header goes to the next account, and round', async () => {
  show()
  await list()
  await screen.findByRole('img', { name: 'All accounts, 1 of 4' })
  const swipe = (from: number, to: number) => {
    const hero = document.querySelector('[data-hero]')!
    fireEvent.touchStart(hero, { touches: [{ clientX: from, clientY: 0 }] })
    fireEvent.touchEnd(hero, { changedTouches: [{ clientX: to, clientY: 0 }] })
  }
  swipe(200, 80)
  expect(await screen.findByRole('img', { name: 'Daily, 2 of 4' })).toBeTruthy()
  swipe(80, 200)
  swipe(80, 200)
  expect(await screen.findByRole('img', { name: 'Not in an account, 4 of 4' })).toBeTruthy()
  swipe(80, 200)
  expect(await screen.findByRole('img', { name: 'Island, 3 of 4' })).toBeTruthy()
})

test('a category filter says how many it finds and what they add up to, without a search', async () => {
  // As "See transactions" in Categories leads here.
  show('/?category=food')
  const table = await list()
  expect(asked).toMatchObject({ categoryIds: ['food'], search: '' })
  const sum = () => [...document.querySelectorAll('p')].map((p) => plain(p.textContent)).filter((p) => /transaction/.test(p!))
  // Said once, above the list.
  expect(sum()).toEqual(['3 transactions: -C$487.50'])
  expect(screen.getByText(/^3 transactions/).closest('p')!.compareDocumentPosition(table)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)

  // Without the filter there is only the number, under the list.
  fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
  await waitFor(() => expect(sum()).toEqual(['3 transactions']))
})

test('a month and a currency in the address are filters too, and go with the others', async () => {
  // As "See transactions" in Cash Flow leads here.
  show('/?category=food&currency=CAD&month=2030-05')
  await list()
  expect(asked).toMatchObject({ categoryIds: ['food'], currency: 'CAD', month: '2030-05' })
  expect(screen.getByText('Showing: Living: Food, CAD, May 2030')).toBeTruthy()
  // The header stays that of now.
  expect(await screen.findByText('In Jun')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
  await waitFor(() => expect(asked).toMatchObject({ categoryIds: [], currency: undefined, month: undefined }))
  expect(screen.queryByText(/^Showing: /)).toBeNull()
})

test('a month or currency in the address that is none is left out', async () => {
  show('/?currency=XXX&month=2030-13')
  await list()
  expect(asked).toMatchObject({ currency: undefined, month: undefined })
})

test('the currency chosen in the filter reaches the list, keeps the month, and goes with another account', async () => {
  show('/?month=2030-05')
  await list()
  fireEvent.click(screen.getByRole('button', { name: 'Search and filter' }))
  fireEvent.click(screen.getByRole('button', { name: /^Filter/ }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'PHP' }))
  await waitFor(() => expect(asked).toMatchObject({ currency: 'PHP', month: '2030-05' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'CAD' }))
  await waitFor(() => expect(asked).toMatchObject({ currency: 'CAD', month: '2030-05' }))
  fireEvent.click(screen.getByRole('button', { name: 'Done' }))

  fireEvent.click(screen.getByRole('button', { name: 'Account: All accounts. Change' }))
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Which account?' })).getByRole('button', { name: /^Island/ }))
  await waitFor(() => expect(asked).toMatchObject({ accountIds: ['island'], currency: undefined, month: '2030-05' }))
})

async function chooseLoose() {
  fireEvent.click(await screen.findByRole('button', { name: /^Account: .* Change$/ }))
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Which account?' })).getByRole('button', { name: /^Not in an account/ }))
  return screen.findByRole('table', { name: 'Not in an account' })
}

test('"Not in an account" shows what is lent, owed or paid ahead, each currency by itself', async () => {
  show()
  await list()
  const table = await chooseLoose()
  expect(screen.queryByRole('table', { name: 'Transactions' })).toBeNull()
  const rows = texts(table)
  expect(rows[1]).toBe('Sun, Jun 16-C$12.00 · -₱850.00')
  expect(rows[2]).toContain('Lent for the busFood, with a note')
  expect(rows[3]).toContain('Shared market runNo category')
  expect(rows[4]).toContain('+C$38.00')
  expect(rows[5]).toContain('Refund to come')

  const figures = [...document.querySelectorAll('[data-hero] dl')].map((one) => plain(one.textContent))
  expect(figures).toEqual(['in no account+C$26.00', 'in no account-₱850.00'])
  expect(screen.getByText('Lent, owed or paid ahead. In no balance.')).toBeTruthy()
  // There are no months of it to switch to.
  expect(screen.queryByRole('button', { name: 'In and out' })).toBeNull()
  expect(screen.getByText('3 entries')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Lent for the bus' }))
  for (const text of ['none yet, so in no balance', 'only you', 'Back on Monday']) expect(screen.getByText(text)).toBeTruthy()
})

test('the filters and the month reach what is in no account too, and its header stays whole', async () => {
  show('/?category=food&month=2030-06')
  await list()
  await chooseLoose()
  expect(askedLoose).toMatchObject({ categoryIds: ['food'], month: '2030-06', search: '' })
  fireEvent.click(screen.getByRole('button', { name: 'Search and filter' }))
  fireEvent.click(screen.getByRole('button', { name: /^Filter/ }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'PHP' }))
  await waitFor(() => expect(askedLoose).toMatchObject({ currency: 'PHP', month: '2030-06' }))
  await waitFor(() => expect(screen.getByText(/^1 entry/).textContent).toContain('850.00'))
  expect(figure()).toBe('in no account+C$26.00')
})

test('without accounts and entries, "Not in an account" can still be opened', async () => {
  show('/', { accounts: [], entries: [], savesBooks: true })
  await screen.findByRole('table', { name: 'Transactions' }).catch(() => null)
  fireEvent.click(await screen.findByRole('button', { name: /^Account: .* Change$/ }))
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Which account?' })).getByRole('button', { name: /^Not in an account/ }))
  expect(await screen.findByText('No entries yet.')).toBeTruthy()
  expect(screen.getByText('Nothing is lent, owed or paid ahead.')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Add transaction' }))
  expect((await screen.findByLabelText<HTMLSelectElement>('Account')).value).toBe('none:CAD')
})

test('a note placeholder is a normal row with a small marker, and so is one whose split is to be adjusted', async () => {
  show('/?notes=open')
  const table = await list()
  expect(asked.notes).toBe('open')
  const rows = texts(table)
  // Only the placeholders, with their amount and balance like any other row. The comment is said as before.
  expect(rows.filter((row) => !/^(Date|\w{3}, )/.test(row ?? ''))).toHaveLength(4)
  expect(rows[2]).toContain('Garden haulFood, note, with a note')
  expect(rows[2]).toContain('-C$12.50')
  expect(rows[4]).toContain('Club tripSplit in 2: Food, note, adjust split')
  expect(table.textContent).not.toMatch(/note only|Not in the balance/)
  expect(table.querySelector('s, del, [data-tone="done"]')).toBeNull()

  const [one, bank] = toLines(PLACEHOLDERS)
  const facts = (line: typeof one) => lineDetails(line!, { once: false, suggested: new Set(), onOpen: vi.fn() })
  expect(facts(one).facts).toContainEqual(['Placeholder', "a note, until the bank's record arrives"])
  expect(facts(one).facts).toContainEqual(['Note', 'Ask about the receipt'])
  expect(facts(bank).facts!.map(([label]) => label)).toEqual(expect.arrayContaining(['Placeholder', 'Adjust split']))
  // It is changed and deleted like any other.
  expect(facts(one).actions!.map(({ label }) => label)).toEqual(['Edit', 'Split into parts…', 'Pair as transfer…', 'Delete…'])
  const plainRow = lineDetails(toLines(ITEMS)[0]!, { once: false, suggested: new Set() })
  expect(plainRow.facts!.map(([label]) => label)).toEqual(['Date', 'Account'])
})

test('the filter "Open notes" lists only the placeholders, and can be taken off again', async () => {
  show()
  expect(texts(await list()).join()).not.toContain('Garden haul')
  expect(asked.notes).toBeUndefined()
  fireEvent.click(screen.getByRole('button', { name: 'Search and filter' }))
  fireEvent.click(screen.getByRole('button', { name: /^Filter/ }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Open notes' }))
  await waitFor(() => expect(asked.notes).toBe('open'))
  await screen.findByText('Garden haul')
  expect(texts(await list()).join()).not.toContain('Coffee stand')
  expect(screen.getByText(/^2 transactions/)).toBeTruthy()

  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Open notes' }))
  await waitFor(() => expect(asked.notes).toBeUndefined())
  await screen.findByText('Coffee stand')
})

test('the old address of Notes leads to Transactions with the open notes', () => {
  const Where = () => {
    const { pathname, search } = useLocation()
    return <p>{pathname + search}</p>
  }
  const at = (path: string) => {
    cleanup()
    render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="notes" element={<Moved />} />
          <Route path="ledgers" element={<Moved />} />
          <Route path="transactions" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    )
  }
  at('/notes')
  expect(screen.getByText('/transactions?notes=open')).toBeTruthy()
  at('/ledgers')
  expect(screen.getByText('/transactions')).toBeTruthy()
})

test('the numbers behind the balance: change, highest and lowest with when, and each month with its change', () => {
  const figures = balanceFigures({ before: '100.00', months: ['150.00', '40.00', '40.00', '-10.00', '150.00'] }, '2030-05')
  expect(figures.start).toBe('100.00')
  expect(figures.end).toBe('150.00')
  expect(figures.change).toBe('50.00')
  // Of equal ones, the earliest.
  expect(figures.high).toEqual({ amount: '150.00', when: 'at the end of Jan' })
  expect(figures.low).toEqual({ amount: '-10.00', when: 'at the end of Apr' })
  expect(figures.months.map((one) => [one.month, one.balance, one.change])).toEqual([
    ['2030-01', '150.00', '50.00'],
    ['2030-02', '40.00', '-110.00'],
    ['2030-03', '40.00', '0.00'],
    ['2030-04', '-10.00', '-50.00'],
    ['2030-05', '150.00', '160.00'],
  ])
  // A year that only fell was highest when it began, and is lowest now.
  const fell = balanceFigures({ before: '100.00', months: ['90.00', '80.00'] }, '2030-02')
  expect(fell.change).toBe('-20.00')
  expect(fell.high).toEqual({ amount: '100.00', when: 'at the start of the year' })
  expect(fell.low).toEqual({ amount: '80.00', when: 'now' })
})

test('the full page of one account shows the key figures, in and out, and the end of each month', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }))
  show()
  await list()
  fireEvent.click(screen.getByRole('button', { name: 'Account: All accounts. Change' }))
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Which account?' })).getByRole('button', { name: /^Daily/ }))
  await screen.findByRole('img', { name: 'Daily, 2 of 4' })
  await screen.findByText('Out Jun')
  // Closed, there is only the graph.
  expect(screen.queryByRole('heading', { name: 'Balance in 2030' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Show the graph on the full page' }))

  const more = within(await waitFor(() => document.querySelector<HTMLElement>('[data-hero-more]')!))
  const under = (label: string) => plain(more.getByText(label, { selector: 'dt' }).nextElementSibling!.textContent)
  expect(await more.findByRole('heading', { name: 'Balance in 2030' })).toBeTruthy()
  expect(under('Start of year')).toBe('C$2,517.50')
  expect(under('Now')).toBe('C$2,443.00')
  expect(under('Change')).toBe('-C$74.50')
  expect(under('Highest, at the end of May')).toBe('C$2,525.50')
  expect(under('Lowest, now')).toBe('C$2,443.00')

  expect(more.getByRole('heading', { name: 'In and out in Jun' })).toBeTruthy()
  expect(under('In')).toBe('C$30.00')
  expect(under('Out')).toBe('-C$112.50')
  expect(under('Net')).toBe('-C$82.50')

  expect(more.getByRole('heading', { name: 'End of each month' })).toBeTruthy()
  const rows = more.getAllByRole('row').map((row) => plain(row.textContent))
  expect(rows).toEqual([
    'BalanceChange',
    'JanC$2,517.50C$0.00',
    'FebC$2,517.50C$0.00',
    'MarC$2,517.50C$0.00',
    'AprC$2,517.50C$0.00',
    'MayC$2,525.50C$8.00',
    'JunC$2,443.00-C$82.50',
  ])
  // The dots of the accounts stay.
  expect(screen.getByRole('img', { name: 'Daily, 2 of 4' })).toBeTruthy()
})

test('the bars of an account that grew in every month rise from a cut base, which is marked', () => {
  render(<Bars year="2030" months={['1200.00', '1300.00', '1600.00']} currency="CAD" />)
  const graph = screen.getByRole('img', { name: /^Change in each month of 2030/ })
  expect(graph.hasAttribute('data-cut')).toBe(true)
  expect(plain(graph.getAttribute('aria-label'))).toMatch(/Mar \+C\$1,600\.00; the scale starts at C\$1,140\.00, not at zero$/)
  expect(graph.querySelector('[data-scale-cut]')!.textContent).toBe('from C$1,140.00')
  expect(graph.querySelector('[data-zero]')).toBeNull()
  expect([...graph.querySelectorAll<HTMLElement>('[data-bar] i')].slice(0, 3).map((one) => one.style.height)).toEqual(['12%', '32%', '92%'])
})

// The plus: a tap adds, holding it opens the menu with the import.
const plus = () => screen.getByRole('button', { name: 'Add transaction' })
const addMenu = () => screen.queryByRole('dialog', { name: 'More ways to add' })

test('a tap on the plus opens the drawer and no menu', async () => {
  show('/', { savesBooks: true })
  await list()
  vi.useFakeTimers()
  fireEvent.pointerDown(plus(), { button: 0, clientX: 300, clientY: 20 })
  fireEvent.pointerUp(plus())
  fireEvent.click(plus(), { detail: 1 })
  act(() => void vi.advanceTimersByTime(HOLD_MS * 2))
  expect(addMenu()).toBeNull()
  expect(screen.getByRole('dialog', { name: 'Add transaction' })).toBeTruthy()
})

test('holding the plus opens the menu, and letting go adds nothing', async () => {
  show('/', { savesBooks: true })
  await list()
  vi.useFakeTimers()
  const button = plus()
  fireEvent.pointerDown(button, { button: 0, clientX: 300, clientY: 20 })
  act(() => void vi.advanceTimersByTime(HOLD_MS))
  fireEvent.pointerUp(button)
  fireEvent.click(button, { detail: 1 })
  const menu = addMenu()!
  expect(within(menu).getAllByRole('button').map((button) => button.textContent)).toEqual(
    expect.arrayContaining(['Add transaction', 'Import transactions']),
  )
  expect(screen.queryByRole('dialog', { name: 'Add transaction' })).toBeNull()
  expect(localStorage.getItem(ADD_MENU_SEEN)).not.toBeNull()
})

test('a finger that moves on the plus does not open the menu', async () => {
  show('/', { savesBooks: true })
  await list()
  vi.useFakeTimers()
  fireEvent.pointerDown(plus(), { button: 0, clientX: 300, clientY: 20 })
  fireEvent.pointerMove(plus(), { clientX: 270, clientY: 20 })
  act(() => void vi.advanceTimersByTime(HOLD_MS * 2))
  expect(addMenu()).toBeNull()
  expect(screen.queryByRole('dialog', { name: 'Add transaction' })).toBeNull()
})

test('a right click on the plus and the small button beside it open the same menu', async () => {
  show('/', { savesBooks: true })
  await list()
  fireEvent.contextMenu(plus())
  expect(addMenu()).toBeTruthy()
  fireEvent.click(within(addMenu()!).getByRole('button', { name: 'Add transaction' }))
  expect(addMenu()).toBeNull()
  expect(screen.getByRole('dialog', { name: 'Add transaction' })).toBeTruthy()
  cleanup()

  show('/', { savesBooks: true })
  await list()
  fireEvent.click(screen.getByRole('button', { name: 'More ways to add' }))
  expect(within(addMenu()!).getByRole('button', { name: 'Import transactions' })).toBeTruthy()
})

test('on a phone the hint is shown until the menu has been opened once, and there is no small button', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }))
  localStorage.removeItem(ADD_MENU_SEEN)
  show('/', { savesBooks: true })
  await list()
  expect(screen.getByText('Hold + to import a file')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'More ways to add' })).toBeNull()
  fireEvent.contextMenu(plus())
  expect(screen.queryByText('Hold + to import a file')).toBeNull()
  cleanup()

  show('/', { savesBooks: true })
  await list()
  expect(screen.queryByText('Hold + to import a file')).toBeNull()
})

test('on a phone the hint is said once: after it has faded it does not come back', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => undefined, removeEventListener: () => undefined }))
  localStorage.removeItem(ADD_MENU_SEEN)
  vi.useFakeTimers({ shouldAdvanceTime: true })
  show('/', { savesBooks: true })
  await list()
  expect(screen.getByText('Hold + to import a file')).toBeTruthy()
  act(() => void vi.advanceTimersByTime(6_000))
  vi.useRealTimers()
  expect(localStorage.getItem(ADD_MENU_SEEN)).not.toBeNull()
  cleanup()

  show('/', { savesBooks: true })
  await list()
  expect(screen.queryByText('Hold + to import a file')).toBeNull()
})

test('the account stands below the title whether its name is short or long', async () => {
  show()
  // No layout is measured here, so nothing but the rule itself puts it there.
  const all = await screen.findByRole('button', { name: 'Account: All accounts. Change' })
  expect(all.closest('[class*="stack"]')).not.toBeNull()
  fireEvent.click(all)
  fireEvent.click(await within(screen.getByRole('dialog', { name: 'Which account?' })).findByRole('button', { name: /Daily/ }))
  const one = await screen.findByRole('button', { name: 'Account: Daily. Change' })
  expect(one.closest('[class*="stack"]')).not.toBeNull()
})
