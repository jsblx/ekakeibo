import type { Context } from 'hono'
import { isDate } from '../app/data/dates.ts'
import { CURRENCIES, decimalsOf, isAmount } from '../app/data/money.ts'
import { Refusal } from './request.ts'

/** Checks of what the client sends. The database checks lengths and formats once more. */

export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const email = value.trim().toLowerCase()
  return email.length <= 254 && /^[^\s@\p{C}]+@[^\s@\p{C}]+$/u.test(email) ? email : null
}

export async function readBody(c: Context): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => null)
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new Refusal(400, 'invalid_body')
  return body as Record<string, unknown>
}

export function requireName(value: unknown): string {
  const name = typeof value === 'string' ? value.trim() : ''
  if (!name || name.length > 80 || /\p{Cc}/u.test(name)) throw new Refusal(400, 'invalid_name')
  return name
}

/**
 * The version that a DELETE names, which needs no other body. One without it is refused once the
 * payment is found.
 */
export const readVersion = async (c: Context) =>
  ((await c.req.json().catch(() => null)) as { version?: unknown } | null)?.version

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** An id from the address of the request. One that cannot exist is simply not found. */
export function requireId(c: Context, name: string): string {
  const id = c.req.param(name) ?? ''
  if (!UUID.test(id)) throw new Refusal(404, 'not_found')
  return id
}

/** An id from the body or the query of a request. */
export function requireUuid(value: unknown): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw new Refusal(404, 'not_found')
  return value
}

export const optionalUuid = (value: unknown) => (value === null || value === undefined ? null : requireUuid(value))

/** One line of text, longer than a name. */
export function requireDescription(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text || text.length > 200 || /\p{Cc}/u.test(text)) throw new Refusal(400, 'invalid_description')
  return text
}

/** A note, which may be left out. Null takes one away, and undefined says nothing about it. */
export function readNote(value: unknown, most: number): string | null | undefined {
  if (value === undefined || value === null) return value
  const text = typeof value === 'string' ? value.trim() : null
  if (text === null || text.length > most || /\p{Cc}/u.test(text)) throw new Refusal(400, 'invalid_note')
  return text || null
}

/** A yes or no that may be left out, which says nothing about it. */
export function readFlag(value: unknown): boolean | undefined {
  if (value !== undefined && typeof value !== 'boolean') throw new Refusal(400, 'invalid_body')
  return value
}

/** What a search looks for. Empty finds everything. */
export const readSearch = (c: Context) => (c.req.query('search') ?? '').replaceAll('\0', '').trim().slice(0, 200)

export function requireDate(value: unknown): string {
  // The database refuses the same years.
  if (typeof value !== 'string' || !isDate(value) || value < '1900' || value >= '2200') {
    throw new Refusal(400, 'invalid_date')
  }
  return value
}

export function requireMonth(value: unknown): string {
  return requireDate(`${typeof value === 'string' ? value : ''}-01`).slice(0, 7)
}

export function requireCurrency(value: unknown): string {
  const currency = CURRENCIES.find((known) => known === value)
  if (!currency) throw new Refusal(400, 'invalid_currency')
  return currency
}

/** An exact amount as text, never a number: JSON numbers are floating point. */
export function requireAmount(value: unknown, currency: string, { negative = true } = {}): string {
  if (typeof value !== 'string' || !isAmount(value)) throw new Refusal(400, 'invalid_amount')
  const [whole = '', fraction = ''] = value.replace('-', '').split('.')
  const fits = whole.length <= 13 && fraction.length <= decimalsOf(currency)
  if (!fits || (!negative && value.startsWith('-'))) throw new Refusal(400, 'invalid_amount')
  return value
}

export function requireOneOf<T extends string>(value: unknown, known: readonly T[], error: string): T {
  const found = known.find((option) => option === value)
  if (!found) throw new Refusal(400, error)
  return found
}
