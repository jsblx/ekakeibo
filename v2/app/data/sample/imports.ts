/**
 * Made-up answers for Import and Category rules. Nothing here comes from a real bank file: the words
 * are those of the sample descriptions in records.ts.
 */
import { addMonths } from '../dates.ts'
import type { BankRow, CategoryRule, ReviewedRow, RuleSuggestion, SavedImport } from '../import-types.ts'
import type { Page } from '../types.ts'
import { ACCOUNTS, RULES } from './records.ts'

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

/** Every row is new: no flag yet. With the category of the sample rule with the most words that fits. */
export function reviewRows(rows: BankRow[]): ReviewedRow[] {
  const rules = categoryRules().map((rule) => ({ ...rule, list: wordsOf(rule.words) })).sort(
    (a, b) => b.list.length - a.list.length,
  )
  return rows.map(({ description }) => {
    const words = wordsOf(description)
    const rule = rules.find(({ list }) => list.every((word) => words.includes(word)))
    return {
      duplicate: null,
      categoryId: rule?.categoryId ?? null,
      because: rule ? 'rule' : null,
      merchant: words.filter((word) => /\p{L}/u.test(word)).join(' '),
    }
  })
}

/** One file a month for the account of every day, and one for the wallet. Newest first. */
export function earlierImports(
  today: string,
  transactions: { accountId: string; date: string }[],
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
  return { items, nextCursor: null, total: items.length }
}
