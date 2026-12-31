/**
 * The detect-and-flag step of an import: which staged rows repeat something that is on the account
 * already, or an earlier row of the same batch.
 *
 * It knows nothing of files, banks or the database. Rows from any source go in as date, description
 * and amount, and the server and the browser both use it. A future integration (bank sync) feeds its
 * rows into this same function, so that what it brings twice is flagged like a file imported twice.
 */
import type { BankRow, DuplicateFlag, DuplicateSignals, ExistingRow } from './import-types.ts'

/** A date this many days away still matches closely. */
export const CLOSE_DAYS = 3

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

interface Known {
  row: ExistingRow
  day: number
  amount: string
  text: string
  words: Set<string>
  /** Where it is in its list. */
  index: number
}

const know = (row: ExistingRow, index: number): Known => {
  const words = wordsOf(row.description)
  return { row, day: Date.parse(`${row.date}T00:00:00Z`) / 86_400_000, amount: plain(row.amount), text: words.join(' '), words: new Set(words), index }
}

/** Which of the three signals two rows share. Closely for words means that most of them are shared. */
function signalsOf(a: Known, b: Known): DuplicateSignals {
  const days = Math.abs(a.day - b.day)
  let shared = 0
  for (const word of a.words) if (b.words.has(word)) shared++
  return {
    date: days === 0 ? 'exact' : days <= CLOSE_DAYS ? 'close' : null,
    amount: a.amount === b.amount ? 'exact' : null,
    description: a.text === b.text ? 'exact' : shared * 2 > Math.max(a.words.size, b.words.size) ? 'close' : null,
  }
}

/**
 * How strong a match is, 0 for none: all three exact is a duplicate (3), the same day and amount a
 * possible one to skip (2), two signals of any kind a possible one to import (1). The part after the
 * point puts the nearer of two equal ones first.
 */
function strength({ date, amount, description }: DuplicateSignals) {
  const all = [date, amount, description]
  if (all.filter(Boolean).length < 2) return 0
  const exact = all.filter((signal) => signal === 'exact').length
  const tier = exact === 3 ? 3 : date === 'exact' && amount === 'exact' ? 2 : 1
  return tier + (exact * 3 + all.filter(Boolean).length) / 100
}

function flag(signals: DuplicateSignals, where: 'account' | 'file', other: Known): DuplicateFlag {
  const tier = Math.floor(strength(signals))
  const { date, description, amount, note } = other.row
  // A note placeholder waits for this row: whatever the strength of the match, the row is merged into it.
  if (where === 'account' && note) {
    return { kind: 'note', signals, match: { where, id: note.id, date, description, amount }, recommendation: 'merge' }
  }
  return {
    kind: tier === 3 ? 'duplicate' : 'possible',
    signals,
    match: where === 'file' ? { where, date, description, amount, index: other.index } : { where, date, description, amount },
    recommendation: tier >= 2 ? 'skip' : 'import',
  }
}

/** Of two equally strong matches, whether the first is the one to take. */
const before = (a: Known, b: Known) => (!a.row.note === !b.row.note ? a.index < b.index : !a.row.note)

/** Finds what can match a row at all: what has its amount, or a day near its own. */
class Index {
  private byAmount = new Map<string, Known[]>()
  private byDay = new Map<number, Known[]>()

  add(known: Known) {
    const put = <K>(map: Map<K, Known[]>, key: K) => {
      const list = map.get(key)
      if (list) list.push(known)
      else map.set(key, [known])
    }
    put(this.byAmount, known.amount)
    put(this.byDay, known.day)
  }

  /**
   * The strongest match of at least this tier that is not left out; of equal ones a transaction
   * before a note placeholder (it is imported already), then the first.
   */
  best(row: Known, tier: number, leftOut?: Set<Known>) {
    let best: { other: Known; signals: DuplicateSignals; strength: number } | null = null
    const look = (others: Known[] | undefined, sameAmount: boolean) => {
      for (const other of others ?? []) {
        // Those with the same amount were looked at before.
        if (leftOut?.has(other) || (!sameAmount && other.amount === row.amount)) continue
        const signals = signalsOf(row, other)
        const strong = strength(signals)
        if (strong >= tier && (!best || strong > best.strength || (strong === best.strength && before(other, best.other)))) {
          best = { other, signals, strength: strong }
        }
      }
    }
    look(this.byAmount.get(row.amount), true)
    for (let day = row.day - CLOSE_DAYS; day <= row.day + CLOSE_DAYS; day++) look(this.byDay.get(day), false)
    return best as { other: Known; signals: DuplicateSignals; strength: number } | null
  }
}

/**
 * A flag for every staged row that repeats something, null for the others.
 *
 * Against the account each transaction answers for one row only: of two equal coffees on one day,
 * with one of them saved before, the second is not on the account. The strongest matches are taken
 * first, so that a weak one does not take the place of an exact one. A transaction marked as a note
 * placeholder is matched by the same rule and flagged 'note', to merge the row into it. A row that nothing on the
 * account answers for is then compared with the earlier rows of the same batch: the first of equal
 * rows is not flagged, the later ones are.
 */
export function findDuplicates(rows: BankRow[], existing: ExistingRow[]): (DuplicateFlag | null)[] {
  const found: (DuplicateFlag | null)[] = rows.map(() => null)
  const staged = rows.map(know)
  const account = new Index()
  existing.forEach((row, index) => account.add(know(row, index)))
  const taken = new Set<Known>()
  for (const tier of [3, 2, 1]) {
    staged.forEach((row, i) => {
      if (found[i]) return
      const best = account.best(row, tier, taken)
      if (!best) return
      taken.add(best.other)
      found[i] = flag(best.signals, 'account', best.other)
    })
  }
  const earlier = new Index()
  staged.forEach((row, i) => {
    if (!found[i]) {
      const best = earlier.best(row, 1)
      if (best) found[i] = flag(best.signals, 'file', best.other)
    }
    earlier.add(row)
  })
  return found
}
