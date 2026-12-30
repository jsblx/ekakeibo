import { expect, test } from 'vitest'
import { XLSX_TYPE } from '../../app/data/export-file.ts'
import { SUGGESTIONS } from '../../app/data/sample/records.ts'
import { createSampleSource } from '../../app/data/sample/source.ts'

// A fixed day, so that the made-up data is the same in every run.
const TODAY = '2030-06-15'
const source = () => createSampleSource({ today: TODAY })

test('every sample category says how often it is used, and all transactions are counted', async () => {
  const data = source()
  const details = await data.listCategoryDetails()
  expect(details.length).toBeGreaterThan(10)
  for (const one of details) {
    // Those of the owner of the joint account have ids of their own.
    expect(one).toMatchObject(one.isMine ? { id: one.item, ownerId: 'me' } : { id: `robin:${one.item}`, ownerId: 'robin' })
    expect(one.code).toMatch(/^(In|Out)flow:/)
    expect(one.uses).toBeGreaterThan(0)
  }
  const { total } = await data.listTransactions({})
  const without = await data.listTransactions({ categoryIds: ['none'] })
  expect(without.total).toBe(2)
  expect(details.reduce((sum, one) => sum + one.uses!, 0)).toBe(total - without.total)
})

test('the sample rules name sample categories, with words of the sample descriptions', async () => {
  const data = source()
  const categories = new Map((await data.listCategories()).map((category) => [category.id, category]))
  const rules = await data.listCategoryRules()
  expect(rules.length).toBeGreaterThanOrEqual(5)
  expect(new Set(rules.map((rule) => rule.id)).size).toBe(rules.length)
  for (const rule of rules) {
    const { item, category } = categories.get(rule.categoryId)!
    expect(rule).toMatchObject({ item, category })
    const found = await data.listTransactions({ search: rule.words, categoryIds: [rule.categoryId] })
    expect(found.total, rule.words).toBeGreaterThan(0)
  }
})

test('as many rules are suggested as Home counts', async () => {
  const data = source()
  const suggested = await data.listRuleSuggestions()
  expect(suggested).toHaveLength(SUGGESTIONS.rules)
  expect(suggested).toHaveLength((await data.countSuggestions()).rules)
  const ids = (await data.listCategories()).map((category) => category.id)
  for (const one of suggested) {
    expect(one.words).toBeTruthy()
    expect(ids).toContain(one.categoryId)
    expect(one.count).toBeGreaterThan(1)
    expect(one.ruleId).toBeNull()
  }
})

test('the earlier imports are on sample accounts, in the past, newest first', async () => {
  const data = source()
  const names = (await data.listAccounts()).map((account) => account.name)
  const page = await data.listImports()
  expect(page.items.length).toBeGreaterThanOrEqual(3)
  expect(page).toMatchObject({ total: page.items.length, nextCursor: null })
  expect(new Set(page.items.map((one) => one.id)).size).toBe(page.items.length)
  for (const one of page.items) {
    expect(names).toContain(one.accountName)
    expect(one.fileName).toMatch(/\.csv$/)
    expect(new Date(one.savedAt).toISOString()).toBe(one.savedAt)
    expect(one.savedAt.slice(0, 10) <= TODAY).toBe(true)
    expect(one.transactions).toBeGreaterThan(0)
  }
  const saved = page.items.map((one) => one.savedAt)
  expect(saved).toEqual(saved.toSorted().reverse())
})

test('rows of a file that resemble nothing are new, with the category of the rule that fits', async () => {
  const rows = [
    // Amounts that no sample transaction has, on days long after the last one.
    { date: '2031-06-01', description: 'CORNER GROCERY #12', amount: '-420.10' },
    { date: '2031-06-02', description: 'Pay deposit', amount: '21.00' },
    { date: '2031-06-03', description: 'Made-up kiosk', amount: '-0.45' },
  ]
  expect(await source().reviewImport('chequing', rows)).toEqual([
    { duplicate: null, categoryId: 'Groceries', because: 'rule', merchant: 'corner grocery' },
    { duplicate: null, categoryId: 'Salary', because: 'rule', merchant: 'pay deposit' },
    { duplicate: null, categoryId: null, because: null, merchant: 'made up kiosk' },
  ])
})

test('undoing an import and other changes do nothing lasting', async () => {
  const data = source()
  const before = [await data.listCategoryDetails(), await data.listCategoryRules(), await data.listImports()]
  await data.change({ method: 'DELETE', path: 'imports/import1' }, {})
  await data.change({ method: 'DELETE', path: 'category-rules/rule1' }, {})
  await data.change({ method: 'PATCH', path: 'categories/Rent', body: { item: 'Lease' } }, {})
  expect([await data.listCategoryDetails(), await data.listCategoryRules(), await data.listImports()]).toEqual(before)
})

test('the exported file is a spreadsheet file, whatever the currency', async () => {
  for (const currency of ['CAD', 'PHP', 'USD'] as const) {
    const file = await source().exportFile(currency, TODAY)
    expect(file).toBeInstanceOf(Blob)
    expect(file.type).toBe(XLSX_TYPE)
  }
})
