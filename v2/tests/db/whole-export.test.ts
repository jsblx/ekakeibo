import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { KINDS, parseWholeFile, summarise, type WholeFile } from '../../app/data/whole-file.ts'
import { addMadeUpBooks, MEMBER, OWNER } from '../../scripts/made-up-books.ts'
import { TABLES_IN_FILE } from '../../server/whole-export.ts'
import { createTestApp, randomAddress, Visitor, type TestApp } from './test-app.ts'

// The file with all books of one person, with a real database and row level security.

const TODAY = '2030-06-15'

/** Never in a file: signing in, limits, and requests kept only to answer a repeated one. */
const LEFT_OUT = ['allowed_emails', 'sessions', 'sign_in_log', 'rate_limits', 'saved_requests']

let t: TestApp
let alex: Visitor
let sam: Visitor
let text: string
let file: WholeFile

async function download(visitor: Visitor) {
  const response = await visitor.request('GET', `whole-export?today=${TODAY}`)
  expect(response.status).toBe(200)
  return { response, text: await response.text() }
}

beforeAll(async () => {
  t = await createTestApp()
  await addMadeUpBooks(t.owner, { today: TODAY })
  const signIn = async (email: string) => {
    const visitor = new Visitor(t.app)
    await visitor.signIn(email, { headers: { 'X-Forwarded-For': randomAddress() } })
    visitor.id = (await visitor.get<{ person: { id: string } }>('session')).person.id
    return visitor
  }
  alex = await signIn(OWNER)
  sam = await signIn(MEMBER)

  // What the made-up books do not have yet, so that every kind is in the file.
  const one = async <Row extends object>(sql: string, values: unknown[]) => (await t.owner.query<Row>(sql, values)).rows[0]!
  const { id: wallet } = await one<{ id: string }>(
    `select a.id from ekakeibo.accounts a join ekakeibo.account_shares s on s.account_id = a.id where a.owner_id = $1`,
    [alex.id],
  )
  const { id: category } = await one<{ id: string }>(
    'select id from ekakeibo.categories where owner_id = $1 order by code limit 1',
    [alex.id],
  )
  const { id: group } = await one<{ id: string }>('select group_id as id from ekakeibo.group_members where person_id = $1', [
    alex.id,
  ])
  // A payment that the member wrote on the shared account, with a comment of the member.
  const theirs = await sam.make('POST', 'transactions', {
    accountId: wallet,
    categoryId: null,
    date: '2030-06-12',
    description: 'From the member',
    amount: '-1.25',
  })
  await t.owner.query('update ekakeibo.transactions set note = $2, note_author_id = $3 where id = $1', [
    theirs,
    'Bought on the way',
    sam.id,
  ])
  // A saved import with one row, a transfer, a rule and a suggestion that was dismissed.
  const saved = randomUUID()
  await t.owner.query('insert into ekakeibo.imports (id, owner_id, account_id, file_name) values ($1, $2, $3, $4)', [
    saved,
    alex.id,
    wallet,
    'made-up-statement.csv',
  ])
  await t.owner.query(
    `insert into ekakeibo.transactions (owner_id, account_id, date, description, amount, import_id)
     values ($1, $2, '2030-06-13', 'From the bank file', -4.5, $3)`,
    [alex.id, wallet, saved],
  )
  const { id: other } = await one<{ id: string }>(
    'select id from ekakeibo.accounts where owner_id = $1 and id <> $2 order by id limit 1',
    [alex.id, wallet],
  )
  await t.owner.query(
    `insert into ekakeibo.transactions (owner_id, account_id, date, description, amount, transfer_id)
     values ($1, $2, '2030-06-14', 'To the wallet', -20, $4), ($1, $3, '2030-06-14', 'From chequing', 20, $4)`,
    [alex.id, other, wallet, randomUUID()],
  )
  await t.owner.query('insert into ekakeibo.category_rules (owner_id, words, category_id) values ($1, $2, $3)', [
    alex.id,
    'corner shop',
    category,
  ])
  await t.owner.query(`insert into ekakeibo.dismissed_suggestions (owner_id, kind, key) values ($1, 'rule', $2)`, [
    alex.id,
    `${category} bakery`,
  ])
  await alex.make('POST', `groups/${group}/invitations`, { email: 'kim@example.com' })
  // Kept by the server for a repeated request. Not for a file.
  await t.owner.query(`insert into ekakeibo.saved_requests (person_id, key, wanted) values ($1, $2, $3)`, [
    alex.id,
    randomUUID(),
    JSON.stringify({ description: 'Only-in-saved-requests' }),
  ])

  // Books of the member's own, which are not Alex's.
  const own = await sam.make('POST', 'accounts', { name: 'Sam own account', currency: 'CAD', openingBalance: '77.77' })
  const food = await sam.make('POST', 'categories', { code: 'Outflow:SamFood', item: 'SamFood', category: 'Sam', kind: 'spending' })
  await sam.make('POST', 'transactions', { accountId: own, categoryId: food, date: '2030-06-01', amount: '-9.99', description: 'Sam alone' })
  await sam.make('POST', 'budgets', { categoryId: food, currency: 'CAD', amount: '50.00', period: 'monthly' })

  ;({ text } = await download(alex))
  file = parseWholeFile(text)
}, 60_000)
afterAll(() => t?.drop())

