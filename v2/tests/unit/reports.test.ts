import { describe, expect, test } from 'vitest'
import { budgetFigures, budgetPeriod } from '../../app/data/budget-figures.ts'
import { percentText, readAmount, scaleAmount } from '../../app/data/money.ts'
import { forecastReport, monthlyReport, ratiosReport, trendReport, yearsReport, type MonthSums } from '../../app/data/reports.ts'

const line = (id: string, kind: 'income' | 'spending', sums: Record<string, string>): MonthSums => ({
  id,
  item: id,
  category: kind === 'income' ? 'Income' : 'Living',
  kind,
  ownerName: null,
  sums,
})

describe('exact calculations', () => {
  test('scale rounds once, halves away from zero', () => {
    expect(scaleAmount('100.00', 1, 3, 2)).toBe('33.33')
    expect(scaleAmount('0.05', 1, 2, 2)).toBe('0.03')
    expect(scaleAmount('-0.05', 1, 2, 2)).toBe('-0.03')
    expect(scaleAmount('9007199254740993.00', 12, 1, 2)).toBe('108086391056891916.00')
    expect(scaleAmount('100', 1, 3, 0)).toBe('33')
  })

  test('a percentage has one decimal, a sign, and is missing without a whole', () => {
    expect(percentText('1', '3')).toBe('33.3')
    expect(percentText('-1.00', '8.00')).toBe('-12.5')
    expect(percentText('5', '0.00')).toBeNull()
  })

  test('reads what somebody typed', () => {
    expect(readAmount(' 1234,5 ', 'CAD')).toBe('1234.5')
    for (const wrong of ['', '1.005', '-5', 'ten', '1e3', '1,234.50']) expect(readAmount(wrong, 'CAD'), wrong).toBeNull()
    expect(readAmount('-5', 'CAD', { signed: true })).toBe('-5')
    expect(readAmount('1.5', 'JPY')).toBeNull()
  })
})

describe('budget figures', () => {
  const monthly = { budget: '600', period: 'monthly', currency: 'CAD' } as const
  const yearly = { budget: '1200.00', period: 'yearly', currency: 'CAD' } as const

  test('a monthly budget counts for its month and accrues by day', () => {
    expect(budgetPeriod('monthly', '2030-06-15')).toEqual({ from: '2030-06-01', to: '2030-07-01' })
    expect(budgetFigures(monthly, '400.00', '2030-06-15')).toEqual({
      accrued: '300.00',
      budgetToDate: '600.00',
      used: '400.00',
      remaining: '200.00',
    })
    expect(budgetFigures(monthly, '0', '2030-06-30').accrued).toBe('600.00')
    // Nothing used, or an amount as it was typed: with the decimals of the currency, like the other figures.
    expect(budgetFigures(monthly, '0', '2030-06-30')).toMatchObject({ used: '0.00', remaining: '600.00' })
    expect(budgetFigures(monthly, '4.2', '2030-06-30')).toMatchObject({ used: '4.20', remaining: '595.80' })
  })

  test('a yearly budget counts for the months so far, this one included', () => {
    expect(budgetPeriod('yearly', '2030-06-15')).toEqual({ from: '2030-01-01', to: '2030-07-01' })
    // Day 166 of 365.
    expect(budgetFigures(yearly, '700.00', '2030-06-15')).toEqual({
      accrued: '545.75',
      budgetToDate: '600.00',
      used: '700.00',
      remaining: '-100.00',
    })
    const lastDay = budgetFigures(yearly, '0', '2030-12-31')
    expect([lastDay.accrued, lastDay.budgetToDate]).toEqual(['1200.00', '1200.00'])
    // 2028 is a leap year.
    expect(budgetFigures(yearly, '0', '2028-12-30').accrued).toBe('1196.72')
  })
})

