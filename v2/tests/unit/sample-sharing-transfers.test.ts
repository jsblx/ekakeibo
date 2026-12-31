import { describe, expect, test } from 'vitest'
import { daysBetween } from '../../app/data/dates.ts'
import { negate, signOf } from '../../app/data/money.ts'
import { SAMPLE_PERSON } from '../../app/data/sample/sharing.ts'
import { createSampleSource } from '../../app/data/sample/source.ts'

// A fixed day, so that the made-up data is the same in every run.
const TODAY = '2030-06-15'
const source = () => createSampleSource({ today: TODAY })

/** Every transaction of the sample books. */
async function allTransactions() {
  const data = source()
  const all = []
  let cursor: string | undefined
  do {
    const page = await data.listTransactions({ cursor })
    all.push(...page.items)
    cursor = page.nextCursor ?? undefined
  } while (cursor)
  return all
}

describe('accounts and sharing', () => {
  test('the accounts are those of the sample books, all but one owned by the sample person, with their balances', async () => {
    const data = source()
    const accounts = await data.listAccountDetails()
    const { balances } = await data.getAccountSummary({ month: TODAY.slice(0, 7) })
    expect(accounts.map(({ id, name, currency }) => ({ id, name, currency }))).toEqual(
      (await data.listAccounts()).map(({ id, name, currency }) => ({ id, name, currency })),
    )
    for (const account of accounts) {
      expect(account).toMatchObject(
        account.id === 'joint'
          ? { name: 'Joint Household', ownerId: 'robin', ownerName: 'Robin Sample', isMine: false, shares: [] }
          : { ownerId: SAMPLE_PERSON.id, ownerName: SAMPLE_PERSON.name, isMine: true },
      )
      expect(account.openingBalance).toMatch(/^\d+\.\d\d$/)
      expect(account.balance).toBe(balances.find(({ accountId }) => accountId === account.id)!.balance)
    }
  })

  test('one group has the sample person, who manages it, one other member and an open invitation', async () => {
    const groups = await source().listGroups()
    expect(groups).toHaveLength(1)
    const [group] = groups
    expect(group).toMatchObject({ name: 'Household', isManager: true })
    expect(group!.members).toHaveLength(2)
    expect(group!.members[0]).toEqual({ ...SAMPLE_PERSON, isManager: true })
    expect(group!.members[1]).toMatchObject({ isManager: false })
    expect(group!.invitations).toHaveLength(1)
  })

  test('exactly one account is shared, with the other member of the group', async () => {
    const data = source()
    const [group] = await data.listGroups()
    const shared = (await data.listAccountDetails()).filter(({ shares }) => shares.length)
    expect(shared).toHaveLength(1)
    expect(shared[0]!.shares).toEqual([{ groupId: group!.id, personId: group!.members[1]!.id }])
  })

  test('one invitation is open for the sample person', async () => {
    const invitations = await source().listInvitations()
    expect(invitations).toHaveLength(1)
    expect(invitations[0]!.groupName).not.toBe('')
    expect(invitations[0]!.invitedBy).not.toBe('')
  })

  test('every address is at example.com', async () => {
    const data = source()
    const [group] = await data.listGroups()
    const addresses = [SAMPLE_PERSON.email, ...group!.members.map(({ email }) => email), ...group!.invitations.map(({ email }) => email)]
    expect(addresses).toHaveLength(4)
    for (const address of addresses) expect(address).toMatch(/^[a-z.]+@example\.com$/)
  })

  test('a change and signing out resolve and leave everything as it was', async () => {
    const data = source()
    const before = [await data.listAccountDetails(), await data.listGroups(), await data.listInvitations()]
    await data.change({ method: 'DELETE', path: 'groups/household' }, { 'Idempotency-Key': 'key' })
    await data.change({ method: 'PATCH', path: 'me', body: { name: 'Somebody Else' } }, {})
    await data.change({ method: 'POST', path: 'invitations/invitation-1/accept' }, {})
    await data.signOut('sign-out')
    await data.signOut('sign-out-everywhere')
    expect([await data.listAccountDetails(), await data.listGroups(), await data.listInvitations()]).toEqual(before)
  })
})

