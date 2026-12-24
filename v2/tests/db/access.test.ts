import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import type { AccountDetails, Group, Invitation } from '../../app/data/sharing-types.ts'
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

  beforeAll(async () => {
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
  })
  afterAll(() => t?.drop())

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
  ]

  test('a signed-out visitor gets nothing from any route', async () => {
    // So that a new route cannot be forgotten here.
    const known = new Set(requests().map(([method, path]) => `${method} ${path.split('/')[0]} ${path.split('/').length}`))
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
})
