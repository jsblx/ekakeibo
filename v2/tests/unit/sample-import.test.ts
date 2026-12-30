import { expect, test } from 'vitest'
import { readBankFile } from '../../app/data/bank-files/read.ts'
import type { BankRow } from '../../app/data/import-types.ts'
import { SAMPLE_FILE_ACCOUNT, sampleBankFile } from '../../app/data/sample/imports.ts'
import { createSampleSource } from '../../app/data/sample/source.ts'

// A fixed day, so that the made-up data is the same in every run.
const TODAY = '2030-06-15'
const source = () => createSampleSource({ today: TODAY })
const file = sampleBankFile(TODAY)

function rowsOfFile() {
  const read = readBankFile(file.text, { currency: 'CAD' })
  if (read.status !== 'ready') throw new Error(read.status)
  expect(read.problems).toEqual([])
  return read.rows
}

const key = (row: BankRow) => `${row.date}|${row.description}|${row.amount}`

async function onAccount(data: ReturnType<typeof source>) {
  const found: BankRow[] = []
  let cursor: string | undefined
  do {
    const page = await data.listTransactions({ accountIds: [SAMPLE_FILE_ACCOUNT], cursor })
    found.push(...page.items.map((t) => ({ date: t.date, description: t.description, amount: t.money.amount })))
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  return found
}

const save = (data: ReturnType<typeof source>, id: string, rows: BankRow[]) =>
  data.change(
    {
      method: 'POST',
      path: 'imports',
      body: { id, accountId: SAMPLE_FILE_ACCOUNT, fileName: file.fileName, rows: rows.map((row) => ({ ...row, categoryId: null })) },
    },
    {},
  )

test('the made-up file is read as a bank file, with nothing after today', () => {
  const rows = rowsOfFile()
  const { exact, near, new: fresh, twice } = file.parts
  expect(rows).toHaveLength(exact + near + fresh + twice)
  expect(file.fileName).toMatch(/\.csv$/)
  expect(rows.every((row) => row.date <= TODAY)).toBe(true)
})

test('reviewing it flags the exact, the near and the in-file duplicates, and nothing else', async () => {
  const rows = rowsOfFile()
  const reviewed = await source().reviewImport(SAMPLE_FILE_ACCOUNT, rows)
  const flags = reviewed.map((row) => row.duplicate)
  const ofAccount = flags.filter((flag) => flag?.match.where === 'account')

  const exact = ofAccount.filter((flag) => flag!.kind === 'duplicate')
  expect(exact).toHaveLength(file.parts.exact)
  expect(exact.every((flag) => flag!.recommendation === 'skip')).toBe(true)

  const near = ofAccount.filter((flag) => flag!.kind === 'possible')
  expect(near).toHaveLength(file.parts.near)
  for (const flag of near) {
    expect(flag).toMatchObject({ signals: { date: 'close', amount: 'exact', description: 'close' }, recommendation: 'import' })
  }
  // Each one says which transaction it resembles.
  const index = flags.findIndex((flag) => flag?.kind === 'possible')
  expect(rows[index]!.description).toBe(`${flags[index]!.match.description} POS`)

  const inFile = flags.filter((flag) => flag?.match.where === 'file')
  expect(inFile).toHaveLength(file.parts.twice)
  expect(inFile[0]).toMatchObject({ kind: 'duplicate', recommendation: 'skip', match: { description: 'Parking meter' } })
  const first = rows.findIndex((row) => row.description === 'Parking meter')
  expect(inFile[0]!.match).toMatchObject({ index: first })
  expect(flags[first]).toBeNull()

  expect(flags.filter((flag) => flag === null)).toHaveLength(file.parts.new)
  // The sample category rules still apply.
  expect(reviewed.some((row) => row.because === 'rule')).toBe(true)
})

test('saving some rows adds exactly those, and a second review flags them', async () => {
  const data = source()
  const rows = rowsOfFile()
  const before = await onAccount(data)
  const reviewed = await data.reviewImport(SAMPLE_FILE_ACCOUNT, rows)
  // What nothing was found for.
  const kept = rows.filter((_, index) => !reviewed[index]!.duplicate)
  expect(kept).toHaveLength(file.parts.new)

  await save(data, 'first', kept)
  // Saving the same import again adds nothing.
  await save(data, 'first', kept)

  const after = await onAccount(data)
  expect(after).toHaveLength(before.length + kept.length)
  const had = new Set(before.map(key))
  expect(after.filter((row) => !had.has(key(row))).map(key).sort()).toEqual(kept.map(key).sort())

  const imports = await data.listImports()
  expect(imports.items[0]).toMatchObject({ id: 'first', fileName: file.fileName, accountName: 'Everyday Chequing', transactions: kept.length })
  expect(imports.total).toBe(imports.items.length)

  const again = await data.reviewImport(SAMPLE_FILE_ACCOUNT, rows)
  for (const [index, row] of rows.entries()) {
    if (kept.includes(row)) expect(again[index]!.duplicate).toMatchObject({ kind: 'duplicate', recommendation: 'skip', match: { where: 'account' } })
    else expect(again[index]!.duplicate).toEqual(reviewed[index]!.duplicate)
  }
})

test('after saving the whole file, importing it again flags every row as a duplicate', async () => {
  const data = source()
  const rows = rowsOfFile()
  await save(data, 'whole', rows)
  const again = await data.reviewImport(SAMPLE_FILE_ACCOUNT, rows)
  expect(again.every((row) => row.duplicate?.kind === 'duplicate' && row.duplicate.match.where === 'account')).toBe(true)
  // The balance of the newest transaction counts the added rows.
  const { balances } = await data.getAccountSummary({ month: TODAY.slice(0, 7) })
  const newest = (await data.listTransactions({ accountIds: [SAMPLE_FILE_ACCOUNT] })).items[0]!
  expect(newest.balance).toBe(balances.find((one) => one.accountId === SAMPLE_FILE_ACCOUNT)!.balance)
})
