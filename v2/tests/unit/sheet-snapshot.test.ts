import { rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { exactDecimal, readSnapshot, type Snapshot } from '../../scripts/sheet-snapshot.ts'
import { writeMadeUpSnapshot } from '../made-up-snapshot.ts'

let path: string
let snapshot: Snapshot

beforeAll(async () => {
  path = await writeMadeUpSnapshot()
  snapshot = readSnapshot(path)
})

afterAll(() => rm(dirname(path), { recursive: true }))

describe('the snapshot reader, on the made-up snapshot', () => {
  const item = (row: number) => snapshot.itemization.find((line) => line.row === row)

  test('reads every row of Itemization that holds anything, with its row number in the sheet', () => {
    // Row 7 is empty but formatted.
    expect(snapshot.itemization.map(({ row }) => row)).toEqual([2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19])
    expect(item(2)).toEqual({
      row: 2,
      date: '2030-01-02',
      yearMonth: '2030-01',
      amount: '3200',
      code: 'Inflow:Salary',
      description: 'Northwind Payroll',
      account: 'Maple Chequing',
    })
  })

  test('turns a date cell into YYYY-MM-DD and passes a text date on as it is', () => {
    expect(item(6)!.date).toBe('2030-01-20')
    expect(item(11)!.date).toBe('2/2030')
    expect(item(12)!.date).toBe('3/2030')
    expect(snapshot.notes.map(({ date }) => date)).toEqual(['2030-02-20', '2030-03-05', '2030-03-21'])
  })

  test('keeps amounts as exact decimals of what is stored, not of what is shown', () => {
    expect(item(4)!.amount).toBe('-84.37')
    expect(item(6)!.amount).toBe('-2350.5')
    expect(item(10)!.amount).toBe('-12.34')
    expect(item(19)!.amount).toBe('0.15')
    expect(typeof item(4)!.amount).toBe('string')
  })

  test('reads shared and inline strings, and of a formula its stored result', () => {
    expect(item(9)!.description).toBe('Blue Door <Café> & Bar')
    expect(item(9)!.yearMonth).toBe('2030-02')
  })

  test('keeps the rows that lack something', () => {
    expect(item(13)).toMatchObject({ description: '', account: 'Maple Chequing', amount: '-20' })
    expect(item(14)).toMatchObject({ description: 'Pier Fish Fry', account: '' })
    expect(item(15)!.code).toBe('Outflow:Mystery')
    expect(snapshot.categories.map(({ code }) => code)).not.toContain('Outflow:Mystery')
    expect([...new Set(snapshot.itemization.map(({ account }) => account))].sort()).toEqual([
      '',
      'Dollar Card',
      'Manila Payroll',
      'Maple Chequing',
      'Maple Savings',
      'Tokyo Wallet',
    ])
  })

  test('reads Categories, the budgets and the notes', () => {
    expect(snapshot.categories).toHaveLength(6)
    expect(snapshot.categories[1]).toEqual({ row: 3, code: 'Inflow:Interest', item: 'Interest', category: 'Income', type: 'Income' })
    expect(snapshot.budgets).toEqual([
      { row: 2, code: 'Inflow:Salary', category: 'Income', budget: '3200', type: 'Monthly' },
      { row: 3, code: 'Outflow:Rent', category: 'Housing', budget: '1450', type: 'Monthly' },
      { row: 4, code: 'Outflow:Groceries', category: 'Living', budget: '400.5', type: 'Monthly' },
      { row: 5, code: 'Outflow:Insurance', category: 'Housing', budget: '600', type: 'Yearly' },
      { row: 6, code: 'Outflow:Dining', category: 'Leisure', budget: '1800', type: 'Yearly' },
    ])
    expect(snapshot.notes[1]).toEqual({ row: 3, date: '2030-03-05', description: 'Refund still to come', amount: '18.99', category: 'Outflow:Groceries' })
  })

  test('names the tabs and columns it found but does not use, and misses nothing', () => {
    expect(snapshot.unused.tabs).toEqual(['Scratch'])
    expect(snapshot.unused.columns).toEqual([
      'Itemization.Checked',
      'BudgetItemized.Budget To Date',
      'BudgetItemized.Used',
      'BudgetItemized.Remaining',
      'BudgetItemized.Usage %',
    ])
    expect(snapshot.missing).toEqual([])
  })
})

describe('exactDecimal', () => {
  test.each([
    ['12.340000000000001', '12.34'],
    ['-12.340000000000001', '-12.34'],
    ['0.1', '0.1'],
    ['0.30000000000000004', '0.3'],
    ['1234.5', '1234.5'],
    ['-45.670', '-45.67'],
    ['3000', '3000'],
    ['2999.9999999999995', '3000'],
    ['0.99999999999999989', '1'],
    ['1.5E-5', '0.000015'],
    ['1.2345E7', '12345000'],
    ['123456789012345678', '123456789012346000'],
    ['0', '0'],
    ['-0.0', '0'],
  ])('%s is %s', (stored, exact) => {
    expect(exactDecimal(stored)).toBe(exact)
  })

  test('refuses what is not a number', () => {
    expect(() => exactDecimal('12a')).toThrow('Not a number')
  })
})
