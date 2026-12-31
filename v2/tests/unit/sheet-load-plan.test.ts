import { rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { parseSettings, planLoad, profileText, SettingsError, type LoadPlan, type Settings } from '../../scripts/sheet-load-plan.ts'
import { readSnapshot, type Snapshot } from '../../scripts/sheet-snapshot.ts'
import { writeMadeUpSnapshot } from '../made-up-snapshot.ts'

/** What the made-up owner would write. Tokyo Wallet is in a currency V2 does not handle, and Maple Savings is left out. */
const SETTINGS = {
  accounts: {
    'Maple Chequing': { currency: 'CAD', openingBalance: '1250.00' },
    'Manila Payroll': { currency: 'PHP', owner: 'Odette@Example.com' },
    'Dollar Card': { currency: 'USD' },
    'Tokyo Wallet': { currency: 'JPY' },
  },
  currency: 'CAD',
}

const settingsWith = (more: object): Settings => parseSettings(JSON.stringify({ ...SETTINGS, ...more }))

let path: string
let snapshot: Snapshot
let plan: LoadPlan
let completed: LoadPlan

beforeAll(async () => {
  path = await writeMadeUpSnapshot()
  snapshot = readSnapshot(path)
  plan = planLoad(snapshot, settingsWith({}))
  completed = planLoad(snapshot, settingsWith({ incompleteDates: 'first-of-month' }))
})

afterAll(() => rm(dirname(path), { recursive: true }))

describe('the settings file', () => {
  test('is read with its defaults: no opening balance is 0, no owner, and a date without a day is refused', () => {
    expect(settingsWith({})).toEqual({
      accounts: {
        'Maple Chequing': { currency: 'CAD', openingBalance: '1250.00', owner: null },
        'Manila Payroll': { currency: 'PHP', openingBalance: '0', owner: 'odette@example.com' },
        'Dollar Card': { currency: 'USD', openingBalance: '0', owner: null },
        'Tokyo Wallet': { currency: 'JPY', openingBalance: '0', owner: null },
      },
      currency: 'CAD',
      incompleteDates: 'refuse',
    })
  })

  test.each([
    ['{ "accounts": ', 'it is not JSON'],
    ['[]', 'it must be one JSON object'],
    [JSON.stringify({ currency: 'CAD' }), '"accounts" must be an object'],
    [JSON.stringify({ accounts: {} }), '"currency", for the budgets and the notes'],
    [JSON.stringify({ accounts: { A: {} }, currency: 'CAD' }), 'account "A" needs a "currency"'],
    [JSON.stringify({ accounts: { A: { currency: 'cad' } }, currency: 'CAD' }), 'account "A" needs a "currency"'],
    [JSON.stringify({ accounts: { A: { currency: 'CAD', openingBalance: 'ten' } }, currency: 'CAD' }), '"openingBalance" must be an amount'],
    [JSON.stringify({ accounts: { A: { currency: 'CAD', openingBalance: '1.234' } }, currency: 'CAD' }), 'too many digits'],
    [JSON.stringify({ accounts: { A: { currency: 'CAD', owner: 'nobody' } }, currency: 'CAD' }), '"owner" must be an email address'],
    [JSON.stringify({ accounts: { A: { currency: 'CAD', balance: '1' } }, currency: 'CAD' }), '"balance" is not a setting'],
    [JSON.stringify({ accounts: {}, currency: 'CAD', incompleteDates: 'guess' }), '"incompleteDates" must be'],
    [JSON.stringify({ accounts: {}, currency: 'CAD', dates: 'refuse' }), '"dates" is not a setting'],
  ])('stops on %s', (text, message) => {
    expect(() => parseSettings(text)).toThrow(SettingsError)
    expect(() => parseSettings(text)).toThrow(message)
  })
})

describe('the load plan of the made-up snapshot', () => {
  test('places every row or lists it: read is loaded plus cannot place, in each tab', () => {
    for (const each of [plan, completed]) {
      const unplaced = (tab: string) => each.unplaced.filter((row) => row.tab === tab).length
      expect(each.transactions.length + unplaced('Itemization')).toBe(snapshot.itemization.length)
      expect(each.categories.length + unplaced('Categories')).toBe(snapshot.categories.length)
      expect(each.budgets.length + unplaced('BudgetItemized')).toBe(snapshot.budgets.length)
      expect(each.notes.length + unplaced('Notes')).toBe(snapshot.notes.length)
    }
  })

  test('lists the rows it cannot place, each with its tab, row and reason', () => {
    expect(plan.unplaced).toEqual([
      { tab: 'Itemization', row: 11, reason: 'account "Maple Savings" has no currency in the settings; no full date ("2/2030"), and the settings refuse to complete it' },
      { tab: 'Itemization', row: 12, reason: 'no full date ("3/2030"), and the settings refuse to complete it' },
      { tab: 'Itemization', row: 13, reason: 'no description' },
      { tab: 'Itemization', row: 14, reason: 'no account' },
      { tab: 'Itemization', row: 16, reason: 'account "Tokyo Wallet" is in JPY, which v2 does not handle (only CAD, PHP, USD)' },
      { tab: 'Itemization', row: 19, reason: 'account "Maple Savings" has no currency in the settings' },
    ])
  })

  test('completes a date to the first of the month only when the settings say so, and lists it with before and after', () => {
    expect(plan.altered.filter(({ what }) => what === 'date')).toEqual([])
    expect(completed.altered.filter(({ what }) => what === 'date')).toEqual([
      { tab: 'Itemization', row: 12, what: 'date', before: '3/2030', after: '2030-03-01' },
    ])
    expect(completed.transactions.find(({ row }) => row === 12)).toEqual({
      row: 12,
      date: '2030-03-01',
      amount: '-600',
      code: 'Outflow:Insurance',
      description: 'Harbour Mutual',
      account: 'Maple Chequing',
    })
    // Row 11 is still out for its account, and is not listed as altered.
    expect(completed.unplaced.find(({ row }) => row === 11)?.reason).toBe('account "Maple Savings" has no currency in the settings')
  })

  test('loads a code that Categories lacks without a category, and lists it as altered', () => {
    expect(plan.transactions.find(({ row }) => row === 15)).toMatchObject({ code: null, description: 'Odd Shop', amount: '-33' })
    expect(plan.altered).toEqual([{ tab: 'Itemization', row: 15, what: 'category', before: 'Outflow:Mystery', after: null }])
  })

  test('makes the accounts that have rows to load, with what the settings give', () => {
    expect(plan.accounts).toEqual([
      { name: 'Maple Chequing', currency: 'CAD', openingBalance: '1250.00', owner: null },
      { name: 'Manila Payroll', currency: 'PHP', openingBalance: '0', owner: 'odette@example.com' },
      { name: 'Dollar Card', currency: 'USD', openingBalance: '0', owner: null },
    ])
  })

  test('takes the kind of a category from its Type by the rule of V1', () => {
    expect(plan.categories.map(({ code, kind }) => [code, kind])).toEqual([
      ['Inflow:Salary', 'income'],
      ['Inflow:Interest', 'income'],
      ['Outflow:Rent', 'spending'],
      ['Outflow:Insurance', 'spending'],
      ['Outflow:Groceries', 'spending'],
      ['Outflow:Dining', 'spending'],
    ])
    const types = (type: string) => planLoad({ ...snapshot, categories: [{ row: 2, code: 'X', item: 'X', category: 'X', type }] }, settingsWith({}))
    expect(types('revenue').categories[0]!.kind).toBe('income')
    expect(types('Transfer').categories[0]!.kind).toBe('spending')
    expect(types('').categories[0]!.kind).toBe('spending')
  })

  test('takes the current figure of each budget, and the notes as entries without an account', () => {
    expect(plan.budgets).toHaveLength(5)
    expect(plan.budgets[2]).toEqual({ row: 4, code: 'Outflow:Groceries', amount: '400.5', period: 'monthly', currency: 'CAD' })
    expect(plan.budgets[3]).toMatchObject({ code: 'Outflow:Insurance', period: 'yearly' })
    expect(plan.notes).toEqual([
      { row: 2, date: '2030-02-20', amount: '-30', code: 'Outflow:Dining', description: 'Split dinner with Odette', currency: 'CAD' },
      { row: 3, date: '2030-03-05', amount: '18.99', code: 'Outflow:Groceries', description: 'Refund still to come', currency: 'CAD' },
      { row: 4, date: '2030-03-21', amount: '-600', code: 'Outflow:Insurance', description: 'Ask about the insurance bill', currency: 'CAD' },
    ])
  })

  test('keeps the transactions in the order of the sheet, with exact amounts', () => {
    expect(plan.transactions.map(({ row }) => row)).toEqual([2, 3, 4, 5, 6, 8, 9, 10, 15, 17, 18])
    expect(plan.transactions.find(({ row }) => row === 10)!.amount).toBe('-12.34')
  })

  test('reports a long description, a third decimal, a text amount and a date that is none', () => {
    const base = { yearMonth: '', code: '', description: 'Made-up', account: 'Maple Chequing', date: '2030-05-01', amount: '-1' }
    const more = planLoad(
      {
        ...snapshot,
        itemization: [
          { ...base, row: 30, description: 'x'.repeat(201) },
          { ...base, row: 31, amount: '-1.005' },
          { ...base, row: 32, amount: 'ten' },
          { ...base, row: 33, date: 'last May' },
          { ...base, row: 34, date: '', yearMonth: '2030-05' },
          { ...base, row: 35, date: '' },
          { ...base, row: 36, description: 'x'.repeat(200), amount: '-1.05' },
        ],
        notes: [{ row: 2, date: '4/2030', description: '', amount: '5', category: 'Nowhere' }],
        budgets: [
          { row: 2, code: 'Outflow:Mystery', category: '', budget: '10', type: 'Monthly' },
          { row: 3, code: 'Outflow:Rent', category: '', budget: '-10', type: 'Weekly' },
        ],
      },
      settingsWith({ incompleteDates: 'first-of-month' }),
    )
    expect(more.unplaced).toEqual([
      { tab: 'BudgetItemized', row: 2, reason: 'code "Outflow:Mystery" is not in Categories' },
      { tab: 'BudgetItemized', row: 3, reason: 'budget -10 is below zero; type "Weekly" is neither Monthly nor Yearly' },
      { tab: 'Itemization', row: 30, reason: 'description over 200 characters (201)' },
      { tab: 'Itemization', row: 31, reason: 'amount -1.005 has more than two decimals' },
      { tab: 'Itemization', row: 32, reason: 'amount "ten" is not a number' },
      { tab: 'Itemization', row: 33, reason: 'date "last May" is not a date' },
      { tab: 'Itemization', row: 35, reason: 'no date' },
      { tab: 'Notes', row: 2, reason: 'no description' },
    ])
    expect(more.transactions.map(({ row, date }) => [row, date])).toEqual([
      [34, '2030-05-01'],
      [36, '2030-05-01'],
    ])
    expect(more.altered).toEqual([{ tab: 'Itemization', row: 34, what: 'date', before: 'Year-Month 2030-05', after: '2030-05-01' }])
  })

  test('reports the budgets and the notes when their currency is not one of V2', () => {
    const yen = planLoad(snapshot, settingsWith({ currency: 'JPY' }))
    expect(yen.budgets).toEqual([])
    expect(yen.notes).toEqual([])
    expect(yen.unplaced.filter(({ tab }) => tab === 'Notes')[0]).toEqual({
      tab: 'Notes',
      row: 2,
      reason: 'the currency for notes is in JPY, which v2 does not handle (only CAD, PHP, USD)',
    })
    expect(yen.unplaced.filter(({ tab }) => tab === 'BudgetItemized')).toHaveLength(5)
  })
})

describe('the printed profile of the made-up snapshot', () => {
  test('is this text', () => {
    expect(profileText(snapshot, settingsWith({ incompleteDates: 'first-of-month' }), completed)).toMatchInlineSnapshot(`
      "Dry run: nothing was written.

      Rows per tab
        tab             read  would load  cannot place
        Itemization       17          12             5
        Categories         6           6             0
        BudgetItemized     5           5             0
        Notes              3           3             0

      Date range of the transactions that would load: 2030-01-02 to 2030-04-02

      Accounts (rows in Itemization, and the total of those that would load)
        account         currency             rows  would load    total  opening balance  owner
        (no account)                            1           0
        Dollar Card     USD                     3           3    174.9                0  the person who runs the load
        Manila Payroll  PHP                     2           2  52649.5                0  odette@example.com
        Maple Chequing  CAD                     8           7  2803.29          1250.00  the person who runs the load
        Maple Savings   not in the settings     2           0
        Tokyo Wallet    JPY, not handled        1           0

      Currencies (v2 handles CAD, PHP, USD)
        CAD: 1 account, 8 rows in Itemization, and the budgets and notes
        JPY: 1 account, 1 row in Itemization (not handled: these rows cannot be placed)
        PHP: 1 account, 2 rows in Itemization
        USD: 1 account, 3 rows in Itemization
        No currency in the settings: Maple Savings

      Categories: 6 would load, 2 income and 4 spending
      Codes in use (rows in Itemization and in Notes)
        code               Itemization  Notes
        Inflow:Interest              2      0
        Inflow:Salary                4      0
        Outflow:Dining               4      1
        Outflow:Groceries            3      1
        Outflow:Insurance            1      1
        Outflow:Mystery              1      0  not in Categories
        Outflow:Rent                 2      0

      Not used
        Tabs: Scratch
        Columns: Itemization.Checked, BudgetItemized.Budget To Date, BudgetItemized.Used, BudgetItemized.Remaining, BudgetItemized.Usage %

      Rows that load altered: 2
        Itemization row 12: date "3/2030" becomes 2030-03-01
        Itemization row 15: category "Outflow:Mystery" becomes none (the code is not in Categories)

      Rows that cannot be placed: 5
        Itemization row 11: account "Maple Savings" has no currency in the settings
        Itemization row 13: no description
        Itemization row 14: no account
        Itemization row 16: account "Tokyo Wallet" is in JPY, which v2 does not handle (only CAD, PHP, USD)
        Itemization row 19: account "Maple Savings" has no currency in the settings

      Not carried over: past budget history (only the current figure of each budget loads) and the formulas of the sheet (only stored values are read).
      Nothing was written."
    `)
  })

  test('always says what is not carried over and that nothing was written', () => {
    const empty: Snapshot = { itemization: [], categories: [], budgets: [], notes: [], unused: { tabs: [], columns: [] }, missing: ['Notes'] }
    const settings = parseSettings('{ "accounts": {}, "currency": "USD" }')
    const text = profileText(empty, settings, planLoad(empty, settings))
    expect(text).toContain('Not carried over: past budget history')
    expect(text).toContain('formulas of the sheet')
    expect(text).toContain('Nothing was written.')
    expect(text).toContain('Expected but not in the snapshot: Notes')
    expect(text).toContain('Date range of the transactions that would load: none')
  })

  test('an account named like a built-in property is not found in the settings', () => {
    const row = { row: 2, date: '2025-01-05', yearMonth: '2025-01', amount: '-4.50', code: '', description: 'Tea', account: 'constructor' }
    const one: Snapshot = { itemization: [row], categories: [], budgets: [], notes: [], unused: { tabs: [], columns: [] }, missing: [] }
    const settings = parseSettings('{ "accounts": {}, "currency": "USD" }')
    const plan = planLoad(one, settings)
    expect(plan.unplaced).toEqual([expect.objectContaining({ tab: 'Itemization', row: 2, reason: 'account "constructor" has no currency in the settings' })])
    const text = profileText(one, settings, plan)
    expect(text).not.toContain('undefined')
    expect(text).toContain('No currency in the settings: constructor')
  })
})
