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

/** A transaction whose category the person set by hand. */
export interface Correction {
  /** The same for all transactions of one merchant. */
  merchant: string
  categoryId: string
  description: string
}

/**
 * Rules to offer, from what the person had to correct again and again: the last two or more
 * corrections of a merchant gave it the same category, and the rules do not. The rule has the words
 * that all of these descriptions share, without those with digits, which change from one visit to the
 * next. `corrections` are newest first; `dismissed` names what the person said no to.
 */
export function suggestRules(
  corrections: Correction[],
  rules: { id: string; words: string; categoryId: string }[],
  dismissed: Set<string>,
) {
  const merchants = new Map<string, { categoryId: string; descriptions: string[]; changed: boolean }>()
  for (const { merchant, categoryId, description } of corrections) {
    const known = merchants.get(merchant)
    if (!known) merchants.set(merchant, { categoryId, descriptions: [description], changed: false })
    // Only as far back as the person last chose otherwise.
    else if (known.categoryId !== categoryId) known.changed = true
    else if (!known.changed) known.descriptions.push(description)
  }

  const now = createRuleFinder(rules)
  // Rules that ask for the same words, however they are written.
  const askedBy = (words: string) => [...new Set(wordsOf(words))].sort().join(' ')
  const found = new Map<string, { words: string; categoryId: string; count: number; ruleId: string | null }>()
  for (const { categoryId, descriptions } of merchants.values()) {
    if (descriptions.length < 2) continue
    const others = descriptions.slice(1).map((description) => new Set(wordsOf(description)))
    const words = [...new Set(wordsOf(descriptions[0]!))]
      .filter((word) => !/\p{N}/u.test(word) && others.every((other) => other.has(word)))
      .join(' ')
    if (!words || words.length > 80 || found.has(words) || dismissed.has(`${categoryId} ${words}`)) continue
    const gives = (find: typeof now) => descriptions.every((description) => find(description) === categoryId)
    if (gives(now)) continue
    // What the rules would say with this one, in place of one for the same words.
    const same = rules.find((rule) => askedBy(rule.words) === askedBy(words))
    const rule = { id: same?.id ?? '', words, categoryId }
    if (!gives(createRuleFinder(same ? rules.map((one) => (one === same ? rule : one)) : [...rules, rule]))) continue
    found.set(words, { words, categoryId, count: descriptions.length, ruleId: same?.id ?? null })
  }
  return [...found.values()]
}
