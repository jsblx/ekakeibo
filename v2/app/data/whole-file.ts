import { addAmounts } from './money.ts'

/**
 * The file that holds all books of one person, to load into a blank system. What the server writes
 * and what the app reads have to agree on is here.
 *
 * Rows keep their own ids, so that the links between them stay valid. People are named by their
 * lower-case Google address, never by id. Money is decimal text, days are YYYY-MM-DD, moments are
 * ISO 8601 in UTC.
 */

export const FORMAT_NAME = 'ekakeibo-books'
/** No older version exists. Any other is refused. */
export const FORMAT_VERSION = 1
export const WHOLE_FILE_TYPE = 'application/json'

export const wholeFileName = (today: string) => `ekakeibo-books-${today}.json`

/** Said in the file itself, and on the page. */
export const CONTAINS =
  'Everything one person owns in eKakeibo: accounts with currency and opening balance, categories, ' +
  'transactions with their splits, transfers, comments and note placeholders, entries that are in no account, ' +
  'budgets and their history by month, projects and their entries, favourites, the record of each bank file ' +
  'that was imported, category rules, dismissed suggestions, the groups the person belongs to with every member, ' +
  'open invitations the person sent, and who the person shares their own accounts with. ' +
  'Not inside: accounts that others share with this person, net worth holdings, preferences kept on a device, ' +
  'the bank files themselves, who is signed in, the sign-in log, the list of who may sign in, ' +
  'and any password, secret or key.'

export interface FilePerson {
  email: string
  name: string
}

export interface FileAccount {
  id: string
  name: string
  currency: string
  openingBalance: string
  createdAt: string
}

export interface FileCategory {
  id: string
  code: string
  item: string
  category: string
  kind: 'income' | 'spending'
  createdAt: string
}

/** In the order they have within a day. */
export interface FileTransaction {
  id: string
  accountId: string
  categoryId: string | null
  date: string
  description: string
  amount: string
  /** The address of the member who wrote it. Null: the owner of the account did. */
  author: string | null
  /** The two sides of a transfer have the same id here. */
  transferId: string | null
  /** The parts of one split payment have the same id here. */
  splitId: string | null
  /** The saved import it came with. */
  importId: string | null
  /** A placeholder, entered before the bank's record arrived. */
  isNote: boolean
  splitsToAdjust: boolean
  note: string | null
  noteAuthor: string | null
  partNote: string | null
  partNoteAuthor: string | null
  correctedAt: string | null
  createdAt: string
}

export interface FileLooseEntry {
  id: string
  categoryId: string | null
  date: string
  description: string
  amount: string
  currency: string
  note: string | null
  createdAt: string
}

export interface FileBudget {
  id: string
  categoryId: string
  currency: string
  amount: string
  period: 'monthly' | 'yearly'
  createdAt: string
}

export interface FileBudgetMonth {
  budgetId: string
  month: string
  categoryId: string
  kind: 'income' | 'spending'
  currency: string
  /** Null: no budget from this month on. */
  amount: string | null
  period: 'monthly' | 'yearly'
}

export interface FileProject {
  id: string
  name: string
  currency: string
  otherCurrency: string
  budget: string | null
  createdAt: string
}

export interface FileProjectEntry {
  id: string
  projectId: string
  date: string
  description: string
  amount: string
  inOther: boolean
  rate: string
  rateDate: string
  createdAt: string
}

export interface FileFavourite {
  list: 'budgets' | 'cash-flow'
  categoryId: string
  currency: string
  position: number
}

/** One saved bank file. The app keeps no template or column mapping, so there is none here. */
export interface FileImport {
  id: string
  accountId: string
  fileName: string
  createdAt: string
}

export interface FileCategoryRule {
  id: string
  words: string
  categoryId: string
  createdAt: string
}

export interface FileDismissedSuggestion {
  kind: 'transfer' | 'rule'
  key: string
  createdAt: string
}

export interface FileGroup {
  id: string
  name: string
  createdAt: string
  members: (FilePerson & { role: 'manager' | 'member'; joinedAt: string })[]
}

export interface FileInvitation {
  id: string
  groupId: string
  email: string
  createdAt: string
  expiresAt: string
}

export interface FileShare {
  accountId: string
  groupId: string
  /** Who the account is shared with. */
  email: string
  sharedAt: string
}

/** The sections of the file, each a list. */
export interface WholeFileSections {
  accounts: FileAccount[]
  categories: FileCategory[]
  transactions: FileTransaction[]
  looseEntries: FileLooseEntry[]
  budgets: FileBudget[]
  budgetMonths: FileBudgetMonth[]
  projects: FileProject[]
  projectEntries: FileProjectEntry[]
  favourites: FileFavourite[]
  imports: FileImport[]
  categoryRules: FileCategoryRule[]
  dismissedSuggestions: FileDismissedSuggestion[]
  groups: FileGroup[]
  invitations: FileInvitation[]
  shares: FileShare[]
}

