import { today } from '../data/dates.ts'
import {
  absolute,
  addAmounts,
  CURRENCIES,
  formatMoney,
  negate,
  readAmount,
  signOf,
  subtract,
  WRONG_AMOUNT,
} from '../data/money.ts'
import type { Currency } from '../data/money.ts'
import { counterpart, type Seen, type Split, type SplitPart, type Wanted } from '../data/transfer-types.ts'
import {
  MOST_NOTE,
  MOST_PART_NOTE,
  type Account,
  type Category,
  type LooseEntry,
  type SharedPayment,
  type Transaction,
} from '../data/types.ts'
import { looseAccount, looseCurrency } from './looseAccount.ts'

/**
 * What the drawer of a payment knows and decides, without React. The payment as it was saved is read
 * from the server when the drawer opens and copied once (`Saved`); what is typed is kept beside it
 * (`Draft`). Whatever the drawer says or sends comes from comparing these two, each question answered in
 * one place. A save names the version of that copy and says what was in it. If the payment has changed
 * since, the server combines the two changes or refuses: nothing here guesses what is saved now.
 */

type Direction = 'in' | 'out'

/** The fields of a payment. An amount has no sign here, which `direction` has. */
interface Fields {
  date: string
  description: string
  /** Or `looseAccount()` for money that is in none. */
  accountId: string
  categoryId: string
  amount: string
  /** Null for a new payment, until the person says which way the money went. */
  direction: Direction | null
  /** The comment on the payment. */
  note: string
  /** A placeholder until the bank's record arrives. Never for an entry in no account. */
  isNote: boolean
}

interface SavedPart {
  id: string
  amount: string
  categoryId: string
  note: string
  isTransfer: boolean
  /** Of a side of a transfer: what names the other side. */
  transfer?: string
}

/** The payment as the drawer found it. */
export interface Saved extends Fields {
  /** Undefined for a new payment. */
  id?: string
  currency?: Currency
  /** What the server calls this state of it. None if it was not read from the server. */
  version?: string
  /** The other side, if the payment is one side of a transfer. */
  other?: Split['other']
  /** Who added it, if not the owner of the account. */
  addedBy?: string
  /** Null for a payment that is not split. */
  parts: SavedPart[] | null
  /** Whether it is a side of a transfer itself. In a split payment, the parts say so. */
  isTransfer: boolean
  /** Whether it is saved as an entry that is in no account. Giving it one makes it a payment. */
  isLoose: boolean
}

export interface DraftPart {
  /** Names the fields while parts come and go. */
  key: number
  /** Only for a part that is saved. */
  id?: string
  amount: string
  categoryId: string
  note: string
  /** The note that it started with, made from the title. While the note is still this, nobody has typed one. */
  preset?: string
}

/** What is typed. */
export interface Draft extends Fields {
  /** The payment that is there already, if any: when it is split, it stays as the first part. */
  id?: string
  parts: DraftPart[] | null
  /** The parts that were joined here, so that splitting again brings them back. */
  joined: { parts: DraftPart[]; from: string; to: string } | null
}

/** What is typed, with what the person left open filled in. This is what is shown and sent. */
export interface FilledDraft extends Draft {
  direction: Direction
  currency: Currency
  /** Whether it is to be in no account. */
  isLoose: boolean
  /** False until the accounts are there, and for a saved payment whose account is not among them. */
  hasAccount: boolean
}

// --- The start ---

const directionOf = (amount: string): Direction => (signOf(amount) > 0 ? 'in' : 'out')
/** The amount as it is saved: below zero is money going out. */
export const withSign = (amount: string, direction: Direction | null) => (direction === 'in' ? amount : negate(amount))

export const newPayment = (accountId: string, currency?: Currency): Saved => ({
  currency,
  date: today(),
  description: '',
  accountId,
  categoryId: '',
  amount: '',
  direction: null,
  note: '',
  isNote: false,
  parts: null,
  isTransfer: false,
  isLoose: false,
})

