import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import type { CategoryDetails } from '../../app/data/books-types.ts'
import type { Project, ProjectEntryPage } from '../../app/data/project-types.ts'
import type { Reports } from '../../app/data/report-types.ts'
import type { AccountDetails } from '../../app/data/sharing-types.ts'
import type { BudgetList, CashFlow, CashFlowMonth, Favourite, Transaction, TransactionPage } from '../../app/data/types.ts'
import { addMadeUpBooks, HasRecords, OWNER } from '../../scripts/made-up-books.ts'
import { addOldNote, createTestApp, randomAddress, Visitor, type TestApp } from './test-app.ts'

// What the books say, with a real database. Who sees what is in access.test.ts.

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(() => t?.drop())

describe('one person', () => {
  let me: Visitor
  let cad: string
  let php: string
  let food: string
  let salary: string

  beforeEach(async () => {
    me = await t.person('me')
    cad = await me.make('POST', 'accounts', { name: 'Chequing', currency: 'CAD', openingBalance: '100.00' })
    php = await me.make('POST', 'accounts', { name: 'Peso', currency: 'PHP' })
    food = await me.make('POST', 'categories', { code: 'Outflow:Food', item: 'Food', category: 'Living', kind: 'spending' })
    salary = await me.make('POST', 'categories', { code: 'Inflow:Salary', item: 'Salary', category: 'Income', kind: 'income' })
  })

  const add = (
    date: string,
    amount: string,
    {
      account = cad,
      category = food,
      description = 'Shop',
    }: { account?: string; category?: string | null; description?: string } = {},
  ) =>
    me.make('POST', 'transactions', { accountId: account, categoryId: category, date, amount, description })
  const list = (query = '') => me.get<TransactionPage>(`transactions${query}`)

  test('the running balance counts everything on the account, in any order of entry and under any filter', async () => {
    await add('2030-03-02', '-10.10')
    await add('2030-03-01', '50.00', { category: salary, description: 'Pay' })
    await add('2030-03-02', '-0.20')
    await add('2030-03-01', '-1000.00', { account: php })
    const balances = (items: Transaction[]) => items.map(({ date, money, balance }) => [date, money.amount, balance])
    expect(balances((await list()).items)).toEqual([
      ['2030-03-02', '-0.20', '139.70'],
      ['2030-03-02', '-10.10', '139.90'],
      ['2030-03-01', '-1000.00', '-1000.00'],
      ['2030-03-01', '50.00', '150.00'],
    ])
    expect(balances((await list('?search=PAY')).items)).toEqual([['2030-03-01', '50.00', '150.00']])
    expect(balances((await list(`?category=${food}&account=${cad}`)).items)).toHaveLength(2)
    const [cadAccount] = await me.get<AccountDetails[]>('accounts')
    expect(cadAccount).toMatchObject({ openingBalance: '100.00', balance: '139.70' })
  })

  test('sums stay apart for each currency, with money in and out', async () => {
    await add('2030-03-01', '-0.10')
    await add('2030-03-01', '-0.20')
    await add('2030-03-01', '7.00', { category: null })
    await add('2030-03-01', '-5.00', { account: php })
    const page = await list()
    expect(page.totals).toEqual([
      { amount: '6.70', currency: 'CAD' },
      { amount: '-5.00', currency: 'PHP' },
    ])
    expect(page.flows).toEqual([
      { currency: 'CAD', in: '7.00', out: '-0.30' },
      { currency: 'PHP', in: '0', out: '-5.00' },
    ])
    expect((await list('?currency=PHP')).total).toBe(1)
    expect((await list('?category=none')).items.map((item) => item.money.amount)).toEqual(['7.00'])
    expect((await list(`?category=none&category=${food}`)).total).toBe(4)
    // A search is text, not a pattern.
    expect((await list('?search=%25')).total).toBe(0)
  })

  test('a transaction can be changed in every part, moved and deleted', async () => {
    const id = await add('2030-03-01', '-5.00')
    await me.make('PATCH', `transactions/${id}`, {
      version: await me.version(id),
      accountId: php,
      categoryId: salary,
      date: '2030-04-01',
      description: ' Moved ',
      amount: '8.00',
    })
    expect((await list()).items).toEqual([
      expect.objectContaining({
        id,
        accountId: php,
        item: 'Salary',
        date: '2030-04-01',
        description: 'Moved',
        money: { amount: '8.00', currency: 'PHP' },
      }),
    ])
    await me.make('DELETE', `transactions/${id}`, { version: await me.version(id) })
    expect((await list()).total).toBe(0)
    expect((await me.request('DELETE', `transactions/${id}`)).status).toBe(404)
  })

  test('refuses what is no date, amount or description, and keeps nothing of it', async () => {
    const good = { accountId: cad, categoryId: null, date: '2030-03-01', description: 'X', amount: '1.00' }
    for (const [change, error] of [
      [{ date: '2030-02-30' }, 'invalid_date'],
      [{ date: '0000-01-01' }, 'invalid_date'],
      [{ amount: 1.5 }, 'invalid_amount'],
      [{ amount: '1.005' }, 'invalid_amount'],
      [{ amount: '1e5' }, 'invalid_amount'],
      [{ amount: 'NaN' }, 'invalid_amount'],
      [{ amount: '12345678901234' }, 'invalid_amount'],
      [{ description: '  ' }, 'invalid_description'],
      [{ description: 'x'.repeat(201) }, 'invalid_description'],
    ] as const) {
      const response = await me.request('POST', 'transactions', { ...good, ...change })
      expect([response.status, await response.json()], JSON.stringify(change)).toEqual([400, { error }])
    }
    for (const query of ['cursor=x', 'cursor=2030-13-01|1', 'currency=XXX']) {
      expect((await me.request('GET', `transactions?${query}`)).status, query).toBe(400)
    }
    expect((await list()).total).toBe(0)
  })

  test('budgets have accrued, to date, used and remaining, each in its currency and period', async () => {
    await me.make('POST', 'budgets', { categoryId: food, currency: 'CAD', amount: '300.00', period: 'monthly' })
    await me.make('POST', 'budgets', { categoryId: food, currency: 'PHP', amount: '1200.00', period: 'yearly' })
    await me.make('POST', 'budgets', { categoryId: salary, currency: 'CAD', amount: '1000', period: 'monthly' })
    await add('2030-05-31', '-999.00')
    await add('2030-06-01', '-40.00')
    await add('2030-06-10', '-5.50')
    await add('2030-07-01', '-999.00')
    await add('2030-02-01', '-700.00', { account: php })
    await add('2029-12-31', '-999.00', { account: php })
    await add('2030-06-03', '900.00', { category: salary })

    const { lines, totals } = await me.get<BudgetList>('budgets?today=2030-06-15')
    expect(lines.map(({ item, currency, accrued, budgetToDate, used, remaining }) => [item, currency, accrued, budgetToDate, used, remaining])).toEqual([
      ['Salary', 'CAD', '500.00', '1000.00', '900.00', '100.00'],
      ['Food', 'CAD', '150.00', '300.00', '45.50', '254.50'],
      ['Food', 'PHP', '545.75', '600.00', '700.00', '-100.00'],
    ])
    expect(totals).toHaveLength(3)
    expect((await me.get<BudgetList>(`budgets?today=2030-06-15&search=FOO`)).lines).toHaveLength(2)
    expect((await me.get<BudgetList>(`budgets?today=2030-06-15&category=${salary}`)).lines).toHaveLength(1)

    const twice = await me.request('POST', 'budgets', { categoryId: food, currency: 'CAD', amount: '1', period: 'monthly' })
    expect([twice.status, await twice.json()]).toEqual([409, { error: 'budget_exists' }])
    const [first] = lines
    await me.make('PATCH', `budgets/${first!.id}`, { amount: '1200.00', period: 'yearly' })
    expect((await me.get<BudgetList>('budgets?today=2030-06-15')).lines[0]).toMatchObject({ period: 'yearly', budgetToDate: '600.00' })
    expect((await me.request('PATCH', `budgets/${first!.id}`, { amount: '-1', period: 'yearly' })).status).toBe(400)
    await me.make('DELETE', `budgets/${first!.id}`)
    expect((await me.get<BudgetList>('budgets?today=2030-06-15')).lines).toHaveLength(2)
  })

  test('cash flow has a line for each category, also without transactions, unless zero is hidden', async () => {
    await me.make('POST', 'categories', { code: 'Outflow:Idle', item: 'Idle', category: 'Living', kind: 'spending' })
    await add('2030-02-10', '-5.00', { account: php })
    await add('2030-03-10', '-20.00')
    await add('2030-03-31', '-1.50')
    await add('2030-04-01', '-999.00')
    await add('2030-03-05', '-3.00', { category: null })
    await add('2030-03-05', '4.00', { category: null })
    const show = async (query: string) => {
      const flow = await me.get<CashFlow>(`cash-flow?month=2030-03${query}`)
      return flow.lines.map(({ item, kind, money }) => `${item} ${kind} ${money.currency} ${money.amount}`)
    }
    // Income first, then spending.
    const moved = ['No category income CAD 4.00', 'Food spending CAD -21.50', 'No category spending CAD -3.00']
    expect(await show('&hideZero=true')).toEqual(moved)
    expect(await show('')).toEqual([
      'Salary income CAD 0',
      moved[0],
      moved[1],
      'Food spending PHP 0',
      'Idle spending CAD 0',
      moved[2],
    ])
    expect(await show('&hideZero=true&category=none')).toEqual([moved[0], moved[2]])
    expect(await show('&search=sal')).toEqual(['Salary income CAD 0'])
    const flow = await me.get<CashFlow>('cash-flow?month=2030-03&hideZero=true')
    expect(flow.totals).toEqual([{ currency: 'CAD', income: '4.00', spending: '-24.50', net: '-20.50' }])
    expect(flow.firstMonth).toBe('2030-02')
  })

  test('cash flow keeps the income and the spending of one category name apart', async () => {
    const refund = { code: 'Inflow:Refund', item: 'Refund', category: 'Living', kind: 'income' }
    await add('2030-03-10', '-20.00')
    await add('2030-03-11', '6.00', { category: await me.make('POST', 'categories', refund) })
    await add('2030-03-12', '1000.00', { category: salary })
    const { lines } = await me.get<CashFlow>('cash-flow?month=2030-03')
    expect(lines.map(({ kind, category, item, money }) => [kind, category, item, money.amount])).toEqual([
      ['income', 'Income', 'Salary', '1000.00'],
      ['income', 'Living', 'Refund', '6.00'],
      ['spending', 'Living', 'Food', '-20.00'],
    ])
  })

  test('cash flow month by month adds up as each month does, and a line counts its transactions', async () => {
    await add('2030-02-10', '-5.00', { account: php })
    await add('2030-03-10', '-20.00')
    await add('2030-03-31', '-1.50')
    await add('2030-03-05', '-3.00', { category: null })
    await add('2030-03-05', '4.00', { category: null })
    await add('2030-03-12', '1000.00', { category: salary })
    await add('2030-05-01', '-999.00')
    const months = (query: string) => me.get<CashFlowMonth[]>(`cash-flow/months?${query}`)

    // Only the months asked for, and of those only the ones with transactions.
    expect(await months('from=2030-01&until=2030-04')).toEqual([
      { month: '2030-02', currency: 'PHP', income: '0.00', spending: '-5.00', net: '-5.00' },
      { month: '2030-03', currency: 'CAD', income: '1004.00', spending: '-24.50', net: '979.50' },
    ])
    const flow = await me.get<CashFlow>('cash-flow?month=2030-03&hideZero=true')
    expect(flow.totals).toEqual([{ currency: 'CAD', income: '1004.00', spending: '-24.50', net: '979.50' }])
    expect(flow.lines.map(({ item, money, count }) => [item, money.amount, count])).toEqual([
      ['Salary', '1000.00', 1],
      ['No category', '4.00', 1],
      ['Food', '-21.50', 2],
      ['No category', '-3.00', 1],
    ])
    expect(await months(`from=2030-03&until=2030-03&category=${food}`)).toEqual([
      { month: '2030-03', currency: 'CAD', income: '0.00', spending: '-21.50', net: '-21.50' },
    ])
    expect(await months('from=2030-03&until=2030-03&category=none')).toEqual([
      { month: '2030-03', currency: 'CAD', income: '4.00', spending: '-3.00', net: '1.00' },
    ])

    // The transactions behind a line.
    const behind = await list(`?month=2030-03&currency=CAD&category=${food}`)
    expect(behind.items.map((item) => item.date)).toEqual(['2030-03-31', '2030-03-10'])
    expect(behind.total).toBe(2)
    expect((await list('?month=2030-02')).items.map((item) => item.money.amount)).toEqual(['-5.00'])
    expect((await list('?month=2030-04')).total).toBe(0)

    for (const query of ['cash-flow/months?from=2030-03&until=2030-02', 'cash-flow/months?from=2000-01&until=2030-01', 'cash-flow/months?from=x&until=2030-01', 'transactions?month=2030-13']) {
      expect((await me.request('GET', query)).status, query).toBe(400)
    }
  })

  test('the parts of a split under one category count as one transaction of the line, as in the list', async () => {
    const whole = await add('2030-03-10', '-20.00')
    const parts = [
      { id: whole, amount: '-15.00', categoryId: food },
      { amount: '-5.00', categoryId: food },
    ]
    expect((await me.request('PUT', `transactions/${whole}/split`, { parts, version: await me.version(whole) })).status).toBe(204)
    await add('2030-03-11', '-1.00')
    const { lines } = await me.get<CashFlow>('cash-flow?month=2030-03&hideZero=true')
    expect(lines.map(({ money, count }) => [money.amount, count])).toEqual([['-21.00', 2]])
    const behind = await me.get<TransactionPage>(`transactions?month=2030-03&currency=CAD&category=${food}`)
    expect([behind.payments, behind.total]).toEqual([2, 3])
  })

  test('categories have a code of their own, and leave their transactions behind', async () => {
    const same = { code: 'outflow:FOOD', item: 'Other', category: 'Living', kind: 'spending' }
    for (const response of [
      await me.request('POST', 'categories', same),
      await me.request('PATCH', `categories/${salary}`, same),
    ]) {
      expect([response.status, await response.json()]).toEqual([409, { error: 'code_taken' }])
    }
    // Its own code is not taken by itself, and another person can use it too.
    await me.make('PATCH', `categories/${food}`, { ...same, item: 'Groceries' })
    await (await t.person('other')).make('POST', 'categories', same)

    await add('2030-03-01', '-5.00')
    await me.make('POST', 'budgets', { categoryId: food, currency: 'CAD', amount: '1', period: 'monthly' })
    expect((await me.get<CategoryDetails[]>('categories')).map(({ item, uses }) => [item, uses])).toEqual([
      ['Salary', 0],
      ['Groceries', 1],
    ])
    await me.make('DELETE', `categories/${food}`)
    expect((await list()).items).toEqual([expect.objectContaining({ categoryId: null, item: null })])
    expect((await me.get<BudgetList>('budgets?today=2030-06-15')).lines).toEqual([])
  })

  test('old notes on an account can be found and deleted, and no new ones added', async () => {
    const note = { date: '2030-03-01', description: 'Lunch to pay back', amount: '-12.50', currency: 'PHP', categoryId: food }
    const id = await addOldNote(t.owner, { ...note, accountId: php })
    await addOldNote(t.owner, { ...note, date: '2030-03-02', accountId: php, description: 'On it' })
    expect((await list()).notes.map((item) => [item.description, item.accountName, item.authorName, item.item])).toEqual([
      ['On it', 'Peso', null, 'Food'],
      ['Lunch to pay back', 'Peso', null, 'Food'],
    ])
    expect(await list('?search=LUNCH')).toMatchObject({ notes: [{ id }], noteCount: 1 })
    for (const method of ['GET', 'POST'] as const) {
      const response = await me.request(method, 'notes', method === 'POST' ? { ...note, accountId: php } : undefined)
      expect(response.status).toBe(404)
    }
    await me.make('DELETE', `notes/${id}`)
    expect((await list()).noteCount).toBe(1)
    expect((await me.request('DELETE', `notes/${id}`)).status).toBe(404)
  })

  test('favourites keep their order, each list its own', async () => {
    const [a, b] = [{ categoryId: food, currency: 'CAD' }, { categoryId: salary, currency: 'CAD' }] as [Favourite, Favourite]
    const save = (favourites: object[]) => me.make('PUT', 'favourites/budgets', { favourites })
    await save([a, b])
    expect(await me.get('favourites/budgets')).toEqual([a, b])
    await save([b, a, b])
    expect(await me.get('favourites/budgets')).toEqual([b, a])
    expect(await me.get('favourites/cash-flow')).toEqual([])
    await save([])
    expect(await me.get('favourites/budgets')).toEqual([])
    expect((await me.request('PUT', 'favourites/other', { favourites: [] })).status).toBe(400)
    expect((await me.request('PUT', 'favourites/budgets', { favourites: 'x' })).status).toBe(400)
  })

  test('reports count one currency, uncategorized money and opening balances too', async () => {
    await add('2029-03-10', '-30.00')
    await add('2029-11-10', '-60.00')
    await add('2030-01-10', '1000.00', { category: salary })
    await add('2030-02-10', '-40.00')
    await add('2030-03-20', '-7.00', { category: null })
    await add('2030-02-10', '-5000.00', { account: php })
    const report = <Name extends keyof Reports>(name: Name, query: string) =>
      me.get<Reports[Name]>(`reports/${name}?currency=CAD&${query}`)

    const monthly = await report('monthly', 'today=2030-03-15')
    expect(monthly.cash).toMatchObject({ before: '10.00', now: '963.00' })
    expect(monthly.cash.months.slice(0, 4)).toEqual(['1010.00', '970.00', '963.00', null])
    expect(monthly.lines.map(({ item, yearToDate }) => [item, yearToDate])).toEqual([
      ['Salary', '1000.00'],
      ['Food', '-40.00'],
      ['No category', '-7.00'],
    ])
    expect((await report('monthly', 'today=2030-03-15&year=2029')).cash.now).toBe('10.00')

    // Up to the 15th: the last one is on the 20th, and the one of the year before on the 10th counts.
    const years = await report('years', 'today=2030-03-15')
    expect(years).toMatchObject({ until: '2030-03-15', untilBefore: '2029-03-15' })
    expect(years.spending).toMatchObject({ wholeBefore: '90.00', before: '30.00', now: '40.00', change: '10.00' })
    expect(await report('years', 'today=2028-02-29')).toMatchObject({ untilBefore: '2027-02-28' })

    expect((await report('ratios', 'today=2030-03-15')).spending).toMatchObject({ amount: '40.00', ofIncome: '4.0' })
    expect((await report('ratios', 'today=2030-03-15&year=2029')).until).toBe('2029-12-31')

    const idle = await me.make('POST', 'categories', { code: 'Outflow:Tax', item: 'Tax', category: 'State', kind: 'spending' })
    await me.make('POST', 'budgets', { categoryId: idle, currency: 'CAD', amount: '10.00', period: 'monthly' })
    const forecast = await report('forecast', 'today=2030-03-15')
    expect(forecast).toMatchObject({ basedOn: 12, cashNow: '963.00' })
    expect(forecast.lines.find((line) => line.item === 'Tax')).toMatchObject({ forecast: '0.00', budget: '120.00' })

    const trend = await report('trend', 'today=2030-03-15')
    expect(trend.months).toEqual(['2029-12', '2030-01', '2030-02'])
    expect(trend.spending).toMatchObject({ average: '13.33', averageBefore: '20.00', direction: 'down' })

    for (const query of ['currency=CAD', 'currency=XXX&today=2030-01-01', 'currency=CAD&today=2030-01-01&year=x']) {
      expect((await me.request('GET', `reports/monthly?${query}`)).status, query).toBe(400)
    }
    expect((await me.request('GET', 'reports/other?currency=CAD&today=2030-01-01')).status).toBe(400)
  })

  test('a project converts each entry at its own rate, and never mixes the currencies', async () => {
    const id = await me.make('POST', 'projects', { name: 'House', currency: 'CAD', otherCurrency: 'PHP', budget: '500' })
    const entry = { description: 'Work', rateDate: '2030-01-01' }
    const path = `projects/${id}/entries`
    const first = await me.make('POST', path, { ...entry, date: '2030-01-01', amount: '1000.00', isOther: true, rate: '40' })
    await me.make('POST', path, { ...entry, date: '2030-02-01', amount: '10.00', isOther: false, rate: '41.255' })
    await me.make('POST', path, { ...entry, date: '2030-03-01', amount: '-100.00', isOther: true, rate: '43' })
    const project = async () => (await me.get<Project[]>('projects'))[0]
    expect(await project()).toEqual({
      id,
      name: 'House',
      currency: 'CAD',
      otherCurrency: 'PHP',
      budget: '500',
      entries: 3,
      paid: '10.00',
      paidOther: '900.00',
      // 25.00 + 10.00 - 2.33, and 1000.00 + 412.55 - 100.00
      total: '32.67',
      totalOther: '1312.55',
    })
    const page = await me.get<ProjectEntryPage>(path)
    expect(page.items.map(({ inMain, inOther, rate }) => [inMain, inOther, rate])).toEqual([
      ['-2.33', '-100.00', '43'],
      ['10.00', '412.55', '41.255'],
      ['25.00', '1000.00', '40'],
    ])
    await me.make('PATCH', `${path}/${first}`, { ...entry, date: '2030-01-01', amount: '1000.00', isOther: true, rate: '50' })
    expect(await project()).toMatchObject({ total: '27.67' })
    await me.make('DELETE', `${path}/${first}`)
    expect(await project()).toMatchObject({ entries: 2 })
    for (const rate of ['0', '-1', 'x', '', '0.000000001']) {
      expect((await me.request('POST', path, { ...entry, date: '2030-01-01', amount: '1', rate })).status, rate).toBe(400)
    }
    const same = await me.request('POST', 'projects', { name: 'X', currency: 'CAD', otherCurrency: 'CAD' })
    expect(await same.json()).toEqual({ error: 'same_currency' })
    await me.make('PATCH', `projects/${id}`, { name: 'Home', budget: null })
    expect(await project()).toMatchObject({ name: 'Home', budget: null })
    await me.make('DELETE', `projects/${id}`)
    expect(await me.get('projects')).toEqual([])
  })

  test('the opening balance can be changed, and renaming alone keeps it', async () => {
    await me.make('PATCH', `accounts/${cad}`, { name: 'Everyday' })
    await me.make('PATCH', `accounts/${php}`, { name: 'Loan', openingBalance: '-250.50' })
    expect((await me.get<AccountDetails[]>('accounts')).map(({ name, balance }) => [name, balance])).toEqual([
      ['Everyday', '100.00'],
      ['Loan', '-250.50'],
    ])
  })
})

