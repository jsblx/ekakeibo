/**
 * What the transfers page, the pair dialog and the drawer of one payment read, from the sample
 * books: every answer is made of their own transactions and entries.
 */
import { daysBetween } from '../dates.ts'
import { negate, signOf } from '../money.ts'
import type { Split, TransferSide, TransferSuggestion } from '../transfer-types.ts'
import type { LooseEntry, SharedPayment, Transaction } from '../types.ts'

/** How many the pair dialog is offered at most. */
const MOST_CANDIDATES = 20
/** How far from the payment the other side of a transfer may be. */
const DAYS = 14

const side = ({ id, date, description, accountName, money }: Transaction): TransferSide => ({
  id,
  date,
  description,
  accountName,
  money,
})

const apart = (a: Transaction, b: Transaction) => Math.abs(daysBetween(a.date, b.date))

/**
 * The one pair that looks like a transfer: money out of one account and the same amount into another
 * in the same currency. Of all such pairs the one closest in time, and of those the newest.
 */
function suggestedPair(transactions: Transaction[]): TransferSuggestion[] {
  const key = (t: Transaction, amount: string) => `${t.money.currency}|${amount}`
  const incoming = new Map<string, Transaction[]>()
  for (const t of transactions) {
    if (signOf(t.money.amount) > 0) incoming.set(key(t, t.money.amount), [...(incoming.get(key(t, t.money.amount)) ?? []), t])
  }
  let best: { out: Transaction; in: Transaction } | undefined
  for (const out of transactions) {
    if (signOf(out.money.amount) >= 0) continue
    for (const into of incoming.get(key(out, negate(out.money.amount))) ?? []) {
      if (into.accountId === out.accountId) continue
      if (!best || apart(out, into) < apart(best.out, best.in)) best = { out, in: into }
    }
  }
  return best ? [{ id: `${best.out.id}:${best.in.id}`, out: side(best.out), in: side(best.in) }] : []
}

/** `transactions` and `looseEntries` newest first. */
export function sampleTransfers(all: Transaction[], looseEntries: LooseEntry[]) {
  // Only one's own payments are paired. `all` is the list of the books, which grows.
  const own = () => all.filter((t) => t.isMine)
  // What is asked for by an id that is not in the books is answered with the newest, never with an error.
  const transactionOf = (id: string) => all.find((t) => t.id === id) ?? all[0]!

  return {
    suggestions: suggestedPair(own()),

    /** As the server chooses: on another account, close in time, the other way, and in one currency the same amount. */
    candidates(id: string, account: string): TransferSide[] {
      const one = transactionOf(id)
      return own()
        .filter(
          (t) =>
            t.accountId !== one.accountId &&
            (!account || t.accountId === account) &&
            signOf(t.money.amount) === -signOf(one.money.amount) &&
            apart(t, one) <= DAYS &&
            (t.money.currency !== one.money.currency || t.money.amount === negate(one.money.amount)),
        )
        .sort((a, b) => apart(a, one) - apart(b, one))
        .slice(0, MOST_CANDIDATES)
        .map(side)
    },

    /** The payment with its parts. One that is not split is its one part. */
    split(id: string): Split {
      const t = transactionOf(id)
      return {
        date: t.date,
        description: t.description,
        accountId: t.accountId,
        accountName: t.accountName,
        money: t.split ? { amount: t.split.amount, currency: t.money.currency } : t.money,
        note: t.note ?? null,
        isNote: t.isNote,
        splitsToAdjust: t.splitsToAdjust,
        parts: t.allParts ?? [{ id: t.id, amount: t.money.amount, categoryId: t.categoryId, note: null, isTransfer: false }],
        version: 'sample',
      }
    },

    looseEntry: (id: string): LooseEntry => looseEntries.find((entry) => entry.id === id) ?? looseEntries[0]!,

    sharedPayment(id: string): SharedPayment {
      const { date, description, categoryId, accountId, accountName, money, isMine, isNote, splitsToAdjust, note, addedBy } = transactionOf(id)
      return { id, date, description, categoryId, accountId, accountName, money, isMine, isNote, splitsToAdjust, ...(note && { note }), ...(addedBy && { addedBy }) }
    },
  }
}
