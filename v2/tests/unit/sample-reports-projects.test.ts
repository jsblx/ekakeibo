import { describe, expect, test } from 'vitest'
import { addAmounts, negate, signOf } from '../../app/data/money.ts'
import { REPORTS } from '../../app/data/report-types.ts'
import { createSampleSource } from '../../app/data/sample/source.ts'

// A fixed day, so that the made-up data is the same in every run.
const TODAY = '2030-06-15'
const source = () => createSampleSource({ today: TODAY })
const asked = (currency: string, year = 2030) => ({ currency, year, today: TODAY })

describe('reports', () => {
  test('every one has rows, for each currency of the sample books', async () => {
    const data = source()
    for (const currency of ['CAD', 'PHP', 'USD']) {
      for (const name of REPORTS) {
        const report = await data.getReport(name, asked(currency))
        expect(report.lines.length, `${name} ${currency}`).toBeGreaterThan(0)
        expect(report).toMatchObject({ currency, firstMonth: '2028-07' })
      }
    }
  })

  test('the years with a year to choose have rows for the year before too', async () => {
    const data = source()
    for (const name of ['monthly', 'years', 'ratios'] as const) {
      const report = await data.getReport(name, asked('CAD', 2029))
      expect(report.year).toBe(2029)
      expect(report.lines.length).toBeGreaterThan(0)
    }
    expect((await data.getReport('years', asked('CAD', 2029))).until).toBe('2029-12-31')
  })

  test('by month agrees with Cash Flow and with the cash of the accounts', async () => {
    const data = source()
    const monthly = await data.getReport('monthly', asked('CAD'))
    const { totals } = await data.getCashFlow({ month: '2030-05' })
    const may = totals.find((total) => total.currency === 'CAD')!
    expect([monthly.income.months[4], monthly.spending.months[4], monthly.net.months[4]]).toEqual([may.income, may.spending, may.net])
    expect(monthly.net.months.slice(6)).toEqual(Array(6).fill(null))
    const { currencies } = await data.getAccountSummary({ month: '2030-06' })
    expect(monthly.cash.now).toBe(currencies.find((line) => line.currency === 'CAD')!.balance)
  })

  test('the forecast ends where the one of Home ends, and knows the budgets', async () => {
    const data = source()
    const [report, home] = [await data.getReport('forecast', asked('CAD')), await data.getForecast('CAD')]
    expect([report.cashNow, report.cashAtYearEnd, report.basedOn]).toEqual([home.cashNow, home.cashAtYearEnd, 12])
    expect(report.lines.find((line) => line.item === 'Rent')).toMatchObject({ budget: '19800.00', soFar: '9900.00' })
  })

  test('year on year, cost ratios and the trend say what the transactions say', async () => {
    const data = source()
    const spent = async (month: string) => {
      // Also what was paid from the joint account, in its owner's category of the same name.
      const { totals } = await data.listTransactions({ categoryIds: ['Groceries', 'robin:Groceries'], currency: 'CAD', month })
      return negate(totals[0]!.amount)
    }
    const months = ['2030-01', '2030-02', '2030-03', '2030-04', '2030-05', '2030-06']
    const soFar = addAmounts(...(await Promise.all(months.map(spent))))

    const years = await data.getReport('years', asked('CAD'))
    expect(years).toMatchObject({ until: TODAY, untilBefore: '2029-06-15' })
    const line = years.lines.find((one) => one.item === 'Groceries')!
    expect(line.now).toBe(soFar)
    expect(signOf(line.before)).toBe(1)
    expect(signOf(addAmounts(line.wholeBefore, negate(line.before)))).toBe(1)

    const ratios = await data.getReport('ratios', asked('CAD'))
    expect(ratios.lines.find((one) => one.item === 'Groceries')!.amount).toBe(soFar)
    expect(ratios.lines.every((one) => one.kind === 'spending')).toBe(true)
    expect(signOf(ratios.income)).toBe(1)

    const trend = await data.getReport('trend', asked('CAD'))
    expect(trend.months).toEqual(['2030-03', '2030-04', '2030-05'])
    expect(trend.lines.find((one) => one.item === 'Groceries')!.months).toEqual(await Promise.all(trend.months.map(spent)))
    expect(trend.spending.direction).not.toBeNull()
  })
})

describe('projects', () => {
  test('there are some, each with a page of entries that its totals add up', async () => {
    const data = source()
    const projects = await data.listProjects()
    expect(projects.length).toBeGreaterThanOrEqual(2)
    expect(new Set(projects.map(({ id }) => id)).size).toBe(projects.length)
    expect(projects.some(({ budget }) => budget === null)).toBe(true)
    for (const project of projects) {
      const all = []
      let cursor: string | undefined
      do {
        const page = await data.listProjectEntries(project.id, cursor)
        expect(page.items.length).toBeGreaterThan(0)
        expect(page.total).toBe(project.entries)
        all.push(...page.items)
        cursor = page.nextCursor ?? undefined
      } while (cursor)
      expect(all).toHaveLength(project.entries)
      expect(new Set(all.map(({ id }) => id)).size).toBe(all.length)
      expect(all.map(({ date }) => date)).toEqual(all.map(({ date }) => date).sort().reverse())
      const sum = (amounts: string[]) => addAmounts('0.00', ...amounts)
      expect(project).toMatchObject({
        paid: sum(all.filter((entry) => !entry.isOther).map((entry) => entry.amount)),
        paidOther: sum(all.filter((entry) => entry.isOther).map((entry) => entry.amount)),
        total: sum(all.map((entry) => entry.inMain)),
        totalOther: sum(all.map((entry) => entry.inOther)),
      })
      expect(signOf(project.total)).toBe(1)
      expect(all.some((entry) => entry.isOther) && all.some((entry) => !entry.isOther)).toBe(true)
      for (const entry of all) expect(entry.isOther ? entry.inOther : entry.inMain).toBe(entry.amount)
    }
  })

  test('one has more entries than a page holds', async () => {
    const data = source()
    const first = await data.listProjectEntries('family-house')
    expect(first.items).toHaveLength(100)
    expect(first.nextCursor).not.toBeNull()
  })

  test('every entry is a transaction of the sample books', async () => {
    const data = source()
    for (const project of await data.listProjects()) {
      const { items } = await data.listProjectEntries(project.id)
      const entry = items[0]!
      const found = await data.listTransactions({ search: entry.description, month: entry.date.slice(0, 7) })
      const same = found.items.find((t) => t.id === entry.id)!
      expect(same.money).toEqual({ amount: negate(entry.amount), currency: entry.isOther ? project.otherCurrency : project.currency })
      expect(same.date).toBe(entry.date)
    }
  })

  test('a project that is not there has no entries', async () => {
    expect(await source().listProjectEntries('none')).toEqual({ items: [], total: 0, nextCursor: null })
  })
})