/** An entry that is in no account. */
export const savedEntry = ({ id, version, date, description, categoryId, money, note }: LooseEntry): Saved => ({
  id,
  version,
  date,
  description,
  accountId: looseAccount(money.currency),
  categoryId: categoryId ?? '',
  amount: absolute(money.amount),
  direction: directionOf(money.amount),
  currency: money.currency,
  note: note ?? '',
  isNote: false,
  parts: null,
  isTransfer: false,
  isLoose: true,
})

const savedPart = (part: SplitPart): SavedPart => ({
  ...part,
  amount: absolute(part.amount),
  categoryId: part.categoryId ?? '',
  note: part.note ?? '',
})

/** A payment as the server read it. `id` is the part that was opened; with one part, it is not split. */
export function savedSplit(id: string, split: Split): Saved {
  const parts = split.parts.map(savedPart)
  const only = parts.length > 1 ? null : parts[0]
  return {
    id,
    date: split.date,
    description: split.description,
    accountId: split.accountId,
    categoryId: only?.categoryId ?? '',
    amount: absolute(split.money.amount),
    direction: directionOf(split.money.amount),
    currency: split.money.currency,
    note: split.note ?? '',
    isNote: split.isNote,
    version: split.version,
    other: split.other,
    parts: only ? null : parts,
    isTransfer: only?.isTransfer ?? false,
    isLoose: false,
  }
}

/**
 * A saved payment from its row in a list, to open it without a connection. The row of a part has all
 * parts with it. Null if it does not.
 */
export function savedFromList(opened: Transaction): Saved | null {
  const { id, date, description, accountId, categoryId, money, note, isNote, transfer, splitId, split, allParts } = opened
  if (splitId && !(split && allParts)) return null
  const amount = split?.amount ?? money.amount
  return {
    id,
    date,
    description,
    accountId,
    categoryId: splitId ? '' : (categoryId ?? ''),
    amount: absolute(amount),
    direction: directionOf(amount),
    currency: money.currency,
    note: note ?? '',
    isNote,
    other: splitId ? null : (transfer?.other ?? null),
    parts: allParts?.map(savedPart) ?? null,
    isTransfer: !splitId && transfer !== undefined,
    isLoose: false,
  }
}

/** The fields as they are when the drawer opens. With `split`, already cut into two parts. */
export function startDraft(saved: Saved, { split = false } = {}): Draft {
  const { date, description, accountId, categoryId, amount, direction, note, isNote } = saved
  // An entry in no account is no payment yet, so no part of a split can be the same record.
  const id = saved.isLoose ? undefined : saved.id
  const parts = saved.parts?.map((part, key) => ({
    key,
    id: part.id,
    amount: part.amount,
    categoryId: part.categoryId,
    note: part.note,
  }))
  const draft = { id, date, description, accountId, categoryId, amount, direction, note, isNote, parts: parts ?? null, joined: null }
  // A transfer is one payment on each side, so it is not split.
  return split && !parts && !saved.isTransfer ? update(draft, { type: 'split' }) : draft
}

/**
 * Until an account is chosen for a new payment, it is the first. One that is saved keeps its own, and is
 * never moved to another because that one is not in the list. Until the person says which way the money went, the first
 * category does.
 */
export function fillIn(saved: Saved, draft: Draft, mine: Account[], categories: Category[]): FilledDraft {
  const loose = looseCurrency(draft.accountId)
  const account = loose
    ? undefined
    : (mine.find(({ id }) => id === draft.accountId) ?? (saved.id ? undefined : mine[0]))
  const first = draft.parts ? draft.parts.find((part) => part.categoryId)?.categoryId : draft.categoryId
  const kind = categories.find(({ id }) => id === first)?.kind
  return {
    ...draft,
    accountId: account?.id ?? draft.accountId,
    currency: loose ?? account?.currency ?? saved.currency ?? CURRENCIES[0]!,
    direction: draft.direction ?? (kind === 'income' ? 'in' : 'out'),
    isLoose: loose !== undefined,
    hasAccount: account !== undefined || loose !== undefined,
  }
}

