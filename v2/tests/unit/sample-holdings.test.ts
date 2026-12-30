import { expect, test } from 'vitest'
import { addAmounts, signOf, subtract } from '../../app/data/money.ts'
import { createSampleSource } from '../../app/data/sample/source.ts'

// A fixed day, so that the made-up data is the same in every run.
const TODAY = '2030-06-15'
const source = () => createSampleSource({ today: TODAY })

test('the sample net worth is summed for each currency apart: accounts + owned - owed', async () => {
  const data = source()
  const { holdings, currencies } = await data.getNetWorth()
  const summary = await data.getAccountSummary({ month: TODAY.slice(0, 7) })
  expect(new Set(holdings.map((holding) => holding.kind)).size).toBe(4)
  expect(currencies.map((one) => one.currency)).toEqual(expect.arrayContaining(['CAD', 'PHP']))
  for (const one of currencies) {
    const sumOf = (...kinds: string[]) =>
      addAmounts(
        '0.00',
        ...holdings.filter((h) => h.currency === one.currency && kinds.includes(h.kind)).map((h) => h.value),
      )
    expect(one.accounts).toBe(summary.currencies.find((c) => c.currency === one.currency)?.balance ?? '0.00')
    expect(one.owned).toBe(sumOf('investment', 'asset'))
    expect(one.owed).toBe(sumOf('loan', 'liability'))
    expect(one.net).toBe(subtract(addAmounts(one.accounts, one.owned), one.owed))
  }
  for (const holding of holdings) {
    expect(signOf(holding.value)).toBe(1)
    expect(holding.history.length).toBeGreaterThanOrEqual(3)
    expect(holding.history.at(-1)).toEqual({ date: holding.asOf, value: holding.value })
    expect(holding.history.map((entry) => entry.date)).toEqual(holding.history.map((entry) => entry.date).sort())
  }
})

test('a saved value is added to the history and the sums, and a holding can be added and deleted', async () => {
  const data = source()
  const before = await data.getNetWorth()
  const car = before.holdings.find((holding) => holding.name === 'Car')!
  const cad = before.currencies.find((one) => one.currency === 'CAD')!

  await data.saveHolding({ ...car, name: 'Family car', value: '18000.00', asOf: TODAY })
  await data.saveHolding({ ...car, name: 'Family car', value: '18000.00', asOf: TODAY })
  const after = await data.getNetWorth()
  const saved = after.holdings.find((holding) => holding.id === car.id)!
  expect(saved).toMatchObject({ name: 'Family car', value: '18000.00', asOf: TODAY })
  // The second save changed nothing, so it added nothing.
  expect(saved.history).toEqual([...car.history, { date: TODAY, value: '18000.00' }])
  const change = subtract('18000.00', car.value)
  expect(after.currencies.find((one) => one.currency === 'CAD')!.net).toBe(addAmounts(cad.net, change))

  await data.saveHolding({ name: 'Credit line', kind: 'liability', currency: 'CAD', value: '250.00', asOf: TODAY })
  const added = await data.getNetWorth()
  const line = added.holdings.find((holding) => holding.name === 'Credit line')!
  expect(line.history).toEqual([{ date: TODAY, value: '250.00' }])
  expect(added.currencies.find((one) => one.currency === 'CAD')!.owed).toBe(addAmounts(cad.owed, '250.00'))

  await data.deleteHolding(line.id)
  expect((await data.getNetWorth()).holdings).toHaveLength(before.holdings.length)
})