export type Kind = keyof WholeFileSections

export const KINDS = [
  'accounts',
  'categories',
  'transactions',
  'looseEntries',
  'budgets',
  'budgetMonths',
  'projects',
  'projectEntries',
  'favourites',
  'imports',
  'categoryRules',
  'dismissedSuggestions',
  'groups',
  'invitations',
  'shares',
] as const satisfies readonly Kind[]

export type Counts = Record<Kind, number>

export interface WholeFile extends WholeFileSections {
  format: typeof FORMAT_NAME
  version: typeof FORMAT_VERSION
  exportedAt: string
  exportedBy: FilePerson
  contains: string
  counts: Counts
}

export const countsOf = (sections: WholeFileSections): Counts =>
  Object.fromEntries(KINDS.map((kind) => [kind, sections[kind].length])) as Counts

export function makeWholeFile(sections: WholeFileSections, exportedBy: FilePerson, exportedAt: string): WholeFile {
  return {
    format: FORMAT_NAME,
    version: FORMAT_VERSION,
    exportedAt,
    exportedBy,
    contains: CONTAINS,
    counts: countsOf(sections),
    ...sections,
  }
}

/** A file that cannot be read, said in words for the person. */
export class WholeFileError extends Error {}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The file, or a WholeFileError that says in plain words why it cannot be read. */
export function parseWholeFile(text: string): WholeFile {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new WholeFileError('This file cannot be read. It is damaged or not an eKakeibo books file.')
  }
  if (!isRecord(data) || data.format !== FORMAT_NAME) {
    throw new WholeFileError('This is not an eKakeibo books file.')
  }
  const { version } = data
  if (typeof version === 'number' && version > FORMAT_VERSION) {
    throw new WholeFileError('This file is from a newer version of the app. Update the app, then import it again.')
  }
  if (version !== FORMAT_VERSION) {
    throw new WholeFileError(`This file has format version ${String(version)}, which this app does not know.`)
  }
  const { exportedBy, counts } = data
  if (!isRecord(exportedBy) || typeof exportedBy.email !== 'string' || typeof exportedBy.name !== 'string') {
    throw new WholeFileError('This file is damaged: it does not say who exported it.')
  }
  if (!isRecord(counts)) throw new WholeFileError('This file is damaged: its counts are missing.')
  for (const kind of KINDS) {
    const rows = data[kind]
    if (!Array.isArray(rows)) throw new WholeFileError(`This file is damaged: the section "${kind}" is missing.`)
    if (counts[kind] !== rows.length) {
      throw new WholeFileError(
        `This file is damaged: it says it has ${String(counts[kind])} in "${kind}", but holds ${rows.length}.`,
      )
    }
  }
  return data as unknown as WholeFile
}

export interface WholeFileSummary {
  counts: Counts
  /** Of the transactions. Null when there are none. */
  firstDate: string | null
  lastDate: string | null
  /** Everybody the file names, the exporter first. Without a name where the file knows only the address. */
  people: { email: string; name: string | null }[]
  /** The opening balance plus every transaction of the account. */
  accountTotals: { accountId: string; name: string; currency: string; total: string }[]
}

export function summarise(file: WholeFile): WholeFileSummary {
  let firstDate: string | null = null
  let lastDate: string | null = null
  const amounts = new Map<string, string[]>()
  for (const { date, accountId, amount } of file.transactions) {
    if (firstDate === null || date < firstDate) firstDate = date
    if (lastDate === null || date > lastDate) lastDate = date
    const list = amounts.get(accountId)
    if (list) list.push(amount)
    else amounts.set(accountId, [amount])
  }

  const people = new Map<string, string | null>()
  const name = (email: string | null, known: string | null = null) => {
    if (email !== null && (known !== null || !people.has(email))) people.set(email, known)
  }
  name(file.exportedBy.email, file.exportedBy.name)
  for (const group of file.groups) for (const member of group.members) name(member.email, member.name)
  for (const share of file.shares) name(share.email)
  for (const invitation of file.invitations) name(invitation.email)
  for (const t of file.transactions) for (const email of [t.author, t.noteAuthor, t.partNoteAuthor]) name(email)

  return {
    counts: countsOf(file),
    firstDate,
    lastDate,
    people: [...people].map(([email, known]) => ({ email, name: known })),
    accountTotals: file.accounts.map(({ id, name: accountName, currency, openingBalance }) => ({
      accountId: id,
      name: accountName,
      currency,
      total: addAmounts(openingBalance, ...(amounts.get(id) ?? [])),
    })),
  }
}