describe('transfers', () => {
  test('as many pairs are suggested as Home counts', async () => {
    const data = source()
    expect(await data.listTransferSuggestions()).toHaveLength((await data.countSuggestions()).pairs)
    expect((await data.countSuggestions()).pairs).toBe(1)
  })

  test('the pair is two transactions of the books: the same amount out of one account and into another', async () => {
    const [pair] = await source().listTransferSuggestions()
    const all = await allTransactions()
    const out = all.find(({ id }) => id === pair!.out.id)!
    const into = all.find(({ id }) => id === pair!.in.id)!
    for (const [side, t] of [[pair!.out, out], [pair!.in, into]] as const) {
      expect(side).toEqual({ id: t.id, date: t.date, description: t.description, accountName: t.accountName, money: t.money })
    }
    expect(signOf(out.money.amount)).toBe(-1)
    expect(into.money).toEqual({ amount: negate(out.money.amount), currency: out.money.currency })
    expect(into.accountId).not.toBe(out.accountId)
  })

  test('the other sides offered for a payment are on other accounts, the other way, close in time', async () => {
    const data = source()
    const all = await allTransactions()
    const [pair] = await data.listTransferSuggestions()
    for (const one of [all[0]!, all.find(({ id }) => id === pair!.out.id)!]) {
      const found = await data.listTransferCandidates(one.id, '')
      expect(found.length).toBeGreaterThan(0)
      for (const side of found) {
        const t = all.find(({ id }) => id === side.id)!
        expect(t.accountId).not.toBe(one.accountId)
        expect(signOf(side.money.amount)).toBe(-signOf(one.money.amount))
        expect(Math.abs(daysBetween(side.date, one.date))).toBeLessThanOrEqual(14)
      }
    }
    const onOne = await data.listTransferCandidates(all[0]!.id, 'peso')
    expect(onOne.length).toBeGreaterThan(0)
    expect(new Set(onOne.map(({ accountName }) => accountName))).toEqual(new Set(['Peso Savings']))
  })

  test('a payment is read as it is in the list, whole', async () => {
    const data = source()
    const all = await allTransactions()
    const t = all.find((one) => !one.splitId)
    expect(await data.getSplit(t!.id)).toEqual({
      date: t!.date,
      description: t!.description,
      accountId: t!.accountId,
      accountName: t!.accountName,
      money: t!.money,
      note: null,
      isNote: false,
      splitsToAdjust: false,
      parts: [{ id: t!.id, amount: t!.money.amount, categoryId: t!.categoryId, note: null, isTransfer: false }],
      version: 'sample',
    })
    expect(await data.getSharedPayment(t!.id)).toMatchObject({ id: t!.id, description: t!.description, money: t!.money })
    // One that is split is read with all its parts, from any of them.
    const part = all.find((one) => one.splitId)!
    expect(await data.getSplit(part.id)).toMatchObject({
      money: { amount: part.split!.amount, currency: part.money.currency },
      isNote: part.isNote,
      parts: part.allParts,
    })
  })

  test('an entry that is in no account is read as it is in the list', async () => {
    const data = source()
    const [entry] = (await data.listLooseEntries({})).items
    expect(await data.getLooseEntry(entry!.id)).toEqual(entry)
  })

  test('what is asked for by an unknown id is answered with a record of the books all the same', async () => {
    const data = source()
    expect((await data.getSplit('nothing')).parts.length).toBeGreaterThan(0)
    expect((await data.getLooseEntry('nothing')).description).not.toBe('')
    expect((await data.getSharedPayment('nothing')).description).not.toBe('')
    expect(Array.isArray(await data.listTransferCandidates('nothing', ''))).toBe(true)
  })
})