describe('by month', () => {
  const lines = [
    line('Rent', 'spending', { '2030-01': '-1000.00', '2030-02': '-1000.00', '2030-04': '-1100.00' }),
    line('Salary', 'income', { '2030-01': '3000.00', '2030-02': '3000.00', '2030-03': '3000.00', '2030-04': '3000.10' }),
  ]
  const input = { year: 2030, thisMonth: '2030-04', firstMonth: '2029-01', decimals: 2, lines, cashBefore: '500.00' }

  test('has quarters, year to date, average and running cash, and nothing for months to come', () => {
    const report = monthlyReport(input)
    expect(report.lines.map(({ id }) => id)).toEqual(['Salary', 'Rent'])
    const rent = report.lines[1]!
    expect(rent.months).toEqual(['-1000.00', '-1000.00', '0', '-1100.00', ...Array<null>(8).fill(null)])
    expect(rent.quarters).toEqual(['-2000.00', '-1100.00', null, null])
    expect([rent.yearToDate, rent.average]).toEqual(['-3100.00', '-775.00'])
    expect(report.averageOver).toBe(4)
    expect(report.net.months.slice(0, 5)).toEqual(['2000.00', '2000.00', '3000.00', '1900.10', null])
    expect(report.cash).toEqual({
      before: '500.00',
      months: ['2500.00', '4500.00', '7500.00', '9400.10', ...Array<null>(8).fill(null)],
      quarters: ['7500.00', '9400.10', null, null],
      now: '9400.10',
    })
  })

  test('averages only over months since the first transaction, and a past year over all twelve', () => {
    expect(monthlyReport({ ...input, firstMonth: '2030-03' }).averageOver).toBe(2)
    expect(monthlyReport({ ...input, thisMonth: '2031-02' }).averageOver).toBe(12)
    expect(monthlyReport({ ...input, firstMonth: null, lines: [] })).toMatchObject({ averageOver: 0, net: { average: '0' } })
  })
})

describe('forecast', () => {
  const base = { thisMonth: '2030-10', decimals: 2, budgets: {}, cashNow: '1000.00' }

  test('adds the average of the complete months for what is left of the year', () => {
    const report = forecastReport({
      ...base,
      firstMonth: '2030-08',
      budgets: { Food: '1000.00' },
      lines: [
        line('Food', 'spending', { '2030-08': '-100.00', '2030-09': '-200.00', '2030-10': '-40.00' }),
        line('Salary', 'income', { '2030-08': '1000.00', '2030-09': '1000.00', '2030-10': '1500.00' }),
      ],
    })
    expect(report.basedOn).toBe(2)
    // On average 150.00 a month: 110.00 more this month, and twice 150.00.
    expect(report.lines[1]).toMatchObject({ soFar: '340.00', rest: '410.00', forecast: '750.00', overBudget: '-250.00' })
    // This month already has more than the average, so nothing more is expected for it.
    expect(report.lines[0]).toMatchObject({ soFar: '3500.00', rest: '2000.00', forecast: '5500.00', budget: null })
    expect(report.net).toEqual({ soFar: '3160.00', rest: '1590.00', forecast: '4750.00' })
    expect(report.cashAtYearEnd).toBe('2590.00')
  })

  test('goes by no more than twelve months, and by none without a complete one', () => {
    const lines = [line('Tax', 'spending', { '2029-09': '-999.00', '2029-10': '-120.00' })]
    const report = forecastReport({ ...base, firstMonth: '2020-01', lines })
    expect(report.basedOn).toBe(12)
    expect(report.lines[0]).toMatchObject({ soFar: '0', rest: '30.00' })
    const fresh = forecastReport({ ...base, firstMonth: '2030-10', lines: [line('Tax', 'spending', { '2030-10': '-5.00' })] })
    expect(fresh).toMatchObject({ basedOn: 0, spending: { soFar: '5.00', forecast: '5.00' }, cashAtYearEnd: '1000.00' })
  })
})

test('year on year compares costs and income, each with its change', () => {
  const report = yearsReport({
    year: 2030,
    until: '2030-06-15',
    untilBefore: '2029-06-15',
    lines: [
      { ...line('Rent', 'spending', {}), wholeBefore: '-1200.00', before: '-600.00', now: '-750.00' },
      { ...line('Salary', 'income', {}), wholeBefore: '0', before: '0', now: '1000.00' },
    ],
  })
  expect(report.spending).toEqual({
    wholeBefore: '1200.00',
    before: '600.00',
    now: '750.00',
    change: '150.00',
    changePercent: '25.0',
  })
  expect(report.lines[0]).toMatchObject({ id: 'Salary', change: '1000.00', changePercent: null })
  // From 600.00 lost to 250.00 kept.
  expect(report.net).toMatchObject({ before: '-600.00', now: '250.00', change: '850.00', changePercent: '141.7' })
})

