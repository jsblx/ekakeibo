import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest'
import type { CategoryDetails } from '../../app/data/books-types.ts'
import { REPORTS, type RatiosReport } from '../../app/data/report-types.ts'
import type { AccountDetails, Group, Invitation } from '../../app/data/sharing-types.ts'
import type {
  AccountSummary,
  BudgetList,
  BudgetMonths,
  CashFlow,
  LooseEntry,
  LooseEntryPage,
  Page,
  SharedPayment,
  TransactionPage,
} from '../../app/data/types.ts'
import type { Split } from '../../app/data/transfer-types.ts'
import type { ReviewedRow, SavedImport } from '../../app/data/import-types.ts'
import { readWorkbook } from '../read-xlsx.ts'
import { createTestApp, emailOf, join, Visitor, type Method, type TestApp } from './test-app.ts'

// SECURITY TESTS. They must pass before a merge; never skip or loosen one.
//
// Everything runs twice: as in use, and without row level security. The second shows that the
// checks of the server hold on their own. That the rules in the database hold on their own is
// shown in row-level-security.test.ts.
describe.each([
  { barriers: 'server and database', skipRules: false },
  { barriers: 'server alone', skipRules: true },
])('access, checked by $barriers', ({ skipRules }) => {
  let t: TestApp
  /** Owns the accounts and manages the group. */
  let owner: Visitor
  /** In the group, and one account is shared with them. */
  let shared: Visitor
  /** In the group, without a share. */
  let member: Visitor
  /** Signed in, but in no group with the others. */
  let stranger: Visitor
  let signedOut: Visitor
  let group: string
  let sharedAccount: string
  let privateAccount: string
  let invitation: string
  /** One of each, all of the owner. The first of a pair is on the shared account, the second is not. */
  let category: string
  let sharedTransaction: string
  let privateTransaction: string
  let looseEntry: string
  let splitPayment: string
  let budget: string
  let project: string
  let entry: string
  let rule: string
  let imported: string

  const TODAY = '2030-06-15'
  const transaction = (accountId: string, more: object = {}) => ({
    accountId,
    categoryId: category,
    date: '2030-06-10',
    description: 'Corner grocery',
    amount: '-12.50',
    ...more,
  })
  const note = (accountId: string, more: object = {}) => ({
    accountId,
    categoryId: category,
    date: '2030-06-10',
    description: 'Ask about this',
    amount: '-3.00',
    currency: 'CAD',
    ...more,
  })
  const loose = (more: object = {}) => ({
    categoryId: category,
    date: '2030-06-10',
    description: 'Lent for a ticket',
    amount: '-7.25',
    currency: 'CAD',
    note: 'Back on Monday',
    ...more,
  })
  const PARTS = [
    { amount: '-12.00', categoryId: null, note: 'Oat biscuits' },
    { amount: '-0.50', categoryId: null },
  ]
  const ENTRY = {
    date: '2030-06-10',
    description: 'Roof tiles',
    amount: '4125.00',
    isOther: true,
    rate: '41.25',
    rateDate: '2030-06-09',
  }

  /** What Ask sends on. Here it is a stub: these tests never call Anthropic. */
  const anthropic = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() =>
    Promise.resolve(Response.json({ content: [{ type: 'text', text: 'Groceries cost 12.50 CAD.' }] })),
  )
  const QUESTION = { question: 'What did groceries cost?', context: '{"accounts":[]}' }

  const IMPORTED = { date: '2030-06-11', description: 'Lantern shop 12', amount: '-31.07' }
  const newImport = (accountId: string, more: object = {}) => ({
    id: randomUUID(),
    accountId,
    fileName: 'statement-of-owner.csv',
    rows: [{ ...IMPORTED, categoryId: null }],
    ...more,
  })

  beforeAll(async () => {
    vi.stubGlobal('fetch', anthropic)
    t = await createTestApp({ skipRules })
    owner = await t.person('owner')
    shared = await t.person('shared')
    member = await t.person('member')
    stranger = await t.person('stranger')
    signedOut = new Visitor(t.app)
    group = await owner.make('POST', 'groups', { name: 'Household' })
    await join(owner, group, shared)
    await join(owner, group, member)
    sharedAccount = await owner.make('POST', 'accounts', { name: 'Shared chequing', currency: 'CAD' })
    privateAccount = await owner.make('POST', 'accounts', { name: 'Private savings', currency: 'PHP' })
    await owner.make('PUT', `accounts/${sharedAccount}/shares/${group}/${shared.id}`)
    invitation = await owner.make('POST', `groups/${group}/invitations`, { email: 'someone@example.com' })

    category = await owner.make('POST', 'categories', {
      code: 'Outflow:Groceries',
      item: 'Groceries',
      category: 'Food',
      kind: 'spending',
    })
    sharedTransaction = await owner.make('POST', 'transactions', transaction(sharedAccount))
    privateTransaction = await owner.make('POST', 'transactions', transaction(privateAccount))
    looseEntry = await owner.make('POST', 'loose-entries', loose())
    splitPayment = await owner.make(
      'POST',
      'transactions',
      transaction(privateAccount, { note: 'Hidden from others', parts: PARTS }),
    )
    budget = await owner.make('POST', 'budgets', {
      categoryId: category,
      currency: 'CAD',
      amount: '100.00',
      period: 'monthly',
    })
    project = await owner.make('POST', 'projects', { name: 'House', currency: 'CAD', otherCurrency: 'PHP' })
    entry = await owner.make('POST', `projects/${project}/entries`, ENTRY)
    await owner.make('PUT', 'favourites/budgets', { favourites: [{ categoryId: category, currency: 'CAD' }] })
    rule = await owner.make('POST', 'category-rules', { words: 'lantern', categoryId: category })
    imported = await owner.make('POST', 'imports', newImport(privateAccount))
  })
  afterAll(async () => {
    vi.unstubAllGlobals()
    await t?.drop()
  })

  const accountsOf = (visitor: Visitor) => visitor.get<AccountDetails[]>('accounts')

  test('the owner sees every account of their own, with its shares', async () => {
    const accounts = await accountsOf(owner)
    expect(accounts.map(({ name, currency, isMine, shares }) => ({ name, currency, isMine, shares }))).toEqual([
      { name: 'Private savings', currency: 'PHP', isMine: true, shares: [] },
      { name: 'Shared chequing', currency: 'CAD', isMine: true, shares: [{ groupId: group, personId: shared.id }] },
    ])
  })

  test('a member sees the account shared with them, and never the other one', async () => {
    const accounts = await accountsOf(shared)
    expect(accounts.map((account) => account.id)).toEqual([sharedAccount])
    expect(accounts[0]).toMatchObject({ isMine: false, shares: [] })
  })

  test('a member without the share and a stranger see no account', async () => {
    expect(await accountsOf(member)).toEqual([])
    expect(await accountsOf(stranger)).toEqual([])
  })

  test('a stranger sees no group and no invitation', async () => {
    expect(await stranger.get('groups')).toEqual([])
    expect(await stranger.get('invitations')).toEqual([])
  })

  test('only the manager sees the open invitations of a group', async () => {
    const invitationsFor = async (visitor: Visitor) => (await visitor.get<Group[]>('groups'))[0]!.invitations
    expect(await invitationsFor(owner)).toEqual([{ id: invitation, email: 'someone@example.com' }])
    expect(await invitationsFor(member)).toEqual([])
  })

  const requests = (): [Method, string, object?][] => [
    ['GET', `transactions/${sharedTransaction}`],
    [
      'PUT',
      `transactions/${sharedTransaction}/category-and-notes`,
      { categoryId: null, note: 'x', partNote: null, seen: { categoryId: category, note: null, partNote: null } },
    ],
    ['GET', 'accounts'],
    ['GET', 'groups'],
    ['GET', 'invitations'],
    ['PATCH', 'me', { name: 'X' }],
    ['POST', 'accounts', { name: 'X', currency: 'CAD' }],
    ['PATCH', `accounts/${sharedAccount}`, { name: 'X' }],
    ['DELETE', `accounts/${sharedAccount}`],
    ['PUT', `accounts/${sharedAccount}/shares/${group}/${member.id}`],
    ['DELETE', `accounts/${sharedAccount}/shares/${group}/${shared.id}`],
    ['POST', 'groups', { name: 'X' }],
    ['PATCH', `groups/${group}`, { name: 'X' }],
    ['DELETE', `groups/${group}`],
    ['DELETE', `groups/${group}/members/${member.id}`],
    ['POST', `groups/${group}/invitations`, { email: 'x@example.com' }],
    ['POST', `invitations/${invitation}/accept`],
    ['DELETE', `invitations/${invitation}`],
    ['POST', 'sign-out-everywhere'],
    ['GET', 'categories'],
    ['POST', 'categories', { code: 'X', item: 'X', category: 'X', kind: 'income' }],
    ['PATCH', `categories/${category}`, { code: 'X', item: 'X', category: 'X', kind: 'income' }],
    ['DELETE', `categories/${category}`],
    ['GET', 'transactions'],
    ['GET', 'account-summary?month=2030-06'],
    ['GET', `account-summary?month=2030-06&account=${sharedAccount}`],
    ['POST', 'transactions', transaction(sharedAccount)],
    ['PATCH', `transactions/${sharedTransaction}`, transaction(sharedAccount)],
    ['PATCH', `transactions/${sharedTransaction}`, transaction(sharedAccount, { parts: PARTS })],
    ['DELETE', `transactions/${sharedTransaction}`],
    ['PUT', `transactions/${sharedTransaction}/category`, { categoryId: null }],
    ['GET', `budgets?today=${TODAY}`],
    ['GET', 'budgets/months?from=2030-06&until=2030-06'],
    ['POST', 'budgets', { categoryId: category, currency: 'PHP', amount: '1', period: 'monthly' }],
    ['PATCH', `budgets/${budget}`, { amount: '1', period: 'monthly' }],
    ['DELETE', `budgets/${budget}`],
    ['GET', 'cash-flow?month=2030-06'],
    ['GET', 'cash-flow/months?from=2030-06&until=2030-06'],
    ['PUT', `transactions/${sharedTransaction}/note`, { note: 'x' }],
    ['PUT', `transactions/${splitPayment}/part-note`, { note: 'x' }],
    ['POST', 'transactions', transaction(sharedAccount, { note: 'x', parts: PARTS })],
    ['GET', 'loose-entries'],
    ['GET', `loose-entries/${looseEntry}`],
    ['POST', 'loose-entries', loose()],
    ['PATCH', `loose-entries/${looseEntry}`, loose()],
    ['DELETE', `loose-entries/${looseEntry}`],
    ['POST', `loose-entries/${looseEntry}/move`, { accountId: sharedAccount }],
    ['GET', 'favourites/budgets'],
    ['PUT', 'favourites/budgets', { favourites: [] }],
    ...REPORTS.map((name): [Method, string] => ['GET', `reports/${name}?currency=CAD&today=${TODAY}`]),
    ['GET', 'projects'],
    ['POST', 'projects', { name: 'X', currency: 'CAD', otherCurrency: 'PHP' }],
    ['PATCH', `projects/${project}`, { name: 'X' }],
    ['DELETE', `projects/${project}`],
    ['GET', `projects/${project}/entries`],
    ['POST', `projects/${project}/entries`, ENTRY],
    ['PATCH', `projects/${project}/entries/${entry}`, ENTRY],
    ['DELETE', `projects/${project}/entries/${entry}`],
    ['GET', 'imports'],
    ['POST', 'imports', newImport(sharedAccount)],
    ['POST', 'imports/review', { accountId: sharedAccount, rows: [IMPORTED] }],
    ['DELETE', `imports/${imported}`],
    ['GET', 'category-rules'],
    ['POST', 'category-rules', { words: 'x', categoryId: category }],
    ['PATCH', `category-rules/${rule}`, { words: 'x', categoryId: category }],
    ['DELETE', `category-rules/${rule}`],
    ['GET', `export?currency=CAD&today=${TODAY}`],
    ['GET', `whole-export?today=${TODAY}`],
    ['POST', 'whole-import/check', {}],
    ['POST', 'whole-import', {}],
    ['PUT', `transactions/${sharedTransaction}/transfer`, { transactionId: privateTransaction }],
    ['DELETE', `transactions/${sharedTransaction}/transfer`],
    ['GET', `transactions/${sharedTransaction}/transfer-candidates`],
    ['GET', 'transfer-suggestions'],
    ['POST', 'transfer-suggestions/dismiss', { outId: sharedTransaction, inId: privateTransaction }],
    ['GET', `transactions/${sharedTransaction}/split`],
    ['PUT', `transactions/${sharedTransaction}/split`, { parts: [] }],
    ['DELETE', `transactions/${sharedTransaction}/split`],
    ['GET', 'rule-suggestions'],
    ['POST', 'rule-suggestions/dismiss', { words: 'x', categoryId: category }],
    ['POST', 'ask', QUESTION],
  ]

  test('a signed-out visitor gets nothing from any route', async () => {
    // So that a new route cannot be forgotten here.
    const known = new Set(requests().map(([method, path]) => `${method} ${path.split('?')[0]!.split('/')[0]} ${path.split('/').length}`))
    const open = new Set(['GET session 1', 'POST sign-out 1', 'GET local-sign-in 1', 'POST local-sign-in 1', 'GET health 1'])
    for (const { method, path } of t.app.routes) {
      const parts = path.replace(/^\/api\//, '').split('/')
      if (method === 'ALL') continue
      const key = `${method} ${parts[0]} ${parts.length}`
      expect(known.has(key) || open.has(key), `${key} has no test`).toBe(true)
    }

    for (const cookie of ['', '__Host-session=', '__Host-session=made-up']) {
      signedOut.cookie = cookie
      for (const [method, path, body] of requests()) {
        const response = await signedOut.request(method, path, body)
        expect(response.status, `${method} ${path}`).toBe(401)
        expect(await response.json()).toEqual({ error: 'signed_out' })
      }
    }
    signedOut.cookie = ''
    expect(await signedOut.get('session')).toMatchObject({ person: null })
    // Also with a key, nothing of a signed-out visitor goes to Anthropic.
    const asked = await signedOut.request('POST', 'ask', QUESTION, { 'X-Anthropic-Key': 'made-up-key' })
    expect(asked.status).toBe(401)
    expect(anthropic).not.toHaveBeenCalled()
  })

  test('Ask answers a signed-in person, with what their own browser sent, and not too often', async () => {
    const ask = (visitor: Visitor) => visitor.request('POST', 'ask', QUESTION, { 'X-Anthropic-Key': 'made-up-key' })
    // The server adds nothing from the database: a stranger gets an answer from what they sent, and no more.
    anthropic.mockClear()
    const first = await ask(stranger)
    expect(first.status).toBe(200)
    expect(await first.json()).toEqual({ answer: 'Groceries cost 12.50 CAD.' })
    expect(anthropic).toHaveBeenCalledTimes(1)
    const [url, init] = anthropic.mock.calls[0]!
    expect(url).toBe('https://api.anthropic.com/v1/messages')
    const sent = init.body as string
    expect(sent).toContain(QUESTION.question)
    for (const secret of ['Corner grocery', 'Shared chequing', 'Private savings', 'Hidden from others']) {
      expect(sent).not.toContain(secret)
    }

    // 20 a minute for each person, whatever the address.
    for (let n = 2; n <= 20; n++) expect((await ask(stranger)).status, `question ${n}`).toBe(200)
    stranger.address = '10.0.0.1'
    const tooMany = await ask(stranger)
    expect(tooMany.status).toBe(429)
    expect(await tooMany.json()).toEqual({ error: 'too_many_requests' })
    expect(anthropic).toHaveBeenCalledTimes(20)
    // The limit of one person is not that of another.
    expect((await ask(member)).status).toBe(200)
  })

  /** Everything about money that a person can read, in one text. */
  async function everythingFor(visitor: Visitor) {
    const paths = [
      'accounts',
      'categories',
      'transactions',
      'transactions?notes=open',
      `transactions?account=${sharedAccount}&account=${privateAccount}`,
      `transactions?category=${category}`,
      'account-summary?month=2030-06',
      `account-summary?month=2030-06&account=${sharedAccount}`,
      `account-summary?month=2030-06&account=${privateAccount}`,
      `budgets?today=${TODAY}`,
      'budgets/months?from=2020-01&until=2020-12',
      'budgets/months?from=2030-06&until=2030-07',
      'cash-flow?month=2030-06',
      'cash-flow/months?from=2030-01&until=2030-12',
      'transactions?month=2030-06',
      'transactions?search=ask about',
      'loose-entries',
      'loose-entries?month=2030-06',
      'favourites/budgets',
      'favourites/cash-flow',
      'projects',
      'imports',
      'category-rules',
      ...['CAD', 'PHP'].flatMap((currency) =>
        REPORTS.map((name) => `reports/${name}?currency=${currency}&today=${TODAY}`),
      ),
    ]
    return JSON.stringify(await Promise.all(paths.map((path) => visitor.get(path))))
  }

  test('a member without the share and a stranger find nothing of the books anywhere', async () => {
    // It is there to be found.
    const known = [category, sharedTransaction, privateTransaction, looseEntry, splitPayment, budget, project, rule, imported]
    const ofOwner = await everythingFor(owner)
    for (const id of known) expect(ofOwner).toContain(id)
    expect(ofOwner).toContain('12.50')

    for (const visitor of [member, stranger]) {
      const all = await everythingFor(visitor)
      for (const id of [...known, sharedAccount, privateAccount]) expect(all).not.toContain(id)
      for (const text of ['Groceries', 'Corner grocery', 'House', '12.5', 'antern', 'statement-of-owner', 'Lent for', 'Back on Monday', 'Hidden from', 'Oat biscuits']) {
        expect(all).not.toContain(text)
      }
      expect((await visitor.request('GET', `projects/${project}/entries`)).status).toBe(404)
    }
  })

  test('a member sees of the books only what is on the shared account', async () => {
    const page = await shared.get<TransactionPage>('transactions')
    expect(page.items.map(({ id, isMine }) => ({ id, isMine }))).toEqual([{ id: sharedTransaction, isMine: false }])
    expect(page.totals).toEqual([{ amount: '-12.50', currency: 'CAD' }])
    // Asking for the other account by its id does not help.
    expect((await shared.get<TransactionPage>(`transactions?account=${privateAccount}`)).items).toEqual([])
    // The sum of a day and the figures of the header are of the shared account alone too.
    expect(page.days).toEqual([{ date: '2030-06-10', totals: [{ amount: '-12.50', currency: 'CAD' }] }])
    const nothing = ['0.00', '0.00', '0.00', '0.00', '0.00']
    expect(await shared.get<AccountSummary>('account-summary?month=2030-06')).toEqual({
      balances: [{ accountId: sharedAccount, balance: '-12.50' }],
      currencies: [
        {
          currency: 'CAD',
          balance: '-12.50',
          in: '0.00',
          out: '12.50',
          months: [...nothing, '-12.50'],
          // Nothing of the account that is not shared, also not what was on it before.
          cash: { before: '0.00', months: [...nothing, '-12.50'] },
        },
      ],
    })
    expect((await shared.get<AccountSummary>(`account-summary?month=2030-06&account=${privateAccount}`)).currencies).toEqual([])

    const flow = await shared.get<CashFlow>('cash-flow?month=2030-06')
    expect(flow.lines.map((line) => line.money)).toEqual([{ amount: '-12.50', currency: 'CAD' }])
    expect(await shared.get('cash-flow/months?from=2030-01&until=2030-12')).toEqual([
      { month: '2030-06', currency: 'CAD', income: '0.00', spending: '-12.50', net: '-12.50' },
    ])
    expect((await shared.get<RatiosReport>(`reports/ratios?currency=CAD&today=${TODAY}`)).spending.amount).toBe('12.50')
    expect((await shared.get<RatiosReport>(`reports/ratios?currency=PHP&today=${TODAY}`)).lines).toEqual([])

    // Nor what is in no account.
    expect((await shared.get<LooseEntryPage>('loose-entries')).items).toEqual([])
    expect(await shared.get<TransactionPage>(`transactions?account=${privateAccount}`)).toMatchObject({ items: [], total: 0 })

    // Budgets, projects and how often a category is used stay with the owner. What was spent on the
    // shared account counts in the months of the member, who has no budget of their own here.
    expect((await shared.get<BudgetList>(`budgets?today=${TODAY}`)).lines).toEqual([])
    expect(await shared.get('budgets/months?from=2030-06&until=2030-06')).toEqual([
      { currency: 'CAD', months: [{ month: '2030-06', spent: '12.50', budget: null }] },
    ])
    expect(await shared.get('projects')).toEqual([])
    expect(await shared.get('favourites/budgets')).toEqual([])
    expect(await shared.get('category-rules')).toEqual([])
    expect((await shared.get<Page<SavedImport>>('imports')).items).toEqual([])
    expect((await shared.get<CategoryDetails[]>('categories')).map(({ id, uses }) => [id, uses])).toEqual([[category, null]])
  })

  /** All tabs of the files in both currencies, without their column names. */
  async function exportedBy(visitor: Visitor) {
    const books = await Promise.all(
      ['CAD', 'PHP'].map(async (currency) => {
        const response = await visitor.request('GET', `export?currency=${currency}&today=${TODAY}`)
        expect(response.status).toBe(200)
        return readWorkbook(Buffer.from(await response.arrayBuffer()))
      }),
    )
    return JSON.stringify(books.flatMap((book) => Object.values(book).flatMap((rows) => rows.slice(1))))
  }

  test('an export holds nothing of the books of another, also not what is shared', async () => {
    // A note placeholder, which the export lists once more by itself.
    const placeholder = await owner.make('POST', 'transactions', transaction(privateAccount, { description: 'Check with the bank', amount: '-3.00', isNote: true }))
    // It is there to be found.
    const ofOwner = await exportedBy(owner)
    for (const text of ['Groceries', 'Corner grocery', 'Check with the bank', '-12.50', '-3.00', 'Private savings']) {
      expect(ofOwner).toContain(text)
    }
    for (const visitor of [shared, member, stranger]) expect(await exportedBy(visitor)).toBe('[]')
    await owner.make('DELETE', `transactions/${placeholder}`, { version: await owner.version(placeholder) })
  })

  test('nobody but the owner can change the books', async () => {
    const before = await everythingFor(owner)
    for (const visitor of [shared, member, stranger]) {
      const own = await visitor.make('POST', 'accounts', { name: 'Own', currency: 'CAD' })
      const ownCategory = await visitor.make('POST', 'categories', {
        code: 'Outflow:Own',
        item: 'Own',
        category: 'Own',
        kind: 'spending',
      })
      const ownTransaction = await visitor.make('POST', 'transactions', transaction(own, { categoryId: null }))
      // The versions as they are, so that only the rights can be what refuses.
      const [ownVersion, splitVersion] = [await visitor.version(ownTransaction), await owner.version(splitPayment)]
      const { version: entryVersion } = await owner.get<LooseEntry>(`loose-entries/${looseEntry}`)
      const versionOf = { [sharedTransaction]: await owner.version(sharedTransaction), [privateTransaction]: await owner.version(privateTransaction) }
      /** The category and notes of a payment as they are, with a note to add. */
      const notesFor = (seen: string | null) => ({
        categoryId: null,
        note: 'Taken',
        partNote: null,
        seen: { categoryId: seen, note: null, partNote: null },
      })
      const changes: [Method, string, object?][] = [
        ['GET', `transactions/${privateTransaction}`],
        ['GET', `transactions/${splitPayment}`],
        ['PUT', `transactions/${privateTransaction}/category-and-notes`, notesFor(category)],
        ['PUT', `transactions/${splitPayment}/category-and-notes`, notesFor(null)],
        ['POST', 'transactions', transaction(privateAccount, { categoryId: null })],
        // One's own account with a category of the owner, and the other way round.
        ['POST', 'transactions', transaction(own)],
        ['PATCH', `transactions/${ownTransaction}`, transaction(own, { version: ownVersion })],
        ['PATCH', `transactions/${ownTransaction}`, transaction(sharedAccount, { categoryId: null, version: ownVersion })],
        ['PATCH', `categories/${category}`, { code: 'X', item: 'X', category: 'X', kind: 'income' }],
        ['DELETE', `categories/${category}`],
        ['PATCH', `budgets/${budget}`, { amount: '1', period: 'yearly' }],
        ['DELETE', `budgets/${budget}`],
        ['POST', 'budgets', { categoryId: category, currency: 'PHP', amount: '1', period: 'monthly' }],
        ['PATCH', `projects/${project}`, { name: 'Taken' }],
        ['DELETE', `projects/${project}`],
        ['POST', `projects/${project}/entries`, ENTRY],
        ['PATCH', `projects/${project}/entries/${entry}`, ENTRY],
        ['DELETE', `projects/${project}/entries/${entry}`],
        ['PUT', `transactions/${privateTransaction}/category`, { categoryId: null }],
        ['POST', 'transactions', transaction(own, { parts: [{ ...PARTS[0], categoryId: category }, PARTS[1]] })],
        ['PUT', `transactions/${privateTransaction}/note`, { note: 'Taken' }],
        ['PUT', `transactions/${splitPayment}/note`, { note: null }],
        ['PUT', `transactions/${splitPayment}/part-note`, { note: null }],
        // The whole payment in one step: split anew, or made one again.
        ['PATCH', `transactions/${splitPayment}`, transaction(privateAccount, { parts: PARTS, version: splitVersion })],
        ['PATCH', `transactions/${splitPayment}`, transaction(own, { categoryId: null, parts: null, version: splitVersion })],
        // One's own payment, but onto the account of the owner, or with the owner's category on a part.
        ['PATCH', `transactions/${ownTransaction}`, transaction(sharedAccount, { parts: PARTS, version: ownVersion })],
        [
          'PATCH',
          `transactions/${ownTransaction}`,
          transaction(own, { parts: [{ ...PARTS[0], categoryId: category }, PARTS[1]], version: ownVersion }),
        ],
        ['POST', 'loose-entries', loose()],
        ['GET', `loose-entries/${looseEntry}`],
        ['PATCH', `loose-entries/${looseEntry}`, loose({ categoryId: null, version: entryVersion })],
        ['DELETE', `loose-entries/${looseEntry}`, { version: entryVersion }],
        ['DELETE', `notes/${looseEntry}`],
        ['POST', `loose-entries/${looseEntry}/move`, { accountId: own, categoryId: null, version: entryVersion }],
        // On the shared account, but not with a category of one's own.
        ['PUT', `transactions/${sharedTransaction}/category`, { categoryId: ownCategory }],
        ['POST', 'imports', newImport(sharedAccount)],
        ['POST', 'imports', newImport(privateAccount)],
        ['POST', 'imports', newImport(own, { rows: [{ ...IMPORTED, categoryId: category }] })],
        ['POST', 'imports/review', { accountId: sharedAccount, rows: [IMPORTED] }],
        ['POST', 'imports/review', { accountId: privateAccount, rows: [IMPORTED] }],
        ['DELETE', `imports/${imported}`],
        ['POST', 'category-rules', { words: 'x', categoryId: category }],
        ['PATCH', `category-rules/${rule}`, { words: 'x', categoryId: ownCategory }],
        ['DELETE', `category-rules/${rule}`],
      ]
      for (const id of [sharedTransaction, privateTransaction]) {
        changes.push(
          ['PATCH', `transactions/${id}`, transaction(sharedAccount, { version: versionOf[id] })],
          ['PATCH', `transactions/${id}`, transaction(own, { categoryId: null, version: versionOf[id] })],
          ['PATCH', `transactions/${id}`, transaction(sharedAccount, { parts: PARTS, version: versionOf[id] })],
          ['DELETE', `transactions/${id}`, { version: versionOf[id] }],
        )
      }
      if (visitor === shared) {
        // On the shared account they may add, but not with a category of their own.
        changes.push(['POST', 'transactions', transaction(sharedAccount, { categoryId: ownCategory })])
      } else {
        changes.push(
          ['POST', 'transactions', transaction(sharedAccount, { categoryId: null })],
          ['POST', 'transactions', transaction(sharedAccount, { parts: PARTS })],
          ['GET', `transactions/${sharedTransaction}`],
          ['PUT', `transactions/${sharedTransaction}/category-and-notes`, notesFor(category)],
          ['PUT', `transactions/${sharedTransaction}/category`, { categoryId: null }],
          ['PUT', `transactions/${sharedTransaction}/category`, { categoryId: category }],
          ['PUT', `transactions/${sharedTransaction}/note`, { note: 'Taken' }],
        )
      }
      for (const [method, path, body] of changes) {
        const response = await visitor.request(method, path, body)
        expect([response.status, await response.text()], `${method} ${path}`).toEqual([404, '{"error":"not_found"}'])
      }
      await visitor.make('DELETE', `accounts/${own}`)
      await visitor.make('DELETE', `categories/${ownCategory}`)
    }
    expect(await everythingFor(owner)).toBe(before)
  })

  test('on a shared account, a member can set the category, and there is no note on the account to write', async () => {
    const categoryOf = async () =>
      (await owner.get<TransactionPage>('transactions')).items.find(({ id }) => id === sharedTransaction)!.categoryId
    await shared.make('PUT', `transactions/${sharedTransaction}/category`, { categoryId: null })
    expect(await categoryOf()).toBeNull()
    await shared.make('PUT', `transactions/${sharedTransaction}/category`, { categoryId: category })
    expect(await categoryOf()).toBe(category)

    // Notes go on payments now: there is no way left to write one on the account, for nobody.
    for (const visitor of [owner, shared]) {
      expect((await visitor.request('POST', 'notes', note(sharedAccount))).status).toBe(404)
    }
    // What is in no account stays with who wrote it.
    const secret = await shared.make('POST', 'loose-entries', loose({ categoryId: null }))
    const { version } = await shared.get<LooseEntry>(`loose-entries/${secret}`)
    expect((await owner.get<LooseEntryPage>('loose-entries')).items.map(({ id }) => id)).not.toContain(secret)
    expect((await owner.request('GET', `loose-entries/${secret}`)).status).toBe(404)
    expect((await owner.request('DELETE', `loose-entries/${secret}`, { version })).status).toBe(404)
    await shared.make('DELETE', `loose-entries/${secret}`, { version })
  })

  test('on a shared account, a member can add a transaction, which belongs to the owner', async () => {
    const add = (visitor: Visitor, body: object) => visitor.request('POST', 'transactions', body)
    const response = await add(shared, transaction(sharedAccount, { description: 'Bakery by the member', note: 'For us' }))
    expect(response.status).toBe(201)
    const { id } = (await response.json()) as { id: string }

    const forOwner = (await owner.get<TransactionPage>('transactions')).items.find((item) => item.id === id)!
    expect(forOwner).toMatchObject({ description: 'Bakery by the member', isMine: true, categoryId: category, note: 'For us' })
    expect(forOwner.addedBy).toMatch(/^shared/)
    expect(forOwner.noteBy).toMatch(/^shared/)
    const forMember = await shared.get<SharedPayment>(`transactions/${id}`)
    expect(forMember).toMatchObject({ isMine: false, note: 'For us' })
    expect(forMember.addedBy).toMatch(/^shared/)
    const { rows } = await t.owner.query('select owner_id, author_id from ekakeibo.transactions where id = $1', [id])
    expect(rows).toEqual([{ owner_id: owner.id, author_id: shared.id }])
    // What the owner adds has no author.
    expect((await owner.get<TransactionPage>('transactions')).items.find((item) => item.id === sharedTransaction)).not.toHaveProperty('addedBy')

    // Not on the other account, not split, and nobody else at all.
    expect((await add(shared, transaction(privateAccount, { categoryId: null }))).status).toBe(404)
    const split = await add(shared, transaction(sharedAccount, { parts: PARTS }))
    expect([split.status, await split.json()]).toEqual([403, { error: 'not_the_owner' }])
    for (const visitor of [member, stranger]) {
      expect((await add(visitor, transaction(sharedAccount, { categoryId: null }))).status).toBe(404)
    }
    // Having added it gives no right to change or delete it.
    const version = await owner.version(id)
    for (const [method, path, body] of [
      ['PATCH', `transactions/${id}`, transaction(sharedAccount, { version })],
      ['PATCH', `transactions/${id}`, transaction(sharedAccount, { parts: PARTS, version })],
      ['DELETE', `transactions/${id}`, { version }],
      ['PUT', `transactions/${id}/split`, { parts: PARTS, version }],
    ] as [Method, string, object][]) {
      expect((await shared.request(method, path, body)).status, `${method} ${path}`).toBe(404)
    }
    await owner.make('DELETE', `transactions/${id}`, { version })

    // And no longer once the owner ends the share.
    const account = await owner.make('POST', 'accounts', { name: 'Trip', currency: 'CAD' })
    const share = `accounts/${account}/shares/${group}/${shared.id}`
    await owner.make('PUT', share)
    expect((await add(shared, transaction(account))).status).toBe(201)
    await owner.make('DELETE', share)
    expect((await add(shared, transaction(account))).status).toBe(404)
    expect((await owner.get<TransactionPage>(`transactions?account=${account}`)).total).toBe(1)
    await owner.make('DELETE', `accounts/${account}`)
  })

  test('on a shared account, a member can add a plain note placeholder, and cannot change or split it', async () => {
    const add = (visitor: Visitor, body: object) => visitor.request('POST', 'transactions', body)
    const response = await add(shared, transaction(sharedAccount, { description: 'Bakery, to come', isNote: true }))
    expect(response.status).toBe(201)
    const { id } = (await response.json()) as { id: string }

    expect(await shared.get<SharedPayment>(`transactions/${id}`)).toMatchObject({ isMine: false, isNote: true, splitsToAdjust: false })
    const open = (visitor: Visitor) => visitor.get<TransactionPage>('transactions?notes=open')
    for (const visitor of [owner, shared]) expect((await open(visitor)).items.map((item) => item.id)).toEqual([id])
    expect((await open(owner)).items[0]!.addedBy).toMatch(/^shared/)
    for (const visitor of [member, stranger]) expect((await open(visitor)).items).toEqual([])
    const tagged = async () =>
      (await t.owner.query<Record<string, unknown>>('select owner_id, author_id, is_note from ekakeibo.transactions where id = $1', [id])).rows
    expect(await tagged()).toEqual([{ owner_id: owner.id, author_id: shared.id, is_note: true }])

    // Not already split, not on the other account, and nobody else at all.
    const split = await add(shared, transaction(sharedAccount, { isNote: true, parts: PARTS }))
    expect([split.status, await split.json()]).toEqual([403, { error: 'not_the_owner' }])
    expect((await add(shared, transaction(privateAccount, { categoryId: null, isNote: true }))).status).toBe(404)
    for (const visitor of [member, stranger]) {
      expect((await add(visitor, transaction(sharedAccount, { categoryId: null, isNote: true }))).status).toBe(404)
    }
    // Having added it gives no right to change it, to take the tag away, to split or to delete it.
    const version = await owner.version(id)
    for (const [method, path, body] of [
      ['PATCH', `transactions/${id}`, transaction(sharedAccount, { isNote: false, version })],
      ['PATCH', `transactions/${id}`, transaction(sharedAccount, { isNote: true, parts: PARTS, version })],
      ['PUT', `transactions/${id}/split`, { parts: PARTS, version }],
      ['GET', `transactions/${id}/split`],
      ['DELETE', `transactions/${id}`, { version }],
    ] as [Method, string, object?][]) {
      expect((await shared.request(method, path, body)).status, `${method} ${path}`).toBe(404)
    }
    expect(await tagged()).toEqual([{ owner_id: owner.id, author_id: shared.id, is_note: true }])

    // The owner can, as with everything on the account.
    await owner.make('PATCH', `transactions/${id}`, transaction(sharedAccount, { isNote: false, version }))
    expect((await open(owner)).items).toEqual([])
    await owner.make('DELETE', `transactions/${id}`, { version: await owner.version(id) })
  })

  test('a shared account counts in the budgets of the member, until the share ends', async () => {
    // The same code as the category of the owner, written differently.
    const own = await member.make('POST', 'categories', {
      code: 'outflow:GROCERIES',
      item: 'Food shopping',
      category: 'Living',
      kind: 'spending',
    })
    await member.make('POST', 'budgets', { categoryId: own, currency: 'CAD', amount: '50.00', period: 'monthly' })
    const used = async () => (await member.get<BudgetList>(`budgets?today=${TODAY}`)).lines.map((line) => line.used)
    const spent = async () =>
      (await member.get<BudgetMonths[]>('budgets/months?from=2030-06&until=2030-06'))
        .filter(({ currency }) => currency === 'CAD')
        .map(({ months }) => months[0]!.spent)
    expect([await used(), await spent()]).toEqual([['0.00'], ['0.00']])

    const account = await owner.make('POST', 'accounts', { name: 'Trip', currency: 'CAD' })
    const share = `accounts/${account}/shares/${group}/${member.id}`
    await owner.make('PUT', share)
    await owner.make('POST', 'transactions', transaction(account))
    await member.make('POST', 'transactions', transaction(account, { amount: '-4.00' }))
    // Without a category: spending of the month, but in no budget.
    await member.make('POST', 'transactions', transaction(account, { amount: '-1.00', categoryId: null }))
    expect([await used(), await spent()]).toEqual([['16.50'], ['17.50']])

    await owner.make('DELETE', share)
    expect([await used(), await spent()]).toEqual([['0.00'], ['0.00']])
    await owner.make('DELETE', `accounts/${account}`)
    await member.make('DELETE', `categories/${own}`)
  })

  test('on a shared account, a member can add a note to a payment, and change only their own', async () => {
    const id = await owner.make('POST', 'transactions', transaction(sharedAccount, { parts: PARTS }))
    const rowFor = async (visitor: Visitor) =>
      (await visitor.get<TransactionPage>('transactions')).items.find((item) => item.id === id)!
    const set = async (visitor: Visitor, path: string, note: string | null) =>
      (await visitor.request('PUT', `transactions/${id}/${path}`, { note })).status

    // The part has a note of the owner, the payment has none yet.
    expect(await set(shared, 'part-note', 'Taken')).toBe(404)
    expect(await set(shared, 'part-note', null)).toBe(404)
    expect(await set(shared, 'note', 'Was this for us?')).toBe(204)
    expect(await rowFor(shared)).toMatchObject({ note: 'Was this for us?', partNote: 'Oat biscuits' })
    expect((await rowFor(shared)).noteBy).toBeUndefined()
    expect((await rowFor(shared)).partNoteBy).toMatch(/^owner/)
    expect((await rowFor(owner)).noteBy).toMatch(/^shared/)
    // It stays theirs, whatever the owner does with the parts.
    const { parts } = await owner.get<Split>(`transactions/${id}/split`)
    await owner.make('PUT', `transactions/${id}/split`, {
      parts: [...parts.slice(0, 1), { amount: '-0.50', categoryId: null }],
      version: await owner.version(id),
    })
    const { items } = await owner.get<TransactionPage>(`transactions?account=${sharedAccount}&search=for us`)
    expect(items.map(({ noteBy }) => noteBy?.split('-')[0])).toEqual(['shared', 'shared'])
    expect(await set(shared, 'note', 'For all of us')).toBe(204)

    // The owner may change every note on their account, and then it is no longer the member's.
    expect(await set(owner, 'note', 'Yes, for all')).toBe(204)
    expect(await set(shared, 'note', null)).toBe(404)
    expect(await rowFor(shared)).toMatchObject({ note: 'Yes, for all' })
    expect(await set(owner, 'note', null)).toBe(204)
    await owner.make('DELETE', `transactions/${id}`, { version: await owner.version(id) })
  })

  test('looking through a file tells nobody about the rules, merchants and transactions of others', async () => {
    const rows = [IMPORTED, { date: '2030-06-10', description: 'Corner grocery', amount: '-12.50' }]
    const review = (visitor: Visitor, accountId: string) =>
      visitor.request('POST', 'imports/review', { accountId, rows }).then((response) => response.json() as Promise<ReviewedRow[]>)
    expect(await review(owner, privateAccount)).toMatchObject([
      { duplicate: { kind: 'duplicate' }, categoryId: category, because: 'rule' },
      { duplicate: { kind: 'duplicate' }, categoryId: category, because: 'merchant' },
    ])
    for (const visitor of [shared, member, stranger]) {
      const own = await visitor.make('POST', 'accounts', { name: 'Own', currency: 'CAD' })
      for (const row of await review(visitor, own)) {
        expect(row).toMatchObject({ duplicate: null, categoryId: null, because: null })
      }
      // Knowing the id of an import of somebody else neither changes that one nor saves anything.
      const response = await visitor.request('POST', 'imports', newImport(own, { id: imported }))
      expect(response.status).toBe(409)
      expect((await visitor.get<TransactionPage>(`transactions?account=${own}`)).total).toBe(0)
      await visitor.make('DELETE', `accounts/${own}`)
    }
  })

  test('what a member could see and do ends with the share', async () => {
    const account = await owner.make('POST', 'accounts', { name: 'Trip', currency: 'CAD' })
    const share = `accounts/${account}/shares/${group}/${member.id}`
    await owner.make('PUT', share)
    const id = await owner.make('POST', 'transactions', transaction(account))
    await member.make('PUT', `transactions/${id}/note`, { note: 'By the member' })
    await member.make('PUT', 'favourites/cash-flow', { favourites: [{ categoryId: category, currency: 'CAD' }] })
    expect(await everythingFor(member)).toContain(id)

    await owner.make('DELETE', share)
    const after = await everythingFor(member)
    for (const gone of [id, category]) expect(after).not.toContain(gone)
    expect((await member.request('PUT', `transactions/${id}/category`, { categoryId: null })).status).toBe(404)
    expect((await member.request('PUT', `transactions/${id}/note`, { note: null })).status).toBe(404)
    await owner.make('DELETE', `accounts/${account}`)
  })

  test('nobody can make a favourite of a category that they do not see', async () => {
    for (const visitor of [member, stranger]) {
      await visitor.make('PUT', 'favourites/budgets', { favourites: [{ categoryId: category, currency: 'CAD' }] })
      expect(await visitor.get('favourites/budgets')).toEqual([])
      const { rows } = await t.owner.query('select 1 from ekakeibo.favourites where person_id = $1 and list = $2', [
        visitor.id,
        'budgets',
      ])
      expect(rows).toEqual([])
    }
  })

  test('nobody but the owner can change an account or its shares', async () => {
    for (const visitor of [shared, member, stranger]) {
      for (const account of [sharedAccount, privateAccount]) {
        for (const [method, path, body] of [
          ['PATCH', `accounts/${account}`, { name: 'Taken' }],
          ['DELETE', `accounts/${account}`],
          ['PUT', `accounts/${account}/shares/${group}/${visitor.id}`],
          ['PUT', `accounts/${account}/shares/${group}/${member.id}`],
          ['DELETE', `accounts/${account}/shares/${group}/${shared.id}`],
        ] as [Method, string, object?][]) {
          const response = await visitor.request(method, path, body)
          expect(response.status, `${method} ${path}`).toBe(404)
        }
      }
    }
    expect((await accountsOf(owner)).map((account) => [account.name, account.shares.length])).toEqual([
      ['Private savings', 0],
      ['Shared chequing', 1],
    ])
  })

  test('nobody but the manager can change a group', async () => {
    for (const visitor of [shared, member, stranger]) {
      for (const [method, path, body] of [
        ['PATCH', `groups/${group}`, { name: 'Taken' }],
        ['DELETE', `groups/${group}`],
        ['DELETE', `groups/${group}/members/${owner.id}`],
        ['DELETE', `groups/${group}/members/${visitor === shared ? member.id : shared.id}`],
        ['POST', `groups/${group}/invitations`, { email: 'friend@example.com' }],
        ['DELETE', `invitations/${invitation}`],
        ['POST', `invitations/${invitation}/accept`],
      ] as [Method, string, object?][]) {
        const response = await visitor.request(method, path, body)
        expect(response.status, `${method} ${path}`).toBe(404)
      }
    }
    const [seen] = await owner.get<Group[]>('groups')
    expect(seen!.name).toBe('Household')
    expect(seen!.members).toHaveLength(3)
    expect(seen!.invitations).toHaveLength(1)
  })

  test('"not yours" and "does not exist" get the same answer', async () => {
    const answers = await Promise.all(
      [privateAccount, randomUUID(), 'no-id'].map(async (id) => {
        const response = await member.request('DELETE', `accounts/${id}`)
        return [response.status, await response.text()]
      }),
    )
    expect(new Set(answers.map(String)).size).toBe(1)
  })

  test('an account cannot be shared outside a common group, or with oneself', async () => {
    const elsewhere = await stranger.make('POST', 'groups', { name: 'Elsewhere' })
    for (const [inGroup, person] of [
      [group, stranger.id],
      [elsewhere, stranger.id],
      [elsewhere, shared.id],
      [group, owner.id],
    ]) {
      const response = await owner.request('PUT', `accounts/${privateAccount}/shares/${inGroup}/${person}`)
      expect(response.status).toBe(404)
    }
  })

  test('taking a share back works at once', async () => {
    const account = await owner.make('POST', 'accounts', { name: 'Trip', currency: 'USD' })
    const share = `accounts/${account}/shares/${group}/${member.id}`
    await owner.make('PUT', share)
    await owner.make('PUT', share)
    expect(await accountsOf(member)).toHaveLength(1)
    await owner.make('DELETE', share)
    expect(await accountsOf(member)).toEqual([])
    await owner.make('DELETE', `accounts/${account}`)
  })

  test.each(['leaves', 'is removed', 'loses the group'])('shares end in both directions when a member %s', async (how) => {
    const manager = await t.person('manager')
    const guest = await t.person('guest')
    const trip = await manager.make('POST', 'groups', { name: 'Trip' })
    await join(manager, trip, guest)
    const theirs = await manager.make('POST', 'accounts', { name: 'Kitty', currency: 'CAD' })
    const own = await guest.make('POST', 'accounts', { name: 'Wallet', currency: 'CAD' })
    await manager.make('PUT', `accounts/${theirs}/shares/${trip}/${guest.id}`)
    await guest.make('PUT', `accounts/${own}/shares/${trip}/${manager.id}`)
    expect(await accountsOf(guest)).toHaveLength(2)
    expect(await accountsOf(manager)).toHaveLength(2)

    if (how === 'loses the group') await manager.make('DELETE', `groups/${trip}`)
    else await (how === 'leaves' ? guest : manager).make('DELETE', `groups/${trip}/members/${guest.id}`)
    expect((await accountsOf(guest)).map((account) => account.id)).toEqual([own])
    expect((await accountsOf(manager)).map((account) => account.id)).toEqual([theirs])

    // Coming back does not bring an old share back.
    if (how !== 'loses the group') {
      await join(manager, trip, guest)
      expect(await accountsOf(guest)).toHaveLength(1)
    }
  })

  test('the manager cannot leave a group without a manager', async () => {
    expect((await owner.request('DELETE', `groups/${group}/members/${owner.id}`)).status).toBe(404)
  })

  test('only the invited person can accept, once, and joining shows no account', async () => {
    const guest = await t.person('invited')
    const email = await emailOf(guest)
    // Written differently, it is still the same address.
    const id = await owner.make('POST', `groups/${group}/invitations`, { email: ` ${email.toUpperCase()} ` })
    expect(await guest.get<Invitation[]>('invitations')).toEqual([{ id, groupName: 'Household', invitedBy: expect.any(String) as string }])
    expect((await stranger.request('POST', `invitations/${id}/accept`)).status).toBe(404)
    await guest.make('POST', `invitations/${id}/accept`)
    expect((await guest.request('POST', `invitations/${id}/accept`)).status).toBe(404)
    expect(await accountsOf(guest)).toEqual([])
    expect((await owner.request('POST', `groups/${group}/invitations`, { email })).status).toBe(409)
    await guest.make('DELETE', `groups/${group}/members/${guest.id}`)
  })

  test('an invitation can be declined, taken back and becomes too old', async () => {
    const guest = await t.person('invited')
    const invite = async () => owner.make('POST', `groups/${group}/invitations`, { email: await emailOf(guest) })
    await guest.make('DELETE', `invitations/${await invite()}`)
    expect(await guest.get('invitations')).toEqual([])

    await owner.make('DELETE', `invitations/${await invite()}`)
    expect(await guest.get('invitations')).toEqual([])

    const old = await invite()
    await t.owner.query(`update ekakeibo.invitations set expires_at = now() where id = $1`, [old])
    expect(await guest.get('invitations')).toEqual([])
    expect((await guest.request('POST', `invitations/${old}/accept`)).status).toBe(404)
    // Inviting again replaces the old one.
    await guest.make('POST', `invitations/${await invite()}/accept`)
    await owner.make('DELETE', `groups/${group}/members/${guest.id}`)
  })

  test('refuses what is not a name, an address or an offered currency', async () => {
    for (const [path, body, error] of [
      ['accounts', { name: ' ', currency: 'CAD' }, 'invalid_name'],
      ['accounts', { name: 'x'.repeat(81), currency: 'CAD' }, 'invalid_name'],
      ['accounts', { name: 'a\0b', currency: 'CAD' }, 'invalid_name'],
      ['accounts', { name: 'X', currency: 'XXX' }, 'invalid_currency'],
      ['accounts', { name: 'X' }, 'invalid_currency'],
      ['accounts', [], 'invalid_body'],
      [`groups/${group}/invitations`, { email: 'nobody' }, 'invalid_email'],
    ] as [string, object, string][]) {
      const response = await owner.request('POST', path, body)
      expect([response.status, await response.json()]).toEqual([400, { error }])
    }
  })
  test('transfers, splits and suggested rules are for the owner of the books alone', async () => {
    const account = (name: string) => owner.make('POST', 'accounts', { name, currency: 'CAD' })
    const [from, to] = [await account('Jar'), await account('Vault of the owner')]
    const share = (id: string) => `accounts/${id}/shares/${group}/${shared.id}`
    await owner.make('PUT', share(from))
    const add = (accountId: string, amount: string, description: string) =>
      owner.make('POST', 'transactions', transaction(accountId, { amount, description, categoryId: null }))
    const out = await add(from, '-77.00', 'Harbour Books 1')
    const into = await add(to, '77.00', 'Into the vault')
    const bought = await add(from, '-9.00', 'Harbour Books 2')
    const other = await add(from, '-8.00', 'Harbour Books 3')
    const parts = [
      { id: other, amount: '-5.00', categoryId: null },
      { amount: '-3.00', categoryId: category },
    ]
    for (const id of [bought, out]) await owner.make('PUT', `transactions/${id}/category`, { categoryId: category })

    const nothingFor = async (visitor: Visitor) => {
      expect(await visitor.get('transfer-suggestions'), 'transfers').toEqual([])
      expect(await visitor.get('rule-suggestions'), 'rules').toEqual([])
      const [ofOut, ofOther] = [await owner.version(out), await owner.version(other)]
      const changes: [Method, string, object?][] = [
        ['GET', `transactions/${out}/transfer-candidates`],
        ['PUT', `transactions/${out}/transfer`, { transactionId: into }],
        ['DELETE', `transactions/${out}/transfer`, { version: ofOut }],
        ['POST', 'transfer-suggestions/dismiss', { outId: out, inId: into }],
        ['GET', `transactions/${other}/split`],
        ['PUT', `transactions/${other}/split`, { parts, version: ofOther }],
        ['DELETE', `transactions/${other}/split`, { version: ofOther }],
        ['POST', 'rule-suggestions/dismiss', { words: 'harbour books', categoryId: category }],
      ]
      for (const [method, path, body] of changes) {
        const response = await visitor.request(method, path, body)
        expect([response.status, await response.text()], `${method} ${path}`).toEqual([404, '{"error":"not_found"}'])
      }
    }
    for (const visitor of [shared, member, stranger]) await nothingFor(visitor)
    expect(await owner.get('transfer-suggestions')).toHaveLength(1)
    expect(await owner.get('rule-suggestions')).toHaveLength(1)

    // Nobody can make their own money and that of the owner two sides of a transfer.
    for (const visitor of [shared, member, stranger]) {
      const own = await visitor.make('POST', 'accounts', { name: 'Own', currency: 'CAD' })
      const mine = await visitor.make('POST', 'transactions', transaction(own, { amount: '77.00', categoryId: null }))
      for (const [one, two] of [
        [mine, out],
        [out, mine],
      ]) {
        const response = await visitor.request('PUT', `transactions/${one}/transfer`, { transactionId: two })
        expect(response.status).toBe(404)
      }
      expect(await visitor.get(`transactions/${mine}/transfer-candidates`)).toEqual([])
      await visitor.make('DELETE', `accounts/${own}`)
    }

    await owner.make('PUT', `transactions/${out}/transfer`, { transactionId: into })
    await owner.make('PUT', `transactions/${other}/split`, { parts, version: await owner.version(other) })
    for (const visitor of [shared, member, stranger]) await nothingFor(visitor)
    // With one side shared: that it is a transfer, and nothing about the other side.
    const side = async () =>
      (await shared.get<TransactionPage>(`transactions?account=${from}`)).items.find(({ id }) => id === out)!
    expect((await side()).transfer).toEqual({ other: null })
    const seen = await everythingFor(shared)
    for (const hidden of [to, into, 'Vault of the owner', 'Into the vault']) expect(seen).not.toContain(hidden)
    await owner.make('PUT', share(to))
    expect((await side()).transfer!.other).toMatchObject({ accountName: 'Vault of the owner' })
    // Seeing both sides still does not let a member change anything about them.
    await nothingFor(shared)

    for (const id of [from, to]) await owner.make('DELETE', `accounts/${id}`)
  })
})
