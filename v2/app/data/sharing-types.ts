import type { Account } from './types.ts'

/** What the server says about people, groups and who sees which account. */

export interface Person {
  id: string
  name: string
  email: string
}

export interface SessionInfo {
  /** Null when signed out. */
  person: Person | null
  /** Where to sign in, or null if this server has no way to. */
  signInUrl: string | null
}

export interface GroupMember extends Person {
  isManager: boolean
}

export interface Group {
  id: string
  name: string
  /** Whether the person asking manages it. */
  isManager: boolean
  members: GroupMember[]
  /** Open invitations. Only the manager gets them. */
  invitations: { id: string; email: string }[]
}

/** An invitation for the person asking. */
export interface Invitation {
  id: string
  groupName: string
  invitedBy: string
}

/** An account is shared with one person at a time, through a group that both belong to. */
export interface Share {
  groupId: string
  personId: string
}

export interface AccountDetails extends Account {
  ownerName: string
  /** What was on it before the first transaction. */
  openingBalance: string
  /** After all transactions. */
  balance: string
  /** Only for an account of one's own. */
  shares: Share[]
}
