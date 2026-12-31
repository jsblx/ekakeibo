import type { Pool } from 'pg'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
  NOT_BLANK,
  parseWholeFile,
  summarise,
  type WholeFile,
  type WholeImportCheck,
  type WholeImportRefusal,
  type WholeImportResult,
} from '../../app/data/whole-file.ts'
import { MEMBER, OWNER } from '../../scripts/made-up-books.ts'
import { TABLES_IN_FILE } from '../../server/whole-export.ts'
import { createTestApp, randomAddress, Visitor, type TestApp } from './test-app.ts'
import { buildWholeBooks } from './whole-books.ts'

// The file with all books of one person, loaded into a blank system: a real database, the server's
// own role and row level security on both sides.

const TODAY = '2030-06-15'

/** Where the books were made, the blank system they go to, and one more for what must leave nothing. */
let old: TestApp
let fresh: TestApp
let other: TestApp
let alexFile: string
let samFile: string
let alex: Visitor
let sam: Visitor

/** Sends the file as it is, also when it is no JSON. */
const send = (visitor: Visitor, path: 'whole-import' | 'whole-import/check', text: string) =>
  visitor.app.request(`http://app.test/api/${path}`, {
    method: 'POST',
    headers: {
      Host: 'app.test',
      Origin: 'http://app.test',
      'X-Forwarded-For': visitor.address,
      Cookie: visitor.cookie,
      'Content-Type': 'application/json',
    },
    body: text,
  })

/** On the list of the new system, as 'pnpm people allow' does, and signed in with the local sign-in. */
async function arrive(t: TestApp, email: string) {
  await t.owner.query('insert into ekakeibo.allowed_emails (email) values ($1) on conflict do nothing', [email])
  const visitor = new Visitor(t.app)
  const response = await visitor.signIn(email, { headers: { 'X-Forwarded-For': randomAddress() } })
  expect(response.status).toBe(303)
  visitor.id = (await visitor.get<{ person: { id: string } }>('session')).person.id
  return visitor
}

const TABLES = Object.keys(TABLES_IN_FILE).filter((table) => table !== 'people')

/**
 * Every row of every table that the file is written from, with each person named by address in place
 * of their id, which is the one thing that differs between two systems. The rows of a table are in
 * the order they have within a day where there is one. `without`: not the books of this person.
 */
async function everything(pool: Pool, without?: string) {
  const people = await pool.query<{ id: string; email: string; display_name: string }>(
    'select id, email, display_name from ekakeibo.people order by email',
  )
  const addressOf = new Map(people.rows.map(({ id, email }) => [id, email]))
  const tables: Record<string, string[]> = {
    people: people.rows.map(({ email, display_name }) => `${email} ${display_name}`),
  }
  for (const table of TABLES) {
    const { rows } = await pool.query<{ row: Record<string, unknown> }>(`select to_jsonb(t) as row from ekakeibo.${table} t`)
    const named = rows
      .map(({ row }) => {
        const { seq, ...rest } = Object.fromEntries(
          Object.entries(row).map(([column, value]) => [column, addressOf.get(value as string) ?? value]),
        )
        return { owner: typeof rest.owner_id === 'string' ? rest.owner_id : '', seq: Number(seq ?? 0), text: JSON.stringify(rest) }
      })
      .filter(({ owner }) => owner !== without)
    named.sort((a, b) => a.owner.localeCompare(b.owner) || a.seq - b.seq || a.text.localeCompare(b.text))
    tables[table] = named.map(({ text }) => text)
  }
  return tables
}

/** How many rows there are in all tables that an import writes, the people too. */
async function rowsIn(t: TestApp) {
  const counts = await Promise.all(
    [...TABLES, 'people', 'allowed_emails'].map(async (table) => {
      const { rows } = await t.owner.query<{ n: number }>(`select count(*)::int as n from ekakeibo.${table}`)
      return [table, rows[0]!.n] as const
    }),
  )
  return Object.fromEntries(counts)
}

beforeAll(async () => {
  ;[old, fresh, other] = await Promise.all([createTestApp(), createTestApp(), createTestApp()])
  const there = await buildWholeBooks(old, TODAY)
  const download = async (visitor: Visitor) => (await visitor.request('GET', `whole-export?today=${TODAY}`)).text()
  alexFile = await download(there.alex)
  samFile = await download(there.sam)
  alex = await arrive(fresh, OWNER)
}, 120_000)
afterAll(() => Promise.all([old, fresh, other].map((t) => t?.drop())))

