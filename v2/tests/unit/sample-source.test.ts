import { describe, expect, test } from 'vitest'
import { addAmounts, negate, signOf, subtract, totalsByCurrency } from '../../app/data/money.ts'
import { createSampleSource, PAGE_SIZE } from '../../app/data/sample/source.ts'
import type { DataSource, Transaction, TransactionFilter } from '../../app/data/types.ts'

// A fixed day, so that the made-up data is the same in every run.
const TODAY = '2030-06-15'
const source = () => createSampleSource({ today: TODAY })

async function allTransactions(data: DataSource, filter: TransactionFilter = {}) {
  const found: Transaction[] = []
  let cursor: string | undefined
  do {
    const page = await data.listTransactions({ ...filter, cursor })
    expect(page.items.length).toBeLessThanOrEqual(PAGE_SIZE)
    found.push(...page.items)
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  return found
}

describe('transactions', () => {
  test('come in pages, newest first, each exactly once, none in the future', async () => {
    const data = source()
    const first = await data.listTransactions({})
    // An old note takes the place of one.
    expect(first.items.length + first.notes.length).toBe(PAGE_SIZE)
    const all = await allTransactions(data)
    expect(all).toHaveLength(first.total)
    expect(new Set(all.map((t) => t.id)).size).toBe(all.length)
    expect(all.map((t) => t.date)).toEqual(all.map((t) => t.date).sort().reverse())
    expect(all[0]!.date <= TODAY).toBe(true)
  })

  test('are summed over everything that matches, for each currency apart', async () => {
    const data = source()
    const { totals } = await data.listTransactions({})
    expect(totals.map((total) => total.currency)).toEqual(['CAD', 'PHP', 'USD'])
    expect(totals).toEqual(totalsByCurrency((await allTransactions(data)).map((t) => t.money)))
  })

  test('are filtered by description, account and category together', async () => {
    const data = source()
    const found = await allTransactions(data, { search: '  GROCER ', accountIds: ['chequing'], categoryIds: ['Groceries'] })
    expect(found.length).toBeGreaterThan(0)
    for (const t of found) {
      expect(t.description.toLowerCase()).toContain('grocer')
      expect(t).toMatchObject({ accountId: 'chequing', item: 'Groceries', money: { currency: 'CAD' } })
    }
  })

  test("are in their account's currency", async () => {
    const data = source()
    const currencyOf = new Map((await data.listAccounts()).map((a) => [a.id, a.currency]))
    for (const t of await allTransactions(data)) expect(t.money.currency).toBe(currencyOf.get(t.accountId))
  })
})

describe('the budget of each month', () => {
  test('is lower in the past, and stands against what Cash Flow has as spending', async () => {
    const data = source()
    const found = await data.listBudgetMonths({ from: '2028-06', until: '2030-06' })
    expect(found.map(({ currency }) => currency)).toEqual(['CAD', 'PHP', 'USD'])
    for (const { currency, months } of found) {
      expect(months).toHaveLength(25)
      expect(months[0]).toEqual({ month: '2028-06', spent: '0.00', budget: null })
      const { totals } = await data.getCashFlow({ month: '2030-05' })
      expect(months.at(-2)!.spent).toBe(negate(totals.find((total) => total.currency === currency)!.spending))
    }
    const budgetIn = (month: string) => found[0]!.months.find((one) => one.month === month)!.budget
    expect(['2028-07', '2029-10', '2030-01', '2030-06'].map(budgetIn)).toEqual(['3211.73', '3310.03', '3408.33', '3408.33'])
  })
})

describe('budgets and cash flow', () => {
  test('agree with the transactions of the month', async () => {
    const data = source()
    const spent = (await allTransactions(data, { categoryIds: ['Groceries'], accountIds: ['chequing'] }))
      .filter((t) => t.date.startsWith('2030-06'))
      .map((t) => t.money.amount)
    const sum = addAmounts('0.00', ...spent)

    const budget = (await data.listBudgets({})).lines.find((line) => line.id === 'CAD:Food:Groceries')!
    const flow = (await data.getCashFlow({ month: '2030-06' })).lines.find((line) => line.id === budget.id)!
    expect(flow.money).toEqual({ amount: sum, currency: 'CAD' })
    // The budget also counts the joint account, which Cash Flow has in a line of its owner.
    const theirs = (await data.getCashFlow({ month: '2030-06' })).lines.find((line) => line.id === 'robin:CAD:Food:Groceries')!
    expect(theirs).toMatchObject({ ownerName: 'Robin Sample', categoryId: 'robin:Groceries' })
    expect(signOf(theirs.money.amount)).toBe(-1)
    expect(budget.used).toBe(negate(addAmounts(sum, theirs.money.amount)))
  })

  test('give the part of a yearly budget up to this month', async () => {
    const { lines } = await source().listBudgets({ search: 'gifts' })
    // 700.00 for the year, in the sixth month.
    expect(lines).toEqual([expect.objectContaining({ period: 'yearly', budgetToDate: '350.00' })])
  })

  test('have one line for each item and currency', async () => {
    const data = source()
    for (const { lines } of [await data.listBudgets({}), await data.getCashFlow({ month: '2030-05' })]) {
      expect(new Set(lines.map((line) => line.id)).size).toBe(lines.length)
    }
  })

  test('cash flow has all income before all spending, each by category', async () => {
    const { lines } = await source().getCashFlow({ month: '2030-05' })
    const groups = lines.map(({ kind, category }) => `${kind} ${category}`)
    expect(groups).toEqual([...groups].sort())
    expect(new Set(lines.map((line) => line.kind))).toEqual(new Set(['income', 'spending']))
  })

  test('never add one currency to another', async () => {
    const data = source()
    const { totals, lines } = await data.listBudgets({ search: 'groceries' })
    expect(lines.map((line) => line.currency).sort()).toEqual(['CAD', 'PHP'])
    expect(totals.map((total) => total.currency)).toEqual(['CAD', 'PHP'])
    for (const total of totals) {
      expect(total.budgetToDate).toBe(lines.find((line) => line.currency === total.currency)!.budgetToDate)
    }

    const flow = await data.getCashFlow({ month: '2030-05' })
    for (const total of flow.totals) {
      const amounts = flow.lines.filter((l) => l.money.currency === total.currency).map((l) => l.money.amount)
      expect(total.net).toBe(addAmounts(...amounts))
      expect(addAmounts(total.income, total.spending)).toBe(total.net)
    }
    expect(flow.firstMonth).toBe('2028-07')
  })
})

describe('cash flow month by month', () => {
  test('has for each month the sums that Cash Flow has for it, under the same filter', async () => {
    const data = source()
    for (const categoryIds of [undefined, ['Groceries']]) {
      const months = await data.listCashFlowMonths({ from: '2030-01', until: '2030-12', categoryIds })
      // Nothing for the months that are still to come.
      expect([...new Set(months.map(({ month }) => month))]).toEqual(['2030-01', '2030-02', '2030-03', '2030-04', '2030-05', '2030-06'])
      const { totals } = await data.getCashFlow({ month: '2030-05', categoryIds, hideZero: true })
      expect(months.filter(({ month }) => month === '2030-05')).toEqual(totals.map((total) => ({ month: '2030-05', ...total })))
    }
  })

  test('each line counts its transactions, which the month filter finds', async () => {
    const data = source()
    const { lines } = await data.getCashFlow({ month: '2030-05', hideZero: true })
    for (const line of lines) {
      const found = await allTransactions(data, { categoryIds: [line.categoryId!], currency: line.money.currency, month: '2030-05' })
      expect(found).toHaveLength(line.count)
      expect(addAmounts(...found.map((t) => t.money.amount))).toBe(line.money.amount)
      expect(found.every((t) => t.date.startsWith('2030-05'))).toBe(true)
    }
  })
})

describe('what is in no account, and old notes', () => {
  test('entries come in pages, each once, with a sum for each currency', async () => {
    const data = source()
    const first = await data.listLooseEntries({})
    const second = await data.listLooseEntries({ cursor: first.nextCursor! })
    const all = [...first.items, ...second.items]
    expect(second.nextCursor).toBeNull()
    expect(new Set(all.map(({ id }) => id)).size).toBe(first.total)
    expect(first.totals).toEqual(totalsByCurrency(all.map(({ money }) => money)))
  })

  test('entries can be searched, also by their note, and filtered', async () => {
    const data = source()
    const all = await data.listLooseEntries({})
    const noted = await data.listLooseEntries({ search: 'end of the month' })
    expect(noted.total).toBeGreaterThan(0)
    expect(noted.items.every(({ note }) => note !== null)).toBe(true)
    const pesos = await data.listLooseEntries({ currency: 'PHP', month: '2030-06' })
    expect(pesos.total).toBeLessThan(all.total)
    expect(pesos.items.every(({ money, date }) => money.currency === 'PHP' && date.startsWith('2030-06'))).toBe(true)
  })

  test('an old note is among the transactions of its account once, and in no sum of them', async () => {
    const data = source()
    const search = 'whole family'
    const page = await data.listTransactions({ search })
    expect(page).toMatchObject({ items: [], total: 0, totals: [], noteCount: 1, notes: [{ accountId: 'wallet', date: TODAY }] })
    expect((await data.listTransactions({ search, accountIds: ['chequing'] })).notes).toEqual([])
    let cursor: string | undefined
    let seen = 0
    do {
      const next = await data.listTransactions({ cursor })
      seen += next.notes.length
      cursor = next.nextCursor ?? undefined
    } while (cursor)
    expect(seen).toBe(1)
  })
})

describe('the figures of accounts', () => {
  test('have the balance after the last transaction, and add up no currencies', async () => {
    const data = createSampleSource({ today: '2030-06-15' })
    const all = await allTransactions(data)
    const { balances, currencies } = await data.getAccountSummary({ month: '2030-06' })
    for (const { accountId, balance } of balances) {
      expect(balance).toBe(all.find((t) => t.accountId === accountId)!.balance)
    }
    expect(currencies.map((line) => line.currency)).toEqual(['CAD', 'PHP', 'USD'])
    for (const line of currencies) {
      const own = all.filter((t) => t.money.currency === line.currency && t.date.startsWith('2030-06'))
      expect(line.months).toHaveLength(6)
      expect(line.months.at(-1)).toBe(addAmounts('0.00', ...own.map((t) => t.money.amount)))
      expect(subtract(line.in, line.out)).toBe(line.months.at(-1))
    }

    // What was on them at the end of each month goes by the steps of `months`, and ends at the balance.
    for (const line of currencies) {
      let running = line.cash.before
      expect(line.cash.months).toEqual(line.months.map((change) => (running = addAmounts(running, change))))
      expect(running).toBe(line.balance)
      // As the forecast has it, which Home shows under it.
      const forecast = await data.getForecast(line.currency)
      expect([forecast.year, forecast.currency, forecast.cashNow]).toEqual([2030, line.currency, line.balance])
      expect(forecast.cashAtYearEnd).toBe(addAmounts(forecast.cashNow, forecast.net.rest))
    }
    expect(await data.countSuggestions()).toEqual({ pairs: 1, rules: 1 })

    const one = await data.getAccountSummary({ accountId: 'wallet', month: '2030-06' })
    expect(one.currencies.map((line) => [line.currency, line.balance])).toEqual([
      ['PHP', balances.find((b) => b.accountId === 'wallet')!.balance],
    ])
  })
})

describe('the account that is shared with the sample person', () => {
  const payment = { accountId: 'joint', date: '2030-06-14', description: 'Lamp oil', amount: '-40.00', categoryId: 'robin:Groceries' }
  const add = (data: DataSource, body: object) => data.change({ method: 'POST', path: 'transactions', body }, {})
  const groceries = async (data: DataSource) =>
    (await data.listBudgets({})).lines.find((line) => line.id === 'CAD:Food:Groceries')!

  test('belongs to somebody else, whose categories have ids of their own and the codes of the same items', async () => {
    const data = source()
    const shared = (await data.listAccounts()).filter((account) => !account.isMine)
    expect(shared).toEqual([
      { id: 'joint', name: 'Joint Household', currency: 'CAD', ownerId: 'robin', ownerName: 'Robin Sample', isMine: false },
    ])
    const categories = await data.listCategories()
    const theirs = categories.filter((category) => category.ownerId === 'robin')
    expect(theirs.map(({ id, isMine }) => [id, isMine])).toEqual([
      ['robin:Dining out', false],
      ['robin:Groceries', false],
      ['robin:Utilities', false],
    ])
    for (const { code, item } of theirs) {
      expect(categories.find((own) => own.isMine && own.item === item)!.code).toBe(code)
    }
    const rows = await allTransactions(data, { accountIds: ['joint'] })
    expect(rows.length).toBeGreaterThan(50)
    for (const row of rows) expect(row).toMatchObject({ isMine: false, categoryId: `robin:${row.item}` })
  })

  test('takes a transaction, which names who added it and counts in the budget of the same code', async () => {
    const data = source()
    const before = await groceries(data)
    const months = async () =>
      (await data.listBudgetMonths({ from: '2030-06', until: '2030-06' })).find((one) => one.currency === 'CAD')!.months[0]!.spent
    const spentBefore = await months()
    await add(data, { ...payment, note: 'For the porch' })

    const [added] = (await data.listTransactions({ accountIds: ['joint'], search: 'Lamp oil' })).items
    expect(added).toMatchObject({
      date: '2030-06-14',
      item: 'Groceries',
      categoryId: 'robin:Groceries',
      money: { amount: '-40.00', currency: 'CAD' },
      note: 'For the porch',
      addedBy: 'Sample Person',
      isMine: false,
    })
    expect(await data.getSharedPayment(added!.id)).toMatchObject({ addedBy: 'Sample Person', isMine: false })
    const after = await groceries(data)
    expect(after.used).toBe(addAmounts(before.used, '40.00'))
    expect(after.remaining).toBe(subtract(before.remaining, '40.00'))
    expect(await months()).toBe(addAmounts(spentBefore, '40.00'))
  })

  test('takes neither a split nor a category of the sample person', async () => {
    const data = source()
    const { total } = await data.listTransactions({})
    await expect(add(data, { ...payment, categoryId: null, parts: [{ amount: '-40.00', categoryId: null }] })).rejects.toMatchObject({ status: 403 })
    await expect(add(data, { ...payment, categoryId: 'Groceries' })).rejects.toMatchObject({ status: 403 })
    expect((await data.listTransactions({})).total).toBe(total)
    // Without a category it is taken.
    await add(data, { ...payment, categoryId: null })
    expect((await data.listTransactions({})).total).toBe(total + 1)
  })

  test('its rows cannot be edited, split or deleted, also not the one that the sample person added', async () => {
    const data = source()
    await add(data, payment)
    const rows = (await data.listTransactions({ accountIds: ['joint'] })).items
    const added = rows.find((row) => row.addedBy)!
    const other = rows.find((row) => !row.addedBy)!
    for (const { id } of [added, other]) {
      await expect(data.change({ method: 'PATCH', path: `transactions/${id}`, body: {} }, {})).rejects.toMatchObject({ status: 403 })
      await expect(data.change({ method: 'DELETE', path: `transactions/${id}`, body: {} }, {})).rejects.toMatchObject({ status: 403 })
    }
    expect((await data.listTransactions({ accountIds: ['joint'] })).items).toEqual(rows)
  })

  test('is offered neither for pairing a transfer nor as the account of the sample file', async () => {
    const data = source()
    const [own] = (await data.listTransactions({ accountIds: ['chequing'] })).items
    for (const side of await data.listTransferCandidates(own!.id, '')) expect(side.accountName).not.toBe('Joint Household')
    for (const pair of await data.listTransferSuggestions()) {
      expect([pair.out.accountName, pair.in.accountName]).not.toContain('Joint Household')
    }
    expect(data.sampleBankFile!().accountId).not.toBe('joint')
  })
})
