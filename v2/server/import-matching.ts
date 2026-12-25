import type { BankRow, ReviewedRow } from '../app/data/import-types.ts'

/** The words of a text, without regard to case and punctuation: "McDonald's #12" is mcdonalds, 12. */
export const wordsOf = (text: string) =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/['\u2019]/g, '')
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)

/** 5, 5.0 and 5.00 are the same amount. */
function plain(amount: string) {
  const short = amount.includes('.') ? amount.replace(/\.?0+$/, '') : amount
  return short === '-0' ? '0' : short
}

/**
 * Which rows are on the account already. Each transaction there answers for one row only: of two
 * equal coffees on one day, with one of them saved before, the other is new.
 */
export function findDuplicates(rows: BankRow[], existing: BankRow[]): ReviewedRow['duplicate'][] {
  const found: ReviewedRow['duplicate'][] = rows.map(() => null)
  const left = new Set(existing)
  const match = (kind: 'same' | 'similar', keyOf: (row: BankRow) => string) => {
    const waiting = new Map<string, BankRow[]>()
    for (const known of left) {
      const key = keyOf(known)
      const same = waiting.get(key)
      if (same) same.push(known)
      else waiting.set(key, [known])
    }
    rows.forEach((row, i) => {
      const known = found[i] ? undefined : waiting.get(keyOf(row))?.shift()
      if (!known) return
      left.delete(known)
      found[i] = { kind, description: known.description }
    })
  }
  const dayAndAmount = (row: BankRow) => `${row.date} ${plain(row.amount)}`
  // All that are quite the same first, so that a similar one does not take their place.
  match('same', (row) => `${dayAndAmount(row)} ${wordsOf(row.description).join(' ')}`)
  match('similar', dayAndAmount)
  return found
}

/**
 * Finds the category that the rules give a description: that of the rule whose words are all in it,
 * in any order. If several fit, the one with the most words, then the longest, then the first given.
 */
export function createRuleFinder(rules: { words: string; categoryId: string }[]) {
  const ordered = rules
    .map(({ words, categoryId }) => ({ words: [...new Set(wordsOf(words))], categoryId }))
    .filter(({ words }) => words.length > 0)
    .sort((a, b) => b.words.length - a.words.length || b.words.join('').length - a.words.join('').length)
  return (description: string): string | null => {
    const has = new Set(wordsOf(description))
    return ordered.find(({ words }) => words.every((word) => has.has(word)))?.categoryId ?? null
  }
}
