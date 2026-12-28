import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import { HEADLINES, shortHeadline, type Headline } from '../../app/components/ReportViews.tsx'
import { forecastReport, monthlyReport, ratiosReport, trendReport, yearsReport, type MonthSums } from '../../app/data/reports.ts'

beforeAll(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2030, 3, 17, 12))
})
afterAll(() => vi.useRealTimers())

const line = (kind: 'income' | 'spending', sums: Record<string, string>): MonthSums => ({
  id: kind,
  item: kind,
  category: kind,
  kind,
  ownerName: null,
  sums,
})

/** The same amount in each of these months. */
const each = (amount: string, ...months: string[]) => Object.fromEntries(months.map((month) => [month, amount]))
const monthsOf = (year: number, from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `${year}-${String(from + i).padStart(2, '0')}`)

/** Money in and out each month, from the start of 2029 to April 2030. */
const books = (income: string, spending: string) => {
  const months = [...monthsOf(2029, 1, 12), ...monthsOf(2030, 1, 4)]
  return [
    ...(income === '0' ? [] : [line('income', each(income, ...months))]),
    line('spending', each(`-${spending}`, ...months)),
  ]
}

const frame = (firstMonth: string | null = '2029-01') => ({ currency: 'CAD', firstMonth })
const common = { thisMonth: '2030-04', firstMonth: '2029-01', decimals: 2 }

const monthly = (lines: MonthSums[], year = 2030) => ({
  ...monthlyReport({ ...common, year, lines, cashBefore: '100.00' }),
  ...frame(),
})
const forecast = (lines: MonthSums[], cashNow = '1000.00', firstMonth: string | null = '2029-01') => ({
  ...forecastReport({ ...common, firstMonth, lines, budgets: {}, cashNow }),
  ...frame(firstMonth),
})
const years = (now: string, before: string, year: number, firstMonth: string) => ({
  ...yearsReport({
    year,
    until: year === 2030 ? '2030-04-17' : `${year}-12-31`,
    untilBefore: year === 2030 ? '2029-04-17' : `${year - 1}-12-31`,
    lines: [{ ...line('spending', {}), wholeBefore: `-${before}`, before: `-${before}`, now: `-${now}` }],
  }),
  ...frame(firstMonth),
})

const plain = (text: string) => text.replace(/\s/g, ' ')

const texts = ({ totals }: Headline) =>
  totals.map((total) => `${total.label}: ${'text' in total ? total.text : total.money.amount}`)

describe('by month', () => {
  test('a positive and a negative result of the current year', () => {
    const kept = HEADLINES.monthly(monthly(books('300.00', '100.00')))
    expect(kept).toMatchObject({ money: { amount: '800.00', currency: 'CAD' }, words: 'kept this year', about: 'Jan to Apr 17, 2030' })
    expect(texts(kept)).toEqual(['Income: 1200.00', 'Spending: -400.00', 'Cash before 2030: 100.00', 'Cash now: 900.00'])
    expect(plain(shortHeadline(kept))).toBe('CAD 800.00 kept this year')
    const short = HEADLINES.monthly(monthly(books('100.00', '300.00')))
    expect(short).toMatchObject({ money: { amount: '800.00' }, words: 'more out than in this year' })
  })

  test('a past year and no income', () => {
    const past = HEADLINES.monthly(monthly(books('0', '100.00'), 2029))
    expect(past).toMatchObject({ money: { amount: '1200.00' }, words: 'more out than in during 2029', about: 'Jan to Dec 31, 2029' })
    expect(texts(past)).toContain('Income: 0')
    expect(texts(past)[3]).toMatch(/^Cash after 2029: /)
  })
})

describe('forecast', () => {
  test('a positive and a negative result, with the months it goes by', () => {
    const up = HEADLINES.forecast(forecast(books('300.00', '100.00')))
    expect(up).toMatchObject({
      money: { amount: '2600.00' },
      words: 'at the end of 2030',
      about: 'If the rest of the year goes like the last 12 complete months',
    })
    expect(texts(up)).toEqual(['Income: 3600.00', 'Spending: 1200.00', 'Net: 2400.00', 'Cash now: 1000.00'])
    const down = HEADLINES.forecast(forecast(books('0', '300.00')))
    expect(down.money.amount).toBe('-1400.00')
    expect(plain(shortHeadline(down))).toBe('-CAD 1,400.00 at the end of 2030')
  })

  test('nothing older to go by', () => {
    const report = forecast(books('300.00', '100.00'), '1000.00', null)
    expect(HEADLINES.forecast(report).about).toBe('There is no complete month to go by yet, so nothing more is expected')
  })
})

