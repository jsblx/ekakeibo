import { describe, expect, test } from 'vitest'
import { forecastRows, ratiosRows, trendRows, yearsRows, type ReportGroup, type Text } from '../../app/components/reportRows.ts'
import { today } from '../../app/data/dates.ts'
import { forecastReport, ratiosReport, trendReport, yearsReport, type MonthSums } from '../../app/data/reports.ts'

/** A line with these sums by month. */
function line(
  item: string,
  sums: Record<string, string> = {},
  { kind = 'spending', ownerName = null }: { kind?: 'income' | 'spending'; ownerName?: string | null } = {},
): MonthSums {
  return { id: `${item}-${ownerName}`, item, category: 'Home', kind, ownerName, sums }
}

/** Amounts stand in brackets, with a sign where the list shows one. */
const words = (text: Text) =>
  text.map((part) => (typeof part === 'string' ? part : `[${part.signed ? '±' : ''}${part.amount}]`)).join('')

/** Each row as one line: name, the line under it, the answer. */
const read = (groups: ReportGroup[]) =>
  groups.map(({ label, rows }) => [
    label,
    ...rows.map(({ name, note, value, unit, tone }) =>
      [name, words(note), `${words([value])}${unit ? ` ${unit}` : ''}`, ...(tone ? [tone] : [])].join(' | '),
    ),
  ])

const facts = (groups: ReportGroup[], name: string) =>
  groups
    .flatMap((group) => group.rows)
    .find((row) => row.name === name)!
    .facts.map(([term, lines]) => `${term}: ${lines.map(words).join(' / ')}`)

describe('forecast', () => {
  /** With the year all but over, the forecast of a line is what it has so far. */
  const forecast = (lines: MonthSums[], budgets: Record<string, string> = {}) =>
    forecastReport({ thisMonth: '2030-12', firstMonth: '2030-01', decimals: 2, lines, budgets, cashNow: '0' })
  const spent = (item: string, amount: string, ownerName: string | null = null) =>
    line(item, { '2030-12': `-${amount}` }, { ownerName })

  test('over budget first, then the closest to it, used exactly last', () => {
    const report = forecast(
      [spent('Rent', '100.00'), spent('Groceries', '80.00'), spent('Hobbies', '95.00'), spent('Coffee', '110.00'), spent('Dining', '150.00')],
      { 'Rent-null': '100.00', 'Groceries-null': '100.00', 'Hobbies-null': '100.00', 'Coffee-null': '100.00', 'Dining-null': '100.00' },
    )
    expect(read(forecastRows(report))).toEqual([
      [
        'Against the year’s budget',
        'Dining | [-150.00] for the year | [50.00] over budget | over',
        'Coffee | [-110.00] for the year | [10.00] over budget | over',
        'Hobbies | [-95.00] for the year | [5.00] below',
        'Groceries | [-80.00] for the year | [20.00] below',
        'Rent | [-100.00] for the year | [0.00] below | done',
      ],
    ])
    expect(facts(forecastRows(report), 'Rent')).toEqual([
      'So far: [-100.00]',
      'Still expected: [0.00]',
      'Budget: [100.00]',
      'Category: Home',
    ])
  })

  test('without a budget, and income above and below its target', () => {
    const income = (item: string, amount: string) => line(item, { '2030-12': amount }, { kind: 'income' })
    const report = forecast([spent('Fuel', '40.00'), spent('Gifts', '60.00'), income('Salary', '900.00'), income('Interest', '5.00'), income('Sales', '7.00')], {
      'Salary-null': '800.00',
      'Interest-null': '20.00',
    })
    expect(read(forecastRows(report))).toEqual([
      ['Without a budget', 'Gifts | No budget | [-60.00] for the year', 'Fuel | No budget | [-40.00] for the year'],
      [
        'Income',
        'Salary | [900.00] for the year | [100.00] above plan',
        'Sales | No budget | [7.00] for the year',
        'Interest | [5.00] for the year | [15.00] below plan',
      ],
    ])
    expect(facts(forecastRows(report), 'Fuel')).toEqual(['So far: [-40.00]', 'Still expected: [0.00]', 'Category: Home'])
  })

  test('items with the same name say whose they are', () => {
    const report = forecast([spent('Rent', '10.00'), spent('Rent', '20.00', 'Sam')])
    expect(forecastRows(report)[0]!.rows.map((row) => row.name)).toEqual(['Rent (Sam)', 'Rent'])
  })

  test('an empty report has no rows', () => {
    expect(forecastRows(forecast([]))).toEqual([])
  })
})

