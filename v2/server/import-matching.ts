// One implementation of the detection, which the browser can use too.
import { wordsOf } from '../app/data/import-detect.ts'

export { findDuplicates, wordsOf } from '../app/data/import-detect.ts'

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