test('cost ratios are shares of spending and of income, the largest category first', () => {
  const cost = (id: string, category: string, amount: string) => ({ ...line(id, 'spending', {}), category, amount })
  const report = ratiosReport({
    year: 2030,
    until: '2030-06-15',
    lines: [
      cost('Bus', 'Travel', '-50.00'),
      cost('Bread', 'Food', '-50.00'),
      cost('Dinner', 'Food', '-100.00'),
      { ...line('Salary', 'income', {}), amount: '800.00' },
    ],
  })
  expect(report.lines.map(({ id }) => id)).toEqual(['Dinner', 'Bread', 'Bus'])
  expect(report.lines[0]).toMatchObject({ amount: '100.00', ofSpending: '50.0', ofIncome: '12.5' })
  expect(report.categories.Food).toEqual({ amount: '150.00', ofSpending: '75.0', ofIncome: '18.8' })
  expect(report.saved).toMatchObject({ amount: '600.00', ofIncome: '75.0' })
  expect(ratiosReport({ year: 2030, until: '', lines: [cost('Bus', 'Travel', '-50.00')] }).spending).toEqual({
    amount: '50.00',
    ofSpending: '100.0',
    ofIncome: null,
  })
})

describe('three month trend', () => {
  const report = (sums: Record<string, string>, firstMonth = '2029-01') =>
    trendReport({ thisMonth: '2030-07', firstMonth, decimals: 2, lines: [line('Food', 'spending', sums)] })
  const before = { '2030-01': '-100.00', '2030-02': '-100.00', '2030-03': '-100.00' }

  test('leaves out this month and compares with the three months before', () => {
    const { months, lines } = report({ ...before, '2030-04': '-120.00', '2030-06': '-240.00', '2030-07': '-999.00' })
    expect(months).toEqual(['2030-04', '2030-05', '2030-06'])
    expect(lines[0]).toMatchObject({
      months: ['120.00', '0', '240.00'],
      average: '120.00',
      averageBefore: '100.00',
      change: '20.00',
      changePercent: '20.0',
      direction: 'up',
    })
  })

  test.each([
    ['-314.99', 'steady'],
    ['-315.00', 'up'],
    ['-285.01', 'steady'],
    ['-285.00', 'down'],
    ['-300.00', 'steady'],
  ])('%s after 300.00 is %s', (sum, direction) => {
    expect(report({ ...before, '2030-05': sum }).lines[0]!.direction).toBe(direction)
  })

  test('says nothing without data that is old enough, and up from nothing', () => {
    expect(report({ '2030-05': '-9.00' }, '2030-02').lines[0]).toMatchObject({ averageBefore: null, direction: null })
    expect(report({ '2030-05': '-9.00' }).lines[0]).toMatchObject({ direction: 'up', changePercent: null })
  })
})

describe('transfers', () => {
  const lines = [line('Food', 'spending', { '2030-05': '-10.00' })]
  // Across the end of a month: on the way at the end of May.
  const transfers = { '2030-05': '-100.00', '2030-06': '100.00' }
  const monthly = { year: 2030, thisMonth: '2030-06', firstMonth: '2030-05', decimals: 2, lines, cashBefore: '500.00' }

  test('change the running cash of a month, and no sum of income or spending', () => {
    const report = monthlyReport({ ...monthly, transfers })
    expect([report.spending.yearToDate, report.net.yearToDate]).toEqual(['-10.00', '-10.00'])
    expect(report.transfers!.months.slice(4, 6)).toEqual(['-100.00', '100.00'])
    expect(report.cash.months.slice(4, 7)).toEqual(['390.00', '490.00', null])
    expect('transfers' in monthlyReport({ ...monthly, transfers: {} })).toBe(false)
  })

  test('that keep coming are still expected, and count for the cash at the end of the year', () => {
    const report = forecastReport({
      thisMonth: '2030-10',
      firstMonth: '2030-08',
      decimals: 2,
      budgets: {},
      cashNow: '1000.00',
      lines: [],
      transfers: { '2030-08': '300.00', '2030-09': '300.00', '2030-10': '100.00' },
    })
    // 200.00 more this month, and 300.00 in each of the two after it.
    expect([report.transfersRest, report.cashAtYearEnd, report.net.rest]).toEqual(['800.00', '1800.00', '0'])
  })

  test.each([
    // [last month, this month so far, still expected this month]
    ['-100.00', '40.00', '-100.00'],
    ['100.00', '-40.00', '100.00'],
    ['-100.00', '-40.00', '-60.00'],
    ['-100.00', '-140.00', '0'],
    ['0', '40.00', '0'],
  ])('after %s last month and %s so far, no more than the average is still expected', (before, soFar, expected) => {
    const report = forecastReport({
      thisMonth: '2030-12',
      firstMonth: '2030-11',
      decimals: 2,
      budgets: {},
      cashNow: '1000.00',
      lines: [],
      transfers: { '2030-11': before, '2030-12': soFar },
    })
    expect(Number(report.transfersRest)).toBe(Number(expected))
  })
})
