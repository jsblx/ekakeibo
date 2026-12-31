/**
 * Made-up answers for Import and Category rules. Nothing here comes from a real bank file: the words
 * are those of the sample descriptions in records.ts.
 */
import { addMonths } from '../dates.ts'
import { findDuplicates } from '../import-detect.ts'
import type { BankRow, CategoryRule, ExistingRow, ReviewedRow, RuleSuggestion, SavedImport } from '../import-types.ts'
import { addAmounts } from '../money.ts'
import type { Page } from '../types.ts'
import { ACCOUNTS, makeRecords, RULES } from './records.ts'

/** The name of the item is also the id of its category, as in source.ts. */
const categoryOf = (item: string) => {
  const { category } = RULES.find((rule) => rule.item === item)!
  return { categoryId: item, item, category }
}

const RULE_WORDS: [words: string, item: string][] = [
  ['pay deposit', 'Salary'],
  ['rent', 'Rent'],
  ['bill', 'Utilities'],
  ['grocery', 'Groceries'],
  ['market', 'Groceries'],
  ['coffee', 'Coffee'],
  ['fare', 'Transit'],
  ['fuel', 'Fuel'],
]

// Functions, so that nothing is worked out when the file is loaded and a build without the sample
// data can leave all of it out.
export const categoryRules = (): CategoryRule[] =>
  RULE_WORDS.map(([words, item], index) => ({ id: `rule${index + 1}`, words, ...categoryOf(item) }))

/** As many as SUGGESTIONS.rules in records.ts says. */
export const ruleSuggestions = (count: number): RuleSuggestion[] => [
  { words: 'pizza night', ...categoryOf('Dining out'), count, ruleId: null },
]

const wordsOf = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/**
 * Flagged by the same detection as on the server, against what is on the account, the note placeholders
 * among it with their ids. With the category of the sample rule with the most words that fits.
 */
export function reviewRows(rows: BankRow[], existing: ExistingRow[]): ReviewedRow[] {
  const flags = findDuplicates(rows, existing)
  const rules = categoryRules().map((rule) => ({ ...rule, list: wordsOf(rule.words) })).sort(
    (a, b) => b.list.length - a.list.length,
  )
  return rows.map(({ description }, index) => {
    const words = wordsOf(description)
    const rule = rules.find(({ list }) => list.every((word) => words.includes(word)))
    return {
      duplicate: flags[index]!,
      categoryId: rule?.categoryId ?? null,
      because: rule ? 'rule' : null,
      merchant: words.filter((word) => /\p{L}/u.test(word)).join(' '),
    }
  })
}

/** The account that the made-up bank file is for. */
export const SAMPLE_FILE_ACCOUNT = 'chequing'

const dayBefore = (date: string, days = 1) =>
  new Date(Date.parse(`${date}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10)

/**
 * A made-up bank file for the account of every day, to try the import with. In it are, counted in
 * `parts`: the newest sample transactions of the account as they are (exact duplicates), some a day
 * earlier with a word more in the description (near matches), new rows, one new row twice, and two
 * rows that note placeholders wait for: one for a split note with its amount, a day later and in the
 * words of a bank, and one for another note on its day with another amount.
 */
export function sampleBankFile(today: string) {
  const all = makeRecords(today).transactions.filter((t) => t.accountId === SAMPLE_FILE_ACCOUNT)
  // A placeholder with all its parts is one line of the bank.
  const placeholders = all
    .filter((t) => t.isNote && (!t.allParts || t.allParts[0]!.id === t.id))
    .map((t) => ({ date: t.date, description: t.description, amount: t.split?.amount ?? t.money.amount, isSplit: Boolean(t.split) }))
  // Not after today, so the one that comes a day later was entered before today.
  const same = placeholders.find((note) => note.isSplit && note.date < today)!
  const other = placeholders.find((note) => note !== same)!
  // As a bank writes it: in capitals, with the number of the shop for the last word.
  const bankWording = (text: string, shop: string) => `${text.toUpperCase().split(' ').slice(0, -1).join(' ')} #${shop}`
  const notes: BankRow[] = [
    { date: dayBefore(same.date, -1), description: bankWording(same.description, '204'), amount: same.amount },
    { date: other.date, description: bankWording(other.description, '118'), amount: addAmounts(other.amount, '-4.10') },
  ]
  const own = all
    // A placeholder is not what the bank sent.
    .filter((t) => !t.isNote)
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
  const exact = own.slice(0, 6)
  // With a word more, most words are still shared only if there were two or more.
  const near = own.slice(6).filter((t) => t.description.includes(' ')).slice(0, 3)
  // Amounts and words that no sample transaction of the account has, so that nothing resembles them.
  const fresh: BankRow[] = [
    { date: today, description: 'Parking meter', amount: '-2.75' },
    { date: today, description: 'Parking meter', amount: '-2.75' },
    { date: dayBefore(today), description: 'Dentist visit', amount: '-129.00' },
    { date: dayBefore(today, 2), description: 'Hardware depot', amount: '-142.60' },
    { date: dayBefore(today, 3), description: 'Tax refund', amount: '48.20' },
    { date: dayBefore(today, 4), description: 'Phone plan', amount: '-1.95' },
  ]
  const rows: BankRow[] = [
    ...exact.map((t) => ({ date: t.date, description: t.description, amount: t.money.amount })),
    ...near.map((t) => ({ date: dayBefore(t.date), description: `${t.description} POS`, amount: t.money.amount })),
    ...fresh,
    ...notes,
  ]
  return {
    fileName: `everyday-chequing-${today}.csv`,
    text: ['Date,Description,Amount', ...rows.map((row) => `${row.date},${row.description},${row.amount}`)].join('\n') + '\n',
    parts: { exact: exact.length, near: near.length, new: fresh.length - 1, twice: 1, notes: notes.length },
  }
}

/**
 * One file a month for the account of every day, and one for the wallet, after those saved in this
 * session. Newest first.
 */
export function earlierImports(
  today: string,
  transactions: { accountId: string; date: string }[],
  saved: SavedImport[] = [],
): Page<SavedImport> {
  const files: [accountId: string, monthsAgo: number, day: string][] = [
    ['chequing', 1, '03'],
    ['wallet', 1, '02'],
    ['chequing', 2, '04'],
    ['chequing', 3, '02'],
  ]
  const items = files.map(([accountId, monthsAgo, day], index): SavedImport => {
    // The file of a month is saved early in the next one.
    const month = addMonths(today.slice(0, 7), -monthsAgo)
    return {
      id: `import${index + 1}`,
      fileName: `${accountId}-${month}.csv`,
      accountName: ACCOUNTS.find((account) => account.id === accountId)!.name,
      savedAt: `${addMonths(month, 1)}-${day}T09:30:00.000Z`,
      transactions: transactions.filter((t) => t.accountId === accountId && t.date.startsWith(month)).length,
    }
  })
  return { items: [...saved, ...items], nextCursor: null, total: saved.length + items.length }
}