describe('the round trip into a blank system', () => {
  test('the check says what the file holds and writes nothing', async () => {
    const before = await rowsIn(fresh)
    const response = await send(alex, 'whole-import/check', alexFile)
    expect(response.status).toBe(200)
    const check = (await response.json()) as WholeImportCheck
    const summary = summarise(parseWholeFile(alexFile))
    expect(check).toEqual({
      summary: {
        ...summary,
        people: [
          { email: OWNER, name: 'alex', exists: true },
          { email: MEMBER, name: 'sam', exists: false },
          { email: 'kim@example.com', name: null, exists: false },
        ],
      },
      blank: true,
      cannotPlace: [],
    })
    expect(check.summary.counts.transactions).toBeGreaterThan(1000)
    expect(check.summary.firstDate! < check.summary.lastDate!).toBe(true)
    expect(await rowsIn(fresh)).toEqual(before)
  })

  test('Alex imports, the figures match, and every table has the same rows as before', async () => {
    const response = await send(alex, 'whole-import', alexFile)
    expect(response.status).toBe(200)
    const { file, database } = (await response.json()) as WholeImportResult
    const summary = summarise(parseWholeFile(alexFile))
    expect(file).toEqual({ counts: summary.counts, accountTotals: summary.accountTotals })
    expect(database).toEqual(file)

    // Everything but the member's own books, which are in the member's file.
    const [was, is] = [await everything(old.owner, MEMBER), await everything(fresh.owner)]
    for (const table of Object.keys(TABLES_IN_FILE)) {
      expect(is[table]!.length, table).toBeGreaterThan(0)
      expect(is[table], table).toEqual(was[table])
    }
    // The list of who may sign in is as it was: Alex, and nobody the file names.
    const { rows } = await fresh.owner.query<{ email: string }>('select email from ekakeibo.allowed_emails')
    expect(rows).toEqual([{ email: OWNER }])
  }, 60_000)

  test('a second import is refused, because the books are no longer empty', async () => {
    const before = await rowsIn(fresh)
    const response = await send(alex, 'whole-import', alexFile)
    expect([response.status, await response.json()]).toEqual([409, { error: 'not_blank', message: NOT_BLANK }])
    const check = (await (await send(alex, 'whole-import/check', alexFile)).json()) as WholeImportCheck
    expect(check.blank).toBe(false)
    expect(await rowsIn(fresh)).toEqual(before)
  })

  test('the member cannot sign in before they are on the list, and then is the person the import made', async () => {
    const early = await new Visitor(fresh.app).signIn(MEMBER, { headers: { 'X-Forwarded-For': randomAddress() } })
    expect(early.status).toBe(403)

    const { rows } = await fresh.owner.query<{ id: string }>('select id from ekakeibo.people where email = $1', [MEMBER])
    sam = await arrive(fresh, MEMBER)
    expect(sam.id).toBe(rows[0]!.id)

    const wallet = parseWholeFile(alexFile).shares[0]!.accountId
    const accounts = await sam.get<{ id: string; isMine: boolean; ownerName: string }[]>('accounts')
    expect(accounts).toMatchObject([{ id: wallet, isMine: false, ownerName: 'alex' }])
    const groups = await sam.get<{ name: string; members: { email: string }[] }[]>('groups')
    expect(groups.map(({ name, members }) => [name, members.map(({ email }) => email).sort()])).toEqual([
      ['Household', [OWNER, MEMBER]],
    ])
    // They can write on the shared account again, as before.
    await sam.make('POST', 'transactions', {
      accountId: wallet,
      categoryId: null,
      date: '2030-06-14',
      description: 'On the new system',
      amount: '-2.00',
    })
    await fresh.owner.query(`delete from ekakeibo.transactions where description = 'On the new system'`)
  })

  test('then the member imports their own file, into the group that is there already', async () => {
    const check = (await (await send(sam, 'whole-import/check', samFile)).json()) as WholeImportCheck
    expect(check).toMatchObject({
      blank: true,
      cannotPlace: [],
      summary: { people: [{ email: MEMBER, exists: true }, { email: OWNER, exists: true }] },
    })

    const response = await send(sam, 'whole-import', samFile)
    expect(response.status).toBe(200)
    const { file, database } = (await response.json()) as WholeImportResult
    expect(database).toEqual(file)
    expect(file.counts).toMatchObject({ accounts: 1, transactions: 1, budgets: 1, groups: 1 })

    // Now the two systems hold the same, the member's books included.
    const [was, is] = [await everything(old.owner), await everything(fresh.owner)]
    for (const table of Object.keys(TABLES_IN_FILE)) expect(is[table], table).toEqual(was[table])
    expect(is.groups).toHaveLength(1)
    expect(is.group_members).toHaveLength(2)
  }, 60_000)
})

