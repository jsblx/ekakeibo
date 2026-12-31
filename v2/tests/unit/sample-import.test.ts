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

const save = (data: ReturnType<typeof source>, id: string, rows: (BankRow & { mergeInto?: string })[]) =>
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
  const { exact, near, new: fresh, twice, notes } = file.parts
  expect(rows).toHaveLength(exact + near + fresh + twice + notes)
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

/** The rows of the made-up file that a note placeholder waits for, with what the detection says and the note's parts. */
async function noteRows(data: ReturnType<typeof source>) {
  const rows = rowsOfFile()
  const reviewed = await data.reviewImport(SAMPLE_FILE_ACCOUNT, rows)
  const open = (await data.listTransactions({ accountIds: [SAMPLE_FILE_ACCOUNT], notes: 'open' })).items
  return rows.flatMap((row, index) => {
    const flag = reviewed[index]!.duplicate
    if (flag?.kind !== 'note' || flag.match.where !== 'account') return []
    const id = flag.match.id!
    const splitId = open.find((t) => t.id === id)!.splitId
    return [{ row, flag, id, parts: open.filter((t) => t.splitId === splitId) }]
  })
}

const allOnAccount = async (data: ReturnType<typeof source>) => {
  const { total } = await data.listTransactions({ accountIds: [SAMPLE_FILE_ACCOUNT] })
  const { items } = await data.listTransactions({ accountIds: [SAMPLE_FILE_ACCOUNT], search: '#' })
  return { total, bank: items }
}

test('the made-up file has a row for each of two notes, flagged to merge, one with another amount', async () => {
  const found = await noteRows(source())
  expect(found).toHaveLength(file.parts.notes)
  const [same, other] = found
  expect(same!.flag).toMatchObject({
    kind: 'note',
    recommendation: 'merge',
    signals: { date: 'close', amount: 'exact', description: 'close' },
    match: { where: 'account', description: 'Warehouse club trip', amount: '-143.27' },
  })
  expect(same!.row.description).toBe('WAREHOUSE CLUB #204')
  expect(same!.parts).toHaveLength(3)
  expect(other!.flag).toMatchObject({
    kind: 'note',
    recommendation: 'merge',
    signals: { date: 'exact', amount: null, description: 'close' },
    match: { where: 'account', description: 'Hardware and garden haul', amount: '-118.43' },
  })
  expect(other!.row.amount).toBe('-122.53')
})

test('confirming the merge updates the note, keeps its splits and clears the marker, with no new transaction', async () => {
  const data = source()
  const [same] = await noteRows(data)
  const before = await allOnAccount(data)
  await save(data, 'merge', [{ ...same!.row, mergeInto: same!.id }])

  const after = await allOnAccount(data)
  expect(after.total).toBe(before.total)
  expect(after.bank.map((t) => t.id).sort()).toEqual(same!.parts.map((t) => t.id).sort())
  for (const part of after.bank) {
    const was = same!.parts.find((t) => t.id === part.id)!
    expect(part).toMatchObject({
      date: same!.row.date,
      description: 'WAREHOUSE CLUB #204',
      isNote: false,
      splitsToAdjust: false,
      categoryId: was.categoryId,
      money: was.money,
      split: { amount: '-143.27', parts: 3 },
    })
  }
  // It is not a transaction of the import, and no note waits any more.
  expect((await data.listImports()).items[0]).toMatchObject({ id: 'merge', transactions: 0 })
  expect((await noteRows(data)).map(({ id }) => id)).not.toContain(same!.id)
})

test('importing the row separately adds a transaction and leaves the note', async () => {
  const data = source()
  const [same] = await noteRows(data)
  const before = await allOnAccount(data)
  await save(data, 'separate', [same!.row])

  const after = await allOnAccount(data)
  expect(after.total).toBe(before.total + 1)
  expect(after.bank).toHaveLength(1)
  expect(after.bank[0]).toMatchObject({ isNote: false, money: { amount: '-143.27' } })
  expect(after.bank[0]!.splitId).toBeUndefined()
  const open = (await data.listTransactions({ accountIds: [SAMPLE_FILE_ACCOUNT], notes: 'open' })).items
  expect(open.filter((t) => t.description === 'Warehouse club trip')).toHaveLength(3)
})

test('with another amount, the parts stay, the difference is one more part without a category, and the row is marked', async () => {
  const data = source()
  const [, other] = await noteRows(data)
  const before = await allOnAccount(data)
  await save(data, 'differs', [{ ...other!.row, mergeInto: other!.id }])

  const after = await allOnAccount(data)
  expect(after.total).toBe(before.total + 1)
  expect(after.bank).toHaveLength(3)
  expect(after.bank.every((t) => !t.isNote && t.splitsToAdjust && t.split?.amount === '-122.53' && t.split.parts === 3)).toBe(true)
  for (const was of other!.parts) {
    expect(after.bank.find((t) => t.id === was.id)).toMatchObject({ categoryId: was.categoryId, money: was.money })
  }
  const rest = after.bank.find((t) => !other!.parts.some((was) => was.id === t.id))!
  expect(rest).toMatchObject({ categoryId: null, item: null, money: { amount: '-4.10' }, splitId: other!.parts[0]!.splitId })
  expect(rest.allParts!.map((part) => part.amount)).toEqual(['-72.18', '-46.25', '-4.10'])
  // The account has what the bank says.
  const newest = (await data.listTransactions({ accountIds: [SAMPLE_FILE_ACCOUNT] })).items[0]!
  const { balances } = await data.getAccountSummary({ month: TODAY.slice(0, 7) })
  expect(newest.balance).toBe(balances.find((one) => one.accountId === SAMPLE_FILE_ACCOUNT)!.balance)
})

test('a note that is not split just takes the amount of the bank', async () => {
  const data = source()
  await data.change(
    {
      method: 'POST',
      path: 'transactions',
      body: { accountId: SAMPLE_FILE_ACCOUNT, date: TODAY, description: 'Bike shop tune', amount: '-60.00', categoryId: null, isNote: true },
    },
    {},
  )
  const bank = { date: TODAY, description: 'BIKE SHOP #7', amount: '-64.50' }
  const [reviewed] = await data.reviewImport(SAMPLE_FILE_ACCOUNT, [bank])
  expect(reviewed!.duplicate).toMatchObject({ kind: 'note', recommendation: 'merge' })
  const { match } = reviewed!.duplicate!
  await save(data, 'plain', [{ ...bank, mergeInto: match.where === 'account' ? match.id : undefined }])
  const { items } = await data.listTransactions({ accountIds: [SAMPLE_FILE_ACCOUNT], search: 'BIKE SHOP' })
  expect(items).toHaveLength(1)
  expect(items[0]).toMatchObject({ isNote: false, splitsToAdjust: false, money: { amount: '-64.50' } })
  expect(items[0]!.splitId).toBeUndefined()
})