describe('year on year', () => {
  type Amounts = [wholeBefore: string, before: string, now: string]
  const spent = (item: string, [wholeBefore, before, now]: Amounts, ownerName: string | null = null) => ({
    ...line(item, {}, { ownerName }),
    wholeBefore: `-${wholeBefore}`,
    before: `-${before}`,
    now: `-${now}`,
  })
  const earned = (item: string, [wholeBefore, before, now]: Amounts) => ({
    ...line(item, {}, { kind: 'income' }),
    wholeBefore,
    before,
    now,
  })
  const report = (
    lines: Parameters<typeof yearsReport>[0]['lines'],
    { year = 2020, firstMonth }: { year?: number; firstMonth?: string } = {},
  ) => ({
    ...yearsReport({ year, until: `${year}-06-15`, untilBefore: `${year - 1}-06-15`, lines }),
    currency: 'CAD',
    firstMonth: firstMonth ?? `${year - 1}-01`,
  })

  test('the largest change first, up or down, with income after', () => {
    const made = report([
      spent('Streaming', ['200.00', '100.00', '118.00']),
      spent('Dining', ['900.00', '500.00', '259.10']),
      spent('Fuel', ['600.00', '300.00', '688.00']),
      spent('Rent', ['1200.00', '600.00', '600.00']),
      spent('Gifts', ['0.00', '0.00', '40.00']),
      earned('Salary', ['2000.00', '1000.00', '1100.00']),
    ])
    expect(read(yearsRows(made))).toEqual([
      [
        'Largest changes',
        'Fuel | [-688.00] in 2020 | [±388.00] +129.3%',
        'Dining | [-259.10] in 2020 | [±-240.90] -48.2%',
        'Gifts | [-40.00] in 2020 | [±40.00] nothing before',
        'Streaming | [-118.00] in 2020 | [±18.00] +18.0%',
        'Rent | [-600.00] in 2020 | [±0.00] no change',
      ],
      ['Income', 'Salary | [1100.00] in 2020 | [±100.00] +10.0%'],
    ])
    expect(facts(yearsRows(made), 'Fuel')).toEqual([
      '2019 to the same day: [-300.00]',
      'All of 2019: [-600.00]',
      'Category: Home',
    ])
  })

  test('the year that is not over says "this year"', () => {
    const year = Number(today().slice(0, 4))
    const rows = yearsRows(report([spent('Fuel', ['1.00', '1.00', '2.00'])], { year }))
    expect(words(rows[0]!.rows[0]!.note)).toBe('[-2.00] this year')
  })

  test('with nothing in the year before, what there is now', () => {
    const made = report([spent('Fuel', ['0', '0', '40.00']), spent('Rent', ['0', '0', '90.00'])], {
      firstMonth: '2020-01',
    })
    expect(read(yearsRows(made))).toEqual([
      ['Spending', 'Rent | Nothing in 2019 to compare with | [-90.00]', 'Fuel | Nothing in 2019 to compare with | [-40.00]'],
    ])
  })

  test('items with the same name, and an empty report', () => {
    const made = report([spent('Rent', ['1.00', '1.00', '2.00']), spent('Rent', ['1.00', '1.00', '5.00'], 'Sam')])
    expect(yearsRows(made)[0]!.rows.map((row) => row.name)).toEqual(['Rent (Sam)', 'Rent'])
    expect(yearsRows(report([]))).toEqual([])
  })
})