// --- Changes ---

export type DraftAction =
  | { type: 'edit'; fields: Partial<Fields> }
  | { type: 'edit-part'; key: number; fields: Partial<Pick<DraftPart, 'amount' | 'categoryId' | 'note'>> }
  | { type: 'add-part' }
  | { type: 'remove-part'; key: number }
  /** Puts what is still unassigned into the part that can take it. */
  | { type: 'put-rest'; currency: Currency }
  | { type: 'join' }
  | { type: 'split' }

const newPart = (key: number, more: Partial<DraftPart> = {}): DraftPart => ({
  key,
  amount: '',
  categoryId: '',
  note: '',
  ...more,
})

/** The note that a new part starts with: the title of the payment and the number of the part. */
const titledNote = (title: string, number: number) => {
  const end = ` ${number}`
  const start = title.trim().slice(0, MOST_PART_NOTE - end.length).trim()
  return start ? start + end : ''
}
const titledPart = (key: number, title: string, number: number, more: Partial<DraftPart> = {}): DraftPart => {
  const note = titledNote(title, number)
  return newPart(key, { note, preset: note, ...more })
}
/** The note of a part, if it is more than what the part started with. */
const typedNote = (part: DraftPart) => (part.note === part.preset ? '' : part.note)

/** Parts that become one again: their category if all have the same one. */
const oneCategory = (ids: string[]) => (ids.every((id) => id === ids[0]) ? (ids[0] ?? '') : '')
/** The note that they have together, as the server also puts it together. */
const oneNote = (payment: string, parts: { note: string }[]) =>
  [payment, ...parts.map((part) => part.note)]
    .map((note) => note.trim())
    .filter(Boolean)
    .join('; ')

export function update(draft: Draft, action: DraftAction): Draft {
  const parts = draft.parts ?? []
  const editPart = (key: number, fields: Partial<DraftPart>) => ({
    ...draft,
    parts: parts.map((part) => (part.key === key ? { ...part, ...fields } : part)),
  })
  switch (action.type) {
    case 'edit': {
      const title = action.fields.description
      if (title === undefined || !draft.parts) return { ...draft, ...action.fields }
      // A note that nobody has typed follows the title.
      const retitled = parts.map((part, at) => {
        const note = titledNote(title, at + 1)
        return part.note === part.preset ? { ...part, note, preset: note } : part
      })
      return { ...draft, ...action.fields, parts: retitled }
    }
    case 'edit-part':
      return editPart(action.key, action.fields)
    case 'add-part':
      return { ...draft, parts: [...parts, titledPart(1 + Math.max(...parts.map((part) => part.key)), draft.description, parts.length + 1)] }
    case 'remove-part':
      return { ...draft, parts: parts.filter((part) => part.key !== action.key) }
    case 'put-rest': {
      const { rest } = partsState(draft, action.currency)
      return rest ? editPart(parts[rest.part]!.key, { amount: rest.amount }) : draft
    }
    case 'join': {
      // A note that is still the one the part started with is not carried into the note of the payment.
      const filled = parts
        .map((part) => ({ ...part, note: typedNote(part) }))
        .filter((part) => part.categoryId || part.amount.trim() || part.note.trim())
      const note = oneNote(draft.note, filled)
      const typed = filled.some((part) => part.amount.trim() || part.note.trim())
      return {
        ...draft,
        parts: null,
        categoryId: oneCategory(filled.map((part) => part.categoryId)),
        note,
        joined: typed ? { parts, from: draft.note, to: note } : null,
      }
    }
    case 'split': {
      const { joined } = draft
      return {
        ...draft,
        // The first part is the payment that is there already, so that it stays the same record.
        parts: joined?.parts ?? [
          titledPart(0, draft.description, 1, { id: draft.id, categoryId: draft.categoryId }),
          titledPart(1, draft.description, 2),
        ],
        note: joined && draft.note === joined.to ? joined.from : draft.note,
        joined: null,
      }
    }
  }
}