/** How many rows of a table the person has. */
const count = async (sql: string, person = alex) =>
  Number((await t.owner.query<{ n: string }>(`select count(*) as n from ekakeibo.${sql}`, [person.id])).rows[0]!.n)

describe('the whole-app export', () => {
  test('is a JSON file to download, named after the day', async () => {
    const { response } = await download(alex)
    expect(response.headers.get('Content-Type')).toBe('application/json; charset=utf-8')
    expect(response.headers.get('Content-Disposition')).toBe('attachment; filename="ekakeibo-books-2030-06-15.json"')
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    expect(file).toMatchObject({ format: 'ekakeibo-books', version: 1, exportedBy: { email: OWNER, name: 'alex' } })
    expect(file.contains).toMatch(/accounts with currency and opening balance/)
  })

  test('holds every kind, with as many rows as the person has', async () => {
    const expected = {
      accounts: await count('accounts where owner_id = $1'),
      categories: await count('categories where owner_id = $1'),
      transactions: await count('transactions where owner_id = $1'),
      looseEntries: await count('loose_entries where owner_id = $1'),
      budgets: await count('budgets where owner_id = $1'),
      budgetMonths: await count('budget_months where owner_id = $1'),
      projects: await count('projects where owner_id = $1'),
      projectEntries: await count('project_entries where owner_id = $1'),
      // As the export: only favourites on the person's own categories.
      favourites: await count(
        'favourites where person_id = $1 and category_id in (select id from ekakeibo.categories where owner_id = $1)',
      ),
      imports: await count('imports where owner_id = $1'),
      categoryRules: await count('category_rules where owner_id = $1'),
      dismissedSuggestions: await count('dismissed_suggestions where owner_id = $1'),
      groups: await count('group_members where person_id = $1'),
      invitations: await count('invitations where invited_by = $1'),
      shares: await count('account_shares where owner_id = $1'),
    }
    expect(file.counts).toEqual(expected)
    expect(Object.keys(expected)).toEqual([...KINDS])
    for (const kind of KINDS) expect(file[kind].length, kind).toBeGreaterThan(0)
    expect(file.counts.transactions).toBeGreaterThan(1000)
  })

  test('keeps ids, links, exact money and names people by address', async () => {
    const accounts = new Set(file.accounts.map(({ id }) => id))
    const categories = new Set(file.categories.map(({ id }) => id))
    for (const row of file.transactions) {
      expect(accounts.has(row.accountId)).toBe(true)
      if (row.categoryId) expect(categories.has(row.categoryId)).toBe(true)
      expect(row.amount).toMatch(/^-?\d+(\.\d+)?$/)
    }
    const { rows } = await t.owner.query<{ id: string; total: string }>(
      `select a.id, (a.opening_balance + coalesce(sum(t.amount), 0))::text as total
       from ekakeibo.accounts a left join ekakeibo.transactions t on t.account_id = a.id
       where a.owner_id = $1 group by a.id`,
      [alex.id],
    )
    const summary = summarise(file)
    expect(new Map(summary.accountTotals.map(({ accountId, total }) => [accountId, total]))).toEqual(
      new Map(rows.map(({ id, total }) => [id, total])),
    )
    expect(summary.people).toEqual([
      { email: OWNER, name: 'alex' },
      { email: MEMBER, name: 'sam' },
      { email: 'kim@example.com', name: null },
    ])

    expect(file.transactions.find((row) => row.description === 'From the member')).toMatchObject({
      author: MEMBER,
      note: 'Bought on the way',
      noteAuthor: MEMBER,
      amount: '-1.25',
    })
    expect(file.transactions.find((row) => row.description === 'From the bank file')!.importId).toBe(file.imports[0]!.id)
    const sides = file.transactions.filter((row) => row.transferId)
    expect(sides.map((row) => row.amount)).toEqual(['-20', '20'])
    expect(sides[0]!.transferId).toBe(sides[1]!.transferId)
    expect(file.transactions.some((row) => row.isNote)).toBe(true)
    expect(file.transactions.some((row) => row.splitId)).toBe(true)

    expect(file.groups).toMatchObject([
      { name: 'Household', members: [{ email: OWNER, role: 'manager' }, { email: MEMBER, role: 'member' }] },
    ])
    expect(file.invitations).toMatchObject([{ groupId: file.groups[0]!.id, email: 'kim@example.com' }])
    expect(file.shares).toMatchObject([{ groupId: file.groups[0]!.id, email: MEMBER }])
    expect(accounts.has(file.shares[0]!.accountId)).toBe(true)
    // No id of a person anywhere.
    expect(text).not.toContain(alex.id)
    expect(text).not.toContain(sam.id)
  })

  test("does not hold the member's own books, and the member's file not Alex's", async () => {
    for (const theirs of ['Sam own account', 'SamFood', 'Sam alone']) expect(text).not.toContain(theirs)

    const other = parseWholeFile((await download(sam)).text)
    expect(other.exportedBy.email).toBe(MEMBER)
    expect(other.counts).toMatchObject({ accounts: 1, categories: 1, transactions: 1, budgets: 1, groups: 1, shares: 0, invitations: 0 })
    expect(other.accounts[0]!.name).toBe('Sam own account')
    // Not what Alex shares with them, and not the payment they wrote there: it belongs to Alex.
    expect(other.transactions.map((row) => row.description)).toEqual(['Sam alone'])
  })

  test('holds no session, nothing about signing in and no saved request', () => {
    const token = alex.cookie.slice(alex.cookie.indexOf('=') + 1)
    expect(token.length).toBeGreaterThan(20)
    expect(text).not.toContain(token)
    for (const table of LEFT_OUT) expect(text, table).not.toContain(table)
    for (const word of ['sessions', 'token', 'Only-in-saved-requests', 'secret_', 'api_key', 'apiKey']) {
      expect(text, word).not.toContain(word)
    }
  })

  test('gives a signed-out visitor nothing, and needs the day', async () => {
    const nobody = await new Visitor(t.app).request('GET', `whole-export?today=${TODAY}`)
    expect([nobody.status, await nobody.json()]).toEqual([401, { error: 'signed_out' }])
    const response = await alex.request('GET', 'whole-export')
    expect([response.status, await response.json()]).toEqual([400, { error: 'invalid_date' }])
  })

  test('knows every table of the schema: each is written to the file or left out on purpose', async () => {
    const { rows } = await t.owner.query<{ name: string }>(
      `select table_name as name from information_schema.tables where table_schema = 'ekakeibo' order by 1`,
    )
    const known = [...Object.keys(TABLES_IN_FILE), ...LEFT_OUT].sort()
    // A new table belongs in server/whole-export.ts (and the format), or on LEFT_OUT here with a reason.
    expect(rows.map(({ name }) => name)).toEqual(known)
    expect(Object.keys(TABLES_IN_FILE).filter((table) => LEFT_OUT.includes(table))).toEqual([])
  })
})