describe('cost ratios', () => {
  const spent = (item: string, category: string, amount: string, ownerName: string | null = null) => ({
    ...line(item, {}, { ownerName }),
    category,
    // Money going out is below zero; a refund above it.
    amount: amount.startsWith('+') ? amount.slice(1) : `-${amount}`,
  })
  const earned = (amount: string) => ({ ...line('Salary', {}, { kind: 'income' }), amount })
  const rows = (lines: Parameters<typeof ratiosReport>[0]['lines']) =>
    ratiosRows(ratiosReport({ year: 2020, until: '2020-12-31', lines }))

  test('one row for each category, the largest first, with its items on a tap', () => {
    const made = rows([
      spent('Fuel', 'Transport', '100.00'),
      spent('Rent', 'Housing', '600.00'),
      spent('Rent', 'Housing', '300.00', 'Sam'),
      earned('2000.00'),
    ])
    expect(read(made)).toEqual([
      ['Share of spending', 'Housing | 45.0% of income | 90.0%', 'Transport | 5.0% of income | 10.0%'],
    ])
    expect(made[0]!.rows.map((row) => row.share)).toEqual([90, 10])
    expect(facts(made, 'Housing')).toEqual([
      'Cost in 2020: [-900.00]',
      'Rent: [-600.00] / 60.0% of spending / 30.0% of income',
      'Rent (Sam): [-300.00] / 30.0% of spending / 15.0% of income',
    ])
  })

  test('without income there is no share of it', () => {
    expect(read(rows([spent('Fuel', 'Transport', '100.00')]))).toEqual([
      ['Share of spending', 'Transport | No income | 100.0%'],
    ])
  })

  test('refunds that make a share negative keep their sign and draw no line', () => {
    const made = rows([spent('Fuel', 'Transport', '+20.00'), spent('Rent', 'Housing', '120.00'), earned('200.00')])
    expect(read(made)).toEqual([
      ['Share of spending', 'Housing | 60.0% of income | 120.0%', 'Transport | -10.0% of income | -20.0%'],
    ])
    expect(made[0]!.rows.map((row) => row.share)).toEqual([100, 0])
  })

  test('with no spending the cost is the answer, and an empty report has no rows', () => {
    expect(read(rows([spent('Fuel', 'Transport', '+20.00'), earned('200.00')]))).toEqual([
      ['Share of spending', 'Transport | -10.0% of income | [20.00] cost'],
    ])
    expect(rows([earned('200.00')])).toEqual([])
    expect(rows([])).toEqual([])
  })
})

describe('three-month trend', () => {
  const report = (lines: MonthSums[], firstMonth = '2029-01') =>
    trendReport({ thisMonth: '2030-07', firstMonth, decimals: 2, lines })
  /** The same in each of the three months before, and in each of the last three. */
  const spent = (item: string, before: string, now: string, ownerName: string | null = null) =>
    line(
      item,
      Object.fromEntries(
        ['01', '02', '03', '04', '05', '06'].map((month, i) => [`2030-${month}`, `-${i < 3 ? before : now}`]),
      ),
      { ownerName },
    )

  test('from the largest rise to the largest fall, with income after', () => {
    const salary = line('Salary', { '2030-01': '10.00', '2030-04': '10.00' }, { kind: 'income' })
    const made = trendRows(
      report([
        spent('Dining', '100.00', '92.00'),
        spent('Groceries', '100.00', '101.00'),
        spent('Fuel', '100.00', '112.00'),
        spent('Rent', '100.00', '50.00'),
        spent('Coffee', '100.00', '150.00'),
        spent('Gifts', '0.00', '5.00'),
        salary,
      ]),
    )
    expect(read(made)).toEqual([
      [
        'By item',
        'Gifts | [-5.00] a month | ↑ up',
        'Coffee | [-150.00] a month | ↑ 50.0%',
        'Fuel | [-112.00] a month | ↑ 12.0%',
        'Groceries | [-101.00] a month | → steady',
        'Dining | [-92.00] a month | ↓ 8.0%',
        'Rent | [-50.00] a month | ↓ 50.0%',
      ],
      ['Income', 'Salary | [3.33] a month | → steady'],
    ])
    expect(facts(made, 'Fuel')).toEqual([
      'April 2030: [-112.00]',
      'May 2030: [-112.00]',
      'June 2030: [-112.00]',
      'Category: Home',
    ])
  })

  test('with nothing older there is only what is spent', () => {
    const made = trendRows(report([spent('Fuel', '0.00', '30.00'), spent('Rent', '0.00', '90.00')], '2030-04'))
    expect(read(made)).toEqual([
      ['By item', 'Rent | Nothing older to compare with | [-90.00] a month', 'Fuel | Nothing older to compare with | [-30.00] a month'],
    ])
  })

  test('items with the same name, and an empty report', () => {
    const made = trendRows(report([spent('Rent', '1.00', '1.00'), spent('Rent', '2.00', '2.00', 'Sam')]))
    expect(made[0]!.rows.map((row) => row.name)).toEqual(['Rent (Sam)', 'Rent'])
    expect(trendRows(report([]))).toEqual([])
  })
})