/** Compared as typed: whether there is anything that closing would lose. */
export function isChanged(saved: Saved, draft: Draft): boolean {
  const compared = ({ date, description, accountId, categoryId, amount, direction, note, isNote, parts }: Saved | Draft) =>
    JSON.stringify([
      // In a split payment, only its parts have a category.
      [date, description, accountId, parts ? '' : categoryId, amount, direction, note, isNote],
      parts?.map((part) => [part.id, part.amount, part.categoryId, part.note]),
    ])
  return compared(saved) !== compared(draft)
}

// --- What is still unassigned ---

export interface PartsState {
  /** Stands in front of the text, in large figures. */
  money: string
  /** Always there while Save is off, so that it says why. Empty for a payment that is not split. */
  text: string
  tone: 'plain' | 'low' | 'over'
  canSave: boolean
  /** The part that can take what is still unassigned, and the amount that it then has. */
  rest: { part: number; amount: string } | null
}

/** An empty amount of a part is none yet. Null is something that is no amount. */
const partAmount = (typed: string, currency: Currency) => (typed.trim() ? readAmount(typed, currency) : '0')

/** Whether the parts add up to the cent, and what is said about it above Save. */
export function partsState(draft: Draft, currency: Currency): PartsState {
  const says = (tone: PartsState['tone'], text: string, more: Partial<PartsState> = {}): PartsState => ({
    money: '',
    text,
    tone,
    canSave: false,
    rest: null,
    ...more,
  })
  const money = (amount: string) => formatMoney({ amount, currency })
  if (!draft.parts) return says('plain', '', { canSave: true })

  const total = readAmount(draft.amount, currency)
  if (total === null || signOf(total) === 0) return says('plain', 'Write the whole amount at the top, like 12.50')

  const amounts: string[] = []
  for (const [i, part] of draft.parts.entries()) {
    const amount = partAmount(part.amount, currency)
    if (amount === null) return says('over', `Part ${i + 1}: write an amount like 12.50`)
    amounts.push(amount)
  }
  const left = subtract(total, addAmounts('0.00', ...amounts))
  const none = amounts.findIndex((amount) => signOf(amount) === 0)
  if (signOf(left) > 0) {
    // The first part without an amount, or else the last.
    const part = none >= 0 ? none : amounts.length - 1
    return says('low', 'still unassigned', {
      money: money(left),
      rest: { part, amount: addAmounts('0.00', amounts[part]!, left) },
    })
  }
  if (signOf(left) < 0) return says('over', 'too much', { money: money(absolute(left)) })
  if (none >= 0) return says('plain', `Part ${none + 1} has no amount yet`)
  return says('plain', 'adds up', { money: money(addAmounts('0.00', total)), canSave: true })
}

// --- Transfers ---

/**
 * The sides of a transfer that would be none any more after saving, by their id. The database decides it
 * (leave_transfer and end_transfer in migrations/0006): a side leaves its transfer when its row gets
 * another account or amount, or goes. So this follows each row to what would be sent for it. When parts
 * are joined, the first of them stays, with the whole amount, and the others go.
 */
export function endedTransfers(saved: Saved, draft: Draft): string[] {
  const sides = saved.parts?.filter((part) => part.isTransfer) ?? (saved.isTransfer ? [saved] : [])
  const staying = new Map(
    draft.parts
      ? draft.parts.map((part) => [part.id, part.amount])
      : [[saved.parts ? saved.parts[0]!.id : saved.id, draft.amount]],
  )
  return sides
    .filter(({ id, amount }) => {
      const typed = staying.get(id)
      if (typed === undefined || draft.accountId !== saved.accountId) return true
      const sent = readAmount(typed, saved.currency!)
      return (
        sent === null ||
        signOf(subtract(withSign(sent, draft.direction), withSign(amount, saved.direction))) !== 0
      )
    })
    .map(({ id }) => id!)
}