describe('with thousands of made-up transactions', () => {
  const TODAY = '2030-06-15'
  let alex: Visitor

  beforeAll(async () => {
    await addMadeUpBooks(t.owner, { today: TODAY })
    alex = new Visitor(t.app)
    await alex.signIn(OWNER, { headers: { 'X-Forwarded-For': randomAddress() } })
  })

  test('the pages give each transaction once, newest first, with a balance that follows from the next', async () => {
    const all: Transaction[] = []
    let cursor: string | null = ''
    let total = 0
    while (cursor !== null) {
      const page: TransactionPage = await alex.get(`transactions${cursor && `?cursor=${cursor}`}`)
      expect(page.items.length).toBeLessThanOrEqual(100)
      all.push(...page.items)
      total = page.total
      cursor = page.nextCursor
    }
    expect(total).toBeGreaterThan(5000)
    expect(all).toHaveLength(total)
    expect(new Set(all.map(({ id }) => id)).size).toBe(total)
    expect(all.map(({ date }) => date)).toEqual(all.map(({ date }) => date).sort().reverse())

    const cents = (amount: string) => Math.round(Number(amount) * 100)
    const running = new Map<string, number>()
    for (const { accountId, money, balance } of all.toReversed()) {
      const before = running.get(accountId)
      if (before !== undefined) expect(cents(balance)).toBe(before + cents(money.amount))
      running.set(accountId, cents(balance))
    }
    for (const account of await alex.get<AccountDetails[]>('accounts')) {
      expect(cents(account.balance)).toBe(running.get(account.id))
    }
  })

  test('a record deleted between two pages does not make the second skip one', async () => {
    const first = await alex.get<TransactionPage>('transactions')
    const expected = (await alex.get<TransactionPage>(`transactions?cursor=${first.nextCursor}`)).items
    await alex.make('DELETE', `transactions/${first.items[3]!.id}`, { version: await alex.version(first.items[3]!.id) })
    // The last one, which the cursor names.
    await alex.make('DELETE', `transactions/${first.items.at(-1)!.id}`, { version: await alex.version(first.items.at(-1)!.id) })
    const second = (await alex.get<TransactionPage>(`transactions?cursor=${first.nextCursor}`)).items
    expect(second.map(({ id }) => id)).toEqual(expected.map(({ id }) => id))
  })

  test('the reports agree with the transactions', async () => {
    const report = await alex.get<Reports['monthly']>(`reports/monthly?currency=PHP&today=${TODAY}`)
    const accounts = (await alex.get<AccountDetails[]>('accounts')).filter(({ currency }) => currency === 'PHP')
    const sum = accounts.reduce((total, { balance }) => total + Math.round(Number(balance) * 100), 0)
    expect(Math.round(Number(report.cash.now) * 100)).toBe(sum)
    const flow = await alex.get<CashFlow>('cash-flow?month=2030-05')
    expect(report.net.months[4]).toBe(flow.totals.find(({ currency }) => currency === 'PHP')!.net)
  })

  test('records that are there are replaced only when asked', async () => {
    await expect(addMadeUpBooks(t.owner, { today: TODAY })).rejects.toThrow(HasRecords)
    const extra = await alex.make('POST', 'accounts', { name: 'Extra', currency: 'CAD' })
    await addMadeUpBooks(t.owner, { today: TODAY, replace: true })
    const accounts = await alex.get<AccountDetails[]>('accounts')
    expect(accounts).toHaveLength(5)
    expect(accounts.map(({ id }) => id)).not.toContain(extra)
  })
})
