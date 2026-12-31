import { describe, expect, test } from 'vitest'
import {
  CONTAINS,
  FORMAT_VERSION,
  KINDS,
  makeWholeFile,
  parseWholeFile,
  summarise,
  wholeFileName,
  WholeFileError,
  type FileTransaction,
  type WholeFileSections,
} from '../../app/data/whole-file.ts'

const AT = '2030-06-15T10:00:00.000000Z'
const [ALEX, SAM] = ['alex@example.com', 'sam@example.com']

const payment = (id: string, accountId: string, date: string, amount: string, more: Partial<FileTransaction> = {}) => ({
  id,
  accountId,
  categoryId: null,
  date,
  description: 'Shop',
  amount,
  author: null,
  transferId: null,
  splitId: null,
  importId: null,
  isNote: false,
  splitsToAdjust: false,
  note: null,
  noteAuthor: null,
  partNote: null,
  partNoteAuthor: null,
  correctedAt: null,
  createdAt: AT,
  ...more,
})

const empty = (): WholeFileSections =>
  Object.fromEntries(KINDS.map((kind) => [kind, []])) as unknown as WholeFileSections

/** Small made-up books: two accounts, one shared with Sam, who wrote one payment. */
const books = (): WholeFileSections => ({
  ...empty(),
  accounts: [
    { id: 'a1', name: 'Chequing', currency: 'CAD', openingBalance: '100.00', createdAt: AT },
    { id: 'a2', name: 'Peso', currency: 'PHP', openingBalance: '0', createdAt: AT },
  ],
  transactions: [
    payment('t1', 'a1', '2030-03-02', '-0.10'),
    payment('t2', 'a1', '2029-12-31', '-0.20', { author: SAM }),
    payment('t3', 'a1', '2030-05-20', '3000', { noteAuthor: ALEX, note: 'Pay' }),
  ],
  groups: [
    {
      id: 'g1',
      name: 'Household',
      createdAt: AT,
      members: [
        { email: ALEX, name: 'Alex', role: 'manager', joinedAt: AT },
        { email: SAM, name: 'Sam', role: 'member', joinedAt: AT },
      ],
    },
  ],
  invitations: [{ id: 'i1', groupId: 'g1', email: 'kim@example.com', createdAt: AT, expiresAt: AT }],
  shares: [{ accountId: 'a1', groupId: 'g1', email: SAM, sharedAt: AT }],
})

const file = () => makeWholeFile(books(), { email: ALEX, name: 'Alex' }, AT)
const refusal = (text: string) => {
  try {
    parseWholeFile(text)
  } catch (error) {
    expect(error).toBeInstanceOf(WholeFileError)
    return (error as Error).message
  }
  throw new Error('It was read.')
}

describe('the whole-app file', () => {
  test('is named after the day and says what it holds', () => {
    expect(wholeFileName('2030-06-15')).toBe('ekakeibo-books-2030-06-15.json')
    const made = file()
    expect(made).toMatchObject({ format: 'ekakeibo-books', version: 1, exportedAt: AT, contains: CONTAINS })
    expect(made.counts).toMatchObject({ accounts: 2, transactions: 3, groups: 1, invitations: 1, shares: 1, budgets: 0 })
    expect(Object.keys(made.counts)).toEqual([...KINDS])
  })

  test('is read back as it was written', () => {
    expect(parseWholeFile(JSON.stringify(file()))).toEqual(file())
  })

  test('refuses damaged text and what is no file of the app', () => {
    const text = JSON.stringify(file())
    expect(refusal(text.slice(0, text.length / 2))).toMatch(/cannot be read/)
    expect(refusal('')).toMatch(/cannot be read/)
    for (const other of ['[]', 'null', '"text"', '{}', JSON.stringify({ ...file(), format: 'other-books' })]) {
      expect(refusal(other), other).toBe('This is not an eKakeibo books file.')
    }
  })

  test('refuses a newer version and one it does not know', () => {
    expect(refusal(JSON.stringify({ ...file(), version: FORMAT_VERSION + 1 }))).toMatch(
      /^This file is from a newer version of the app/,
    )
    for (const version of [0, '1', undefined, 0.5]) {
      expect(refusal(JSON.stringify({ ...file(), version })), String(version)).toMatch(/format version .* does not know/)
    }
  })

  test('refuses a missing section and counts that do not match the content', () => {
    const rest: Record<string, unknown> = { ...file() }
    delete rest.budgets
    expect(refusal(JSON.stringify(rest))).toBe('This file is damaged: the section "budgets" is missing.')
    const short = file()
    short.transactions.pop()
    expect(refusal(JSON.stringify(short))).toBe(
      'This file is damaged: it says it has 3 in "transactions", but holds 2.',
    )
    expect(refusal(JSON.stringify({ ...file(), counts: undefined }))).toMatch(/counts are missing/)
    expect(refusal(JSON.stringify({ ...file(), exportedBy: undefined }))).toMatch(/who exported it/)
  })

  test('is summed up: counts, days, people and the total of each account', () => {
    const summary = summarise(file())
    expect(summary.counts).toEqual(file().counts)
    expect([summary.firstDate, summary.lastDate]).toEqual(['2029-12-31', '2030-05-20'])
    expect(summary.people).toEqual([
      { email: ALEX, name: 'Alex' },
      { email: SAM, name: 'Sam' },
      { email: 'kim@example.com', name: null },
    ])
    expect(summary.accountTotals).toEqual([
      { accountId: 'a1', name: 'Chequing', currency: 'CAD', total: '3099.70' },
      { accountId: 'a2', name: 'Peso', currency: 'PHP', total: '0' },
    ])
  })

  test('is summed up also when it holds nothing', () => {
    const summary = summarise(makeWholeFile(empty(), { email: ALEX, name: 'Alex' }, AT))
    expect(summary).toMatchObject({ firstDate: null, lastDate: null, accountTotals: [], people: [{ email: ALEX, name: 'Alex' }] })
    expect(Object.values(summary.counts).every((count) => count === 0)).toBe(true)
  })
})
