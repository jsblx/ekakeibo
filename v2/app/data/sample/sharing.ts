/**
 * Made-up people, one group and who sees which account of the sample books. Nobody here is real:
 * the names are invented and every address is at example.com.
 */
import { fromMinorUnits } from '../money.ts'
import type { AccountDetails, Group, Invitation, Person } from '../sharing-types.ts'
import type { Transaction } from '../types.ts'
import { ACCOUNTS, OPENING } from './records.ts'

/** Who the sample books belong to: the `ownerId` of their accounts, but for the one that is shared with them. */
export const SAMPLE_PERSON: Person = { id: 'me', name: 'Sample Person', email: 'sample.person@example.com' }

const OTHER = { id: 'robin', name: 'Robin Sample', email: 'robin.sample@example.com' }

const HOUSEHOLD: Group = {
  id: 'household',
  name: 'Household',
  isManager: true,
  members: [
    { ...SAMPLE_PERSON, isManager: true },
    { ...OTHER, isManager: false },
  ],
  invitations: [{ id: 'invited-1', email: 'alex.sample@example.com' }],
}

/** The account that the household sees. */
const SHARED = 'chequing'

const INVITATIONS: Invitation[] = [{ id: 'invitation-1', groupName: 'Lake cabin', invitedBy: 'Kim Sample' }]

/** `transactions` newest first, each with the balance after it. */
export function sampleSharing(transactions: Transaction[]): {
  accounts: AccountDetails[]
  groups: Group[]
  invitations: Invitation[]
} {
  const accounts = ACCOUNTS.map((account): AccountDetails => {
    const openingBalance = fromMinorUnits(OPENING[account.id] ?? 0n, 2)
    return {
      ...account,
      ownerName: account.ownerName ?? SAMPLE_PERSON.name,
      openingBalance,
      balance: transactions.find((t) => t.accountId === account.id)?.balance ?? openingBalance,
      shares: account.id === SHARED ? [{ groupId: HOUSEHOLD.id, personId: OTHER.id }] : [],
    }
  })
  return { accounts, groups: [HOUSEHOLD], invitations: INVITATIONS }
}
