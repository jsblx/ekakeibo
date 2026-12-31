import type { CategoryRule, SavedImport } from '../import-types.ts'
import { fromMinorUnits } from '../money.ts'
import type { Project, ProjectEntry } from '../project-types.ts'
import type { AccountDetails, Group } from '../sharing-types.ts'
import type { Category, Favourite, LooseEntry, Transaction } from '../types.ts'
import {
  cannotPlace,
  makeWholeFile,
  parseWholeFile,
  summarise,
  WholeFileError,
  type WholeFile,
  type WholeFileSections,
  type WholeFileSummary,
} from '../whole-file.ts'
import { ACCOUNTS, budgetSteps, RULES } from './records.ts'
import { SAMPLE_PERSON } from './sharing.ts'

/** The file and what in it has no place, as the server reads it, or a WholeFileError. */
export function readWhole(text: string): { file: WholeFile; summary: WholeFileSummary; unplaced: string[] } {
  const file = parseWholeFile(text)
  try {
    return { file, summary: summarise(file), unplaced: cannotPlace(file) }
  } catch {
    throw new WholeFileError('This file is damaged: some of its rows cannot be read.')
  }
}

interface SampleBooks {
  today: string
  /** Newest first, as the source keeps them. */
  transactions: Transaction[]
  looseEntries: LooseEntry[]
  categories: Category[]
  favourites: Map<string, Favourite[]>
  projects: { project: Project; entries: ProjectEntry[] }[]
  sharing: { accounts: AccountDetails[]; groups: Group[] }
  imports: SavedImport[]
  rules: CategoryRule[]
}

/**
 * The sample books in the format of the file with all books: what the sample person owns, their group
 * and whom they share with. Not the joint account of somebody else, and not the holdings of Net worth,
 * which the real file does not have either.
 */
export function sampleWholeFile(books: SampleBooks): WholeFile {
  const { today, sharing } = books
  const own = books.transactions.filter((t) => t.isMine).toReversed()
  const firstDay = own[0]?.date ?? today
  const at = `${firstDay}T00:00:00.000Z`
  const people = sharing.groups.flatMap((group) => group.members)
  const emailOf = (name: string | undefined) => people.find((person) => person.name === name)?.email ?? null
  const categories = books.categories.filter((category) => category.isMine)
  const mine = new Set(categories.map(({ id }) => id))
  const categoryOf = (id: string | null) => (id !== null && mine.has(id) ? id : null)
  const currencyOf = new Map(ACCOUNTS.map((account) => [account.id, account.currency]))

  const budgets = new Map<string, { rule: (typeof RULES)[number]; currency: string }>()
  for (const rule of RULES) {
    const currency = currencyOf.get(rule.accountId)!
    if (rule.budget && mine.has(rule.item) && !budgets.has(`${rule.item}-${currency}`)) {
      budgets.set(`${rule.item}-${currency}`, { rule, currency })
    }
  }
  const money = (cents: bigint) => fromMinorUnits(cents, 2)

  const sections: WholeFileSections = {
    accounts: sharing.accounts
      .filter((account) => account.isMine)
      .map(({ id, name, currency, openingBalance }) => ({ id, name, currency, openingBalance, createdAt: at })),
    categories: categories.map(({ id, code, item, category, kind }) => ({ id, code, item, category, kind, createdAt: at })),
    transactions: own.map((t) => ({
      id: t.id,
      accountId: t.accountId,
      categoryId: categoryOf(t.categoryId),
      date: t.date,
      description: t.description,
      amount: t.money.amount,
      author: emailOf(t.addedBy),
      // The sample books have no transfers.
      transferId: null,
      splitId: t.splitId ?? null,
      importId: null,
      isNote: t.isNote,
      splitsToAdjust: t.splitsToAdjust,
      note: t.note ?? null,
      noteAuthor: emailOf(t.noteBy),
      partNote: t.partNote ?? null,
      partNoteAuthor: emailOf(t.partNoteBy),
      correctedAt: null,
      createdAt: `${t.date}T12:00:00.000Z`,
    })),
    looseEntries: books.looseEntries.map((entry) => ({
      id: entry.id,
      categoryId: categoryOf(entry.categoryId),
      date: entry.date,
      description: entry.description,
      amount: entry.money.amount,
      currency: entry.money.currency,
      note: entry.note,
      createdAt: `${entry.date}T12:00:00.000Z`,
    })),
    budgets: [...budgets].map(([id, { rule, currency }]) => ({
      id: `budget-${id}`,
      categoryId: rule.item,
      currency,
      amount: money(rule.budget!.cents),
      period: rule.budget!.period,
      createdAt: at,
    })),
    budgetMonths: [...budgets].flatMap(([id, { rule, currency }]) =>
      budgetSteps(rule, today, firstDay.slice(0, 7)).map(({ from, cents }) => ({
        budgetId: `budget-${id}`,
        month: `${from}-01`,
        categoryId: rule.item,
        kind: rule.kind,
        currency,
        amount: money(cents),
        period: rule.budget!.period,
      })),
    ),
    projects: books.projects.map(({ project: { id, name, currency, otherCurrency, budget } }) => ({
      id,
      name,
      currency,
      otherCurrency,
      budget,
      createdAt: at,
    })),
    projectEntries: books.projects.flatMap(({ project, entries }) =>
      entries.map((entry) => ({
        id: `${project.id}-${entry.id}`,
        projectId: project.id,
        date: entry.date,
        description: entry.description,
        amount: entry.amount,
        inOther: entry.isOther,
        rate: entry.rate,
        rateDate: entry.rateDate,
        createdAt: `${entry.date}T12:00:00.000Z`,
      })),
    ),
    favourites: (['budgets', 'cash-flow'] as const).flatMap((list) =>
      (books.favourites.get(list) ?? [])
        .filter(({ categoryId }) => mine.has(categoryId))
        .map(({ categoryId, currency }, position) => ({ list, categoryId, currency, position })),
    ),
    imports: books.imports.flatMap(({ id, fileName, accountName, savedAt }) => {
      const account = ACCOUNTS.find((one) => one.isMine && one.name === accountName)
      return account ? [{ id, accountId: account.id, fileName, createdAt: savedAt }] : []
    }),
    categoryRules: books.rules
      .filter(({ categoryId }) => mine.has(categoryId))
      .map(({ id, words, categoryId }) => ({ id, words, categoryId, createdAt: at })),
    dismissedSuggestions: [],
    groups: sharing.groups.map(({ id, name, members }) => ({
      id,
      name,
      createdAt: at,
      members: members.map(({ email, name: memberName, isManager }) => ({
        email,
        name: memberName,
        role: isManager ? ('manager' as const) : ('member' as const),
        joinedAt: at,
      })),
    })),
    invitations: sharing.groups.flatMap((group) =>
      group.invitations.map(({ id, email }) => ({
        id,
        groupId: group.id,
        email,
        createdAt: `${today}T00:00:00.000Z`,
        expiresAt: `${today}T23:59:59.000Z`,
      })),
    ),
    shares: sharing.accounts
      .filter((account) => account.isMine)
      .flatMap((account) =>
        account.shares.flatMap(({ groupId, personId }) => {
          const person = people.find((one) => one.id === personId)
          return person ? [{ accountId: account.id, groupId, email: person.email, sharedAt: at }] : []
        }),
      ),
  }
  return makeWholeFile(sections, { email: SAMPLE_PERSON.email, name: SAMPLE_PERSON.name }, new Date().toISOString())
}