// --- What is sent ---

/** What is wrong with what was typed, and the field that has it. Empty if it is none of them. */
export interface Wrong {
  wrong: string
  field: 'amount' | 'description' | 'date' | 'note' | ''
}

interface PartBody {
  id?: string
  amount: string
  categoryId: string | null
  note?: string | null
}

export interface PaymentRequest {
  method: 'POST' | 'PATCH'
  path: string
  body: {
    /** Left out for a new payment. */
    version?: string
    accountId?: string
    /** Only without an account, which has one. */
    currency?: string
    date: string
    description: string
    amount: string
    categoryId: string | null
    note?: string | null
    /** Only if it was changed here. */
    isNote?: boolean
    parts?: PartBody[] | null
  }
}

/** The request of the drawer for a payment that is saved: all that it showed first, and all that it shows now. */
export interface CombineRequest {
  method: 'PATCH'
  path: string
  body: { seen: Seen; wanted: Wanted }
}

/**
 * The request that saves the payment, whole or split, or what is wrong. For a payment that is saved,
 * this is the one that is refused after any change elsewhere; the drawer sends it as `combined` has it.
 */
export function toRequest(saved: Saved, draft: FilledDraft): PaymentRequest | Wrong {
  const { currency, direction, parts } = draft
  if (!draft.hasAccount) return { wrong: 'Your accounts could not be loaded. Try again in a moment.', field: '' }
  const total = readAmount(draft.amount, currency)
  if (total === null) return { wrong: WRONG_AMOUNT, field: 'amount' }
  // One that was saved with nothing can still be renamed.
  if (signOf(total) === 0 && !(saved.id && signOf(saved.amount) === 0)) {
    return { wrong: 'Write the amount, like 12.50.', field: 'amount' }
  }
  if (!draft.description.trim()) return { wrong: 'Write what it was for.', field: 'description' }
  if (!draft.date) return { wrong: 'Choose a date.', field: 'date' }
  const note = draft.note.trim()
  if (note.length > MOST_NOTE) return { wrong: 'The note is too long. Shorten it first.', field: 'note' }
  const { canSave, money, text } = partsState(draft, currency)
  if (!canSave) return { wrong: `${money} ${text}`.trim(), field: 'amount' }

  // A note is only sent if it was changed here, so that it stays with whoever wrote it.
  const changed = (now: string, before: string) => (now === before.trim() ? undefined : now || null)
  const isJoined = saved.parts !== null && !parts
  const body = {
    accountId: draft.accountId,
    date: draft.date,
    description: draft.description,
    amount: withSign(total, direction),
    categoryId: parts ? null : draft.categoryId || null,
    // The server puts the notes of joined parts together by itself, unless something else is here.
    note: changed(note, isJoined ? oneNote(saved.note, saved.parts!) : saved.note),
    // Left out, it stays as it is saved.
    isNote: draft.isNote === saved.isNote ? undefined : draft.isNote,
    parts: parts
      ? parts.map((part) => ({
          id: part.id,
          amount: withSign(partAmount(part.amount, currency)!, direction),
          categoryId: part.categoryId || null,
          note: changed(part.note.trim(), saved.parts?.find(({ id }) => id === part.id)?.note ?? ''),
        }))
      : // Null makes one payment of a split one.
        isJoined
        ? null
        : undefined,
  }
  if (draft.isLoose) {
    const { date, description, amount, categoryId } = body
    const entry = { date, description, amount, currency, categoryId, note: body.note }
    return saved.id
      ? { method: 'PATCH', path: `loose-entries/${saved.id}`, body: { ...entry, version: saved.version } }
      : { method: 'POST', path: 'loose-entries', body: { ...entry, note: note || undefined } }
  }
  // It becomes a payment. The note that it has comes along if nothing is said about it.
  if (saved.isLoose) {
    return { method: 'POST', path: `loose-entries/${saved.id}/move`, body: { ...body, version: saved.version } }
  }
  return saved.id
    ? { method: 'PATCH', path: `transactions/${saved.id}`, body: { ...body, version: saved.version } }
    : { method: 'POST', path: 'transactions', body: { ...body, note: note || undefined } }
}

