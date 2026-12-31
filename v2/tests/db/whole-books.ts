import { randomUUID } from 'node:crypto'
import { addMadeUpBooks, MEMBER, OWNER } from '../../scripts/made-up-books.ts'
import { randomAddress, Visitor, type TestApp } from './test-app.ts'

/**
 * Made-up books of two people with every kind that the file of all books holds: Alex owns the books of
 * scripts/made-up-books.ts and shares an account with Sam, who also has a few books of their own.
 */
export async function buildWholeBooks(t: TestApp, TODAY: string): Promise<{ alex: Visitor; sam: Visitor }> {
  await addMadeUpBooks(t.owner, { today: TODAY })
  const signIn = async (email: string) => {
    const visitor = new Visitor(t.app)
    await visitor.signIn(email, { headers: { 'X-Forwarded-For': randomAddress() } })
    visitor.id = (await visitor.get<{ person: { id: string } }>('session')).person.id
    return visitor
  }
  const alex = await signIn(OWNER)
  const sam = await signIn(MEMBER)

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

  return { alex, sam }
}
