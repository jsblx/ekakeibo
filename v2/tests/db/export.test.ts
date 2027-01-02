import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import type { BudgetList } from '../../app/data/types.ts'
import { readWorkbook } from '../read-xlsx.ts'
import { createTestApp, join, Visitor, type TestApp } from './test-app.ts'

// What the exported file says, with a real database. Who gets what is also in access.test.ts.

let t: TestApp
beforeAll(async () => {
  t = await createTestApp()
})
afterAll(() => t?.drop())

const TODAY = '2030-06-15'

async function download(visitor: Visitor, currency: string) {
  const response = await visitor.request('GET', `export?currency=${currency}&today=${TODAY}`)
  expect(response.status).toBe(200)
  return { response, book: readWorkbook(Buffer.from(await response.arrayBuffer())) }
}

// The column names of the sheet of V1.
const HEADERS = {
  BudgetItemized: ['Code', 'Category', 'Budget', 'Type', 'Budget To Date', 'Used', 'Remaining', 'Usage %'],
  Itemization: ['Date', 'Year-Month', 'Amount', 'Code', 'Description', 'Account'],
  Categories: ['Code', 'Item', 'Category', 'Type'],
  Notes: ['Date', 'Description', 'Amount', 'Category'],
}

describe('the export', () => {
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

  const add = (date: string, amount: string, accountId: string, categoryId: string | null, description = 'Shop') =>
    me.make('POST', 'transactions', { accountId, categoryId, date, amount, description })
  const budget = (categoryId: string, currency: string, amount: string, period = 'monthly') =>
    me.make('POST', 'budgets', { categoryId, currency, amount, period })

  test('is a file to download, with the four tabs and their column names also when there is nothing', async () => {
    const stranger = await t.person('nothing')
    const { response, book } = await download(stranger, 'USD')
    expect(response.headers.get('Content-Type')).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
    expect(response.headers.get('Content-Disposition')).toBe('attachment; filename="ekakeibo-USD-2030-06-15.xlsx"')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(Object.keys(book)).toEqual(Object.keys(HEADERS))
    expect(book).toEqual(Object.fromEntries(Object.entries(HEADERS).map(([name, header]) => [name, [header]])))
  })

  test('has the transactions, categories and notes of one currency, oldest first', async () => {
    await add('2030-06-10', '-45.67', cad, food, '=SUM(A1) "quoted" & <more>')
    await add('2030-06-01', '3000', cad, salary, 'Pay')
    await add('2030-06-10', '-0.10', cad, null, 'Unsorted')
    await add('2030-06-05', '-999.00', php, food, 'In pesos')
    const note = (date: string, accountId: string | null, currency: string, description: string) =>
      accountId
        ? me.make('POST', 'transactions', { accountId, categoryId: food, date, description, amount: '-3.50', isNote: true })
        : me.make('POST', 'loose-entries', { categoryId: food, date, description, amount: '-3.50', currency })
    await note('2030-06-02', null, 'CAD', 'Ask about this')
    await note('2030-06-01', cad, 'CAD', 'On the account')
    await note('2030-06-03', null, 'PHP', 'Peso note')

    const { book } = await download(me, 'CAD')
    expect(book.Itemization).toEqual([
      HEADERS.Itemization,
      ['2030-06-01', '2030-06', '3000', 'Inflow:Salary', 'Pay', 'Chequing'],
      // A placeholder counts like any other transaction, and is in the notes too while it is open.
      ['2030-06-01', '2030-06', '-3.50', 'Outflow:Food', 'On the account', 'Chequing'],
      ['2030-06-10', '2030-06', '-45.67', 'Outflow:Food', '=SUM(A1) "quoted" & <more>', 'Chequing'],
      ['2030-06-10', '2030-06', '-0.10', '', 'Unsorted', 'Chequing'],
    ])
    expect(book.Categories).toEqual([
      HEADERS.Categories,
      ['Inflow:Salary', 'Salary', 'Income', 'Inflow'],
      ['Outflow:Food', 'Food', 'Living', 'Outflow'],
    ])
    expect(book.Notes).toEqual([
      HEADERS.Notes,
      ['2030-06-01', 'On the account', '-3.50', 'Outflow:Food'],
      ['2030-06-02', 'Ask about this', '-3.50', 'Outflow:Food'],
    ])

    const pesos = (await download(me, 'PHP')).book
    expect(pesos.Itemization).toEqual([
      HEADERS.Itemization,
      ['2030-06-05', '2030-06', '-999.00', 'Outflow:Food', 'In pesos', 'Peso'],
    ])
    expect(pesos.Notes!.slice(1).map((row) => row[1])).toEqual(['Peso note'])
  })

  test('has every transaction, also more than a page of the app holds', async () => {
    await t.owner.query(
      `insert into ekakeibo.transactions (owner_id, account_id, date, description, amount)
       select $1, $2, '2030-01-01', 'Row ' || n, -1 from generate_series(1, 6000) n`,
      [me.id, cad],
    )
    const rows = (await download(me, 'CAD')).book.Itemization!
    expect(rows).toHaveLength(6001)
    expect([rows[1]![4], rows.at(-1)![4]]).toEqual(['Row 1', 'Row 6000'])
  })

  test('has the budgets with the figures that the app shows for the day', async () => {
    await budget(food, 'CAD', '300.00')
    await budget(food, 'PHP', '1200.00', 'yearly')
    await add('2030-06-10', '-40.00', cad, food)
    await add('2030-06-11', '-5.50', cad, food)
    await add('2030-05-31', '-999.00', cad, food)
    await add('2030-02-01', '-700.00', php, food)

    const { book } = await download(me, 'CAD')
    expect(book.BudgetItemized).toEqual([
      HEADERS.BudgetItemized,
      ['Outflow:Food', 'Living', '300.00', 'Monthly', '300.00', '45.50', '254.50', '15.2'],
    ])
    expect((await download(me, 'PHP')).book.BudgetItemized).toEqual([
      HEADERS.BudgetItemized,
      ['Outflow:Food', 'Living', '1200.00', 'Yearly', '600.00', '700.00', '-100.00', '116.7'],
    ])
    const shown = (await me.get<BudgetList>(`budgets?today=${TODAY}`)).lines.find((line) => line.currency === 'CAD')!
    expect(book.BudgetItemized![1]!.slice(4, 7)).toEqual([shown.budgetToDate, shown.used, shown.remaining])
  })

  test('writes what an income line has received into "Remaining", where V1 reads it', async () => {
    await budget(salary, 'CAD', '3000.00')
    await add('2030-06-01', '1000.00', cad, salary, 'Pay')
    const { book } = await download(me, 'CAD')
    expect(book.BudgetItemized![1]).toEqual([
      'Inflow:Salary', 'Income', '3000.00', 'Monthly', '3000.00', '1000.00', '-1000.00', '33.3',
    ])
  })

  test('leaves the percentage empty when there is nothing to compare with', async () => {
    await budget(food, 'CAD', '0')
    expect((await download(me, 'CAD')).book.BudgetItemized![1]!.at(-1)).toBe('')
  })

  test('holds what a member wrote on an account of mine, and nothing of mine is in theirs', async () => {
    const member = await t.person('member')
    const group = await me.make('POST', 'groups', { name: 'Household' })
    await join(me, group, member)
    await me.make('PUT', `accounts/${cad}/shares/${group}/${member.id}`)
    await add('2030-06-10', '-45.67', cad, food, 'Mine alone')
    await member.make('POST', 'transactions', {
      accountId: cad,
      categoryId: food,
      date: '2030-06-12',
      description: 'From the member',
      amount: '-1.00',
      isNote: true,
    })

    expect((await download(me, 'CAD')).book.Notes!.slice(1)).toEqual([
      ['2030-06-12', 'From the member', '-1.00', 'Outflow:Food'],
    ])
    const theirs = (await download(member, 'CAD')).book
    for (const rows of Object.values(theirs)) expect(rows).toHaveLength(1)
  })

  test('counts in "Used" only what is on own accounts, not what is on an account shared with the person', async () => {
    const member = await t.person('budgeting-member')
    const group = await me.make('POST', 'groups', { name: 'Household' })
    await join(me, group, member)
    await me.make('PUT', `accounts/${cad}/shares/${group}/${member.id}`)
    await add('2030-06-10', '-45.67', cad, food, 'On the shared account')

    const own = await member.make('POST', 'accounts', { name: 'Own', currency: 'CAD' })
    // The same code as the owner's category, so the Budgets page counts the shared account under it.
    const theirFood = await member.make('POST', 'categories', { code: 'Outflow:Food', item: 'Food', category: 'Living', kind: 'spending' })
    await member.make('POST', 'budgets', { categoryId: theirFood, currency: 'CAD', amount: '300.00', period: 'monthly' })
    await member.make('POST', 'transactions', { accountId: own, categoryId: theirFood, date: '2030-06-11', amount: '-5.50', description: 'Shop' })

    const shown = (await member.get<BudgetList>(`budgets?today=${TODAY}`)).lines[0]!
    expect(shown.used).toBe('51.17')
    expect((await download(member, 'CAD')).book.BudgetItemized).toEqual([
      HEADERS.BudgetItemized,
      ['Outflow:Food', 'Living', '300.00', 'Monthly', '300.00', '5.50', '294.50', '1.8'],
    ])
  })

  test('refuses a currency that is not offered and a day that is none', async () => {
    for (const [query, error] of [
      ['today=2030-06-15', 'invalid_currency'],
      ['currency=EUR&today=2030-06-15', 'invalid_currency'],
      ['currency=CAD', 'invalid_date'],
      ['currency=CAD&today=2030-02-30', 'invalid_date'],
    ]) {
      const response = await me.request('GET', `export?${query}`)
      expect([response.status, await response.json()], query).toEqual([400, { error }])
    }
  })
})