describe('what is refused leaves nothing behind', () => {
  let pat: Visitor
  let before: Record<string, number>
  const refusal = async (path: 'whole-import' | 'whole-import/check', text: string) => {
    const response = await send(pat, path, text)
    return [response.status, (await response.json()) as WholeImportRefusal] as const
  }
  const changed = (change: (file: WholeFile) => void) => {
    const file = parseWholeFile(alexFile)
    change(file)
    return JSON.stringify(file)
  }

  beforeAll(async () => {
    pat = await other.person('pat')
    before = await rowsIn(other)
  })

  test('a damaged file is answered with the message, by the check and by the import', async () => {
    const half = alexFile.slice(0, alexFile.length / 2)
    const answer = { error: 'whole_file', message: 'This file cannot be read. It is damaged or not an eKakeibo books file.' }
    expect(await refusal('whole-import/check', half)).toEqual([400, answer])
    expect(await refusal('whole-import', half)).toEqual([400, answer])

    // A section shorter than the file says it is.
    const short = changed((file) => void file.transactions.pop())
    const [status, { message }] = await refusal('whole-import', short)
    expect([status, message]).toEqual([400, expect.stringMatching(/^This file is damaged: it says it has \d+ in "transactions"/)])
    expect(await rowsIn(other)).toEqual(before)
  })

  test('a file of another version is answered with the message', async () => {
    const newer = changed((file) => void Object.assign(file, { version: 2 }))
    const answer = {
      error: 'whole_file',
      message: 'This file is from a newer version of the app. Update the app, then import it again.',
    }
    expect(await refusal('whole-import/check', newer)).toEqual([400, answer])
    expect(await refusal('whole-import', newer)).toEqual([400, answer])
    const unknown = changed((file) => void Object.assign(file, { version: 0 }))
    expect(await refusal('whole-import', unknown)).toEqual([
      400,
      { error: 'whole_file', message: 'This file has format version 0, which this app does not know.' },
    ])
    expect(await rowsIn(other)).toEqual(before)
  })

  test('what cannot be placed is named by the check, and the import refuses it', async () => {
    const lost = changed((file) => {
      file.transactions[0]!.accountId = '00000000-0000-4000-8000-000000000000'
      file.transactions[1]!.categoryId = '00000000-0000-4000-8000-000000000000'
      file.transactions[2]!.categoryId = '00000000-0000-4000-8000-000000000000'
      file.accounts[0]!.currency = 'XXX'
    })
    const cannotPlace = [
      '1 account is in XXX, a currency that the app does not offer.',
      '1 transaction is on an account that is not in the file.',
      '2 transactions are in a category that is not in the file.',
    ]
    const response = await send(pat, 'whole-import/check', lost)
    expect(await response.json()).toMatchObject({ blank: true, cannotPlace })
    expect(await refusal('whole-import', lost)).toEqual([
      400,
      { error: 'cannot_place', message: 'Some of this file cannot be placed, so nothing was imported.', cannotPlace },
    ])
    expect(await rowsIn(other)).toEqual(before)
  })

  test('a failure in the middle leaves the database empty', async () => {
    // One of the last rows to be loaded, which the database refuses: a description may not be empty.
    const invalid = changed((file) => void (file.projectEntries.at(-1)!.description = ''))
    expect(await refusal('whole-import', invalid)).toEqual([
      400,
      { error: 'import_failed', message: 'The import failed and nothing was kept. A row of "project_entries" was refused.' },
    ])
    expect(await rowsIn(other)).toEqual(before)
    expect(before).toMatchObject({ accounts: 0, transactions: 0, groups: 0, group_members: 0, people: 1 })
  }, 60_000)

  test('figures that do not come out after loading roll everything back, and the answer says which', async () => {
    // Blank, but with one entry in no account: so one more is there after loading than the file holds.
    await other.owner.query(
      `insert into ekakeibo.loose_entries (owner_id, date, description, amount, currency)
       values ($1, '2030-06-01', 'Made-up entry', -1, 'CAD')`,
      [pat.id],
    )
    const withEntry = await rowsIn(other)
    const [status, answer] = await refusal('whole-import', alexFile)
    const { looseEntries } = parseWholeFile(alexFile).counts
    expect([status, answer.error, answer.message]).toEqual([
      400,
      'mismatch',
      `After loading, these did not match the file: entries in no account (${looseEntries} in the file, ${looseEntries + 1} loaded). Nothing was kept.`,
    ])
    expect(answer.file!.counts.looseEntries).toBe(looseEntries)
    expect(answer.database!.counts).toEqual({ ...answer.file!.counts, looseEntries: looseEntries + 1 })
    expect(answer.database!.accountTotals).toEqual(answer.file!.accountTotals)
    expect(await rowsIn(other)).toEqual(withEntry)
    await other.owner.query('delete from ekakeibo.loose_entries where owner_id = $1', [pat.id])
  }, 60_000)

  test('somebody who already has an account is refused, with nothing written', async () => {
    await pat.make('POST', 'accounts', { name: 'Made-up account', currency: 'CAD' })
    const withAccount = await rowsIn(other)
    expect(await refusal('whole-import', alexFile)).toEqual([409, { error: 'not_blank', message: NOT_BLANK }])
    const check = (await (await send(pat, 'whole-import/check', alexFile)).json()) as WholeImportCheck
    expect(check.blank).toBe(false)
    expect(await rowsIn(other)).toEqual(withAccount)
  })

  test('a signed-out visitor gets nothing', async () => {
    const response = await send(new Visitor(other.app), 'whole-import', alexFile)
    expect([response.status, await response.json()]).toEqual([401, { error: 'signed_out' }])
  })
})
