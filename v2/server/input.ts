import type { Context } from 'hono'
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

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** An id from the address of the request. One that cannot exist is simply not found. */
export function requireId(c: Context, name: string): string {
  const id = c.req.param(name) ?? ''
  if (!UUID.test(id)) throw new Refusal(404, 'not_found')
  return id
}