describe('year on year', () => {
  const report = (now: string, before: string, { year = 2030, firstMonth = '2029-01' } = {}) =>
    HEADLINES.years(years(now, before, year, firstMonth))

  test('more and less spent, in the current and a past year', () => {
    const more = report('300.00', '100.00')
    expect(more.words).toBe('more spent than in 2029')
    expect(more.about).toBe('Jan to Apr 17, 2030, compared with Jan to Apr 17, 2029')
    expect(texts(more)).toContain('Spending in 2029: 100.00')
    const less = report('100.00', '300.00', { year: 2029, firstMonth: '2028-01' })
    expect(less.words).toBe('less spent than in 2028')
    expect(less.about).toBe('Jan to Dec 31, 2029, compared with Jan to Dec 31, 2028')
  })

  test('nothing older to compare with, and no income', () => {
    const first = report('300.00', '0', { firstMonth: '2030-02' })
    expect(first).toMatchObject({ words: 'spent this year', about: 'Jan to Apr 17, 2030. Nothing from 2029 to compare with' })
    expect(texts(first).map((text) => text.split(':')[0])).toEqual(['Income', 'Spending', 'Net'])
  })
})

describe('cost ratios', () => {
  const ratios = (income: string, spending: string, year = 2030) =>
    HEADLINES.ratios({
      ...ratiosReport({
        year,
        until: year === 2030 ? '2030-04-17' : `${year}-12-31`,
        lines: [
          ...(income === '0' ? [] : [{ ...line('income', {}), amount: income }]),
          { ...line('spending', {}), amount: `-${spending}` },
        ],
      }),
      ...frame(),
    })

  test('the share of income that was spent, below and above all of it', () => {
    const kept = ratios('1600', '400')
    expect(kept).toMatchObject({ shown: '25.0%', words: 'of income spent', about: 'Jan to Apr 17, 2030' })
    expect(texts(kept)).toEqual(['Income: 1600', 'Spending: 400', 'Kept: 1200', 'Kept of income: 75.0%'])
    expect(plain(shortHeadline(kept))).toBe('CAD 25.0% of income spent')
    const over = ratios('400', '600', 2029)
    expect(over).toMatchObject({ shown: '150.0%', about: 'Jan to Dec 31, 2029' })
    expect(texts(over)).toContain('More out than in: 200')
  })

  test('no income: the answer is what was spent', () => {
    const none = ratios('0', '400')
    expect(none.shown).toBeUndefined()
    expect(plain(shortHeadline(none))).toBe('CAD 400.00 spent this year, with no income')
    expect(texts(none).some((text) => text.includes('%'))).toBe(false)
  })
})

describe('three-month trend', () => {
  const trend = (lines: MonthSums[], firstMonth = '2029-01') =>
    HEADLINES.trend({ ...trendReport({ ...common, firstMonth, lines }), ...frame(firstMonth) })
  const spent = (before: string, now: string) => [
    line('spending', { ...each(`-${before}`, '2029-10', '2029-11', '2029-12'), ...each(`-${now}`, '2030-01', '2030-02', '2030-03') }),
  ]

  test('up and down, against the three months before, also across the new year', () => {
    const up = trend(spent('100.00', '150.00'))
    expect(up).toMatchObject({ money: { amount: '150.00' }, words: 'spent a month', about: 'Jan to Mar, against Oct to Dec: up 50.0%' })
    expect(trend(spent('200.00', '150.00')).about).toBe('Jan to Mar, against Oct to Dec: down 25.0%')
    expect(trend(spent('150.00', '150.00')).about).toBe('Jan to Mar, against Oct to Dec: steady')
  })

  test('nothing older to compare with, and no income', () => {
    const first = trend(spent('0', '150.00'), '2030-01')
    expect(first.about).toBe('Jan to Mar. Nothing older to compare with')
    expect(texts(first)).toContain('Income a month: 0.00')
    expect(texts(first)).toContain('Spending, trend: Nothing to compare')
  })
})