/** A saved payment as the drawer showed it, as the server compares it. */
function seenOf(saved: Saved): Seen {
  const amount = (typed: string) => withSign(typed, saved.direction)
  const rows = saved.parts
    ? saved.parts.map((part) => ({
        id: part.id,
        amount: amount(part.amount),
        categoryId: part.categoryId || null,
        note: part.note || null,
        transfer: part.isTransfer ? (part.transfer ?? '') : null,
      }))
    : [
        {
          id: saved.id!,
          amount: amount(saved.amount),
          categoryId: saved.categoryId || null,
          note: null,
          transfer: saved.isTransfer
            ? saved.other
              ? counterpart({ ...saved.other, amount: saved.other.money.amount })
              : ''
            : null,
        },
      ]
  return {
    date: saved.date,
    description: saved.description,
    accountId: saved.accountId,
    note: saved.note || null,
    rows,
  }
}

/**
 * The request for a saved payment that the server can combine with what was changed elsewhere. It has
 * exactly what was seen and exactly what the drawer shows now, every note too: nothing is left for the
 * server to guess. `newId` names a new part, the same one each time it is sent.
 */
export function combined(
  { path, body }: PaymentRequest,
  saved: Saved,
  draft: Draft,
  newId: (key: number) => string,
): CombineRequest {
  const noteOf = (typed: string) => typed.trim() || null
  const { date, description, accountId, amount, categoryId, isNote, parts } = body
  // Both or neither: without it, the server leaves the placeholder tag as it is saved.
  const tag = (value: boolean) => (isNote === undefined ? {} : { isNote: value })
  const rows = parts
    ? parts.map((part, i) => ({
        id: part.id ?? newId(draft.parts![i]!.key),
        amount: part.amount,
        categoryId: part.categoryId,
        note: noteOf(draft.parts![i]!.note),
      }))
    : // Of parts that are joined, the first stays.
      [{ id: saved.parts?.[0]?.id ?? saved.id!, amount, categoryId, note: null }]
  return {
    method: 'PATCH',
    path,
    body: {
      seen: { ...seenOf(saved), ...tag(saved.isNote) },
      wanted: { date, description, accountId: accountId!, note: noteOf(draft.note), ...tag(draft.isNote), rows },
    },
  }
}

// --- On an account of somebody else ---

/** All that a member may change: the category, a note where there is none, and their own notes. */
export interface MemberDraft {
  categoryId: string
  note: string
  partNote: string
}

export const memberStart = (payment: SharedPayment): MemberDraft => ({
  categoryId: payment.categoryId ?? '',
  note: payment.note ?? '',
  partNote: payment.partNote ?? '',
})

export function isMemberChanged(payment: SharedPayment, draft: MemberDraft): boolean {
  const before = memberStart(payment)
  return (
    draft.categoryId !== before.categoryId ||
    draft.note.trim() !== before.note.trim() ||
    draft.partNote.trim() !== before.partNote.trim()
  )
}

/**
 * The one request that saves all three, with what was there when the drawer opened (`seen`). The server
 * saves all of it or nothing, and nothing if one of those is not there any more.
 */
export function memberRequest(payment: SharedPayment, draft: MemberDraft) {
  return {
    method: 'PUT' as const,
    path: `transactions/${payment.id}/category-and-notes`,
    body: {
      categoryId: draft.categoryId || null,
      note: draft.note.trim() || null,
      partNote: draft.partNote.trim() || null,
      seen: { categoryId: payment.categoryId, note: payment.note ?? null, partNote: payment.partNote ?? null },
    },
  }
}
