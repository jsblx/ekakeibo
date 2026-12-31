import { today } from './dates.ts'

/** Requests to our own server. */

const MESSAGES: Record<string, string> = {
  signed_out: 'You are signed out.',
  not_found: 'This no longer exists, or you may not change it.',
  already_member: 'This person is already in the group.',
  invalid_name: 'Write a name of at most 80 characters.',
  invalid_email: 'Write an email address, like name@example.com.',
  invalid_currency: 'Choose a currency.',
  invalid_description: 'Write a description of at most 200 characters.',
  invalid_note: 'Write a shorter note, on one line.',
  notes_too_long: 'The notes of the parts are too long to become one. Shorten them first.',
  invalid_date: 'Choose a date.',
  invalid_amount: 'Write the amount as a number, like 12.50.',
  invalid_rate: 'Write the exchange rate as a number above zero, like 41.25.',
  same_currency: 'Choose two different currencies.',
  code_taken: 'Another category already has this code.',
  budget_exists: 'This category already has a budget in this currency. Change that one.',
  invalid_words: 'Write at least one word with letters or digits.',
  rule_exists: 'There is a rule for these words already. Change that one.',
  invalid_rows: 'Choose between 1 and 10,000 rows to save.',
  too_large: 'This is too much at once. Split the file into smaller ones.',
  already_saved: 'This import is saved already. Close it to see it among the earlier imports.',
  not_a_transfer:
    'These two cannot be a transfer. It takes money out of one of your accounts and into another one, and in one currency the same amount.',
  already_paired: 'One of these is a side of a transfer already.',
  is_split: 'This payment was split in the meantime. Close this and open it again.',
  invalid_parts: 'Give each of 2 to 50 parts an amount above zero.',
  parts_do_not_add_up: 'The parts must add up to the amount of the transaction.',
  too_many: 'There are too many of these already. Delete one first.',
  too_many_requests: 'Too many requests. Wait a minute and try again.',
  conflict: 'Somebody else changed this at the same time. Try again.',
  changed: 'This payment was changed elsewhere. Open the newest version and make your change again.',
}

export class ApiError extends Error {
  /** 0 without an answer from our server. */
  readonly status: number
  readonly code: string
  constructor(status: number, code = '') {
    super(MESSAGES[code] ?? 'That did not work. Check your connection and try again.')
    this.status = status
    this.code = code
  }
}

/** A change that the server refused because the payment is not as it was read any more. */
export const isChangedElsewhere = (error: unknown) => error instanceof ApiError && error.code === 'changed'

/** No answer came that says whether a change was saved, so it may have been. */
export const isUnanswered = (error: unknown) => error instanceof ApiError && (error.status === 0 || error.status >= 500)

async function request(path: string, init: RequestInit) {
  try {
    return await fetch(`/api/${path}`, init)
  } catch {
    throw new ApiError(0)
  }
}

const refusal = (status: number, answer: unknown) => new ApiError(status, (answer as { error?: string } | null)?.error)

export async function api<T = void>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: object,
  signal?: AbortSignal,
  headers: Record<string, string> = {},
) {
  const response = await request(path, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      // Only this device knows the day where the person is. The budget of a month is kept by it.
      ...(method === 'GET' ? {} : { 'X-Today': today() }),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
    signal,
  })
  if (response.status === 204) return undefined as T
  // An answer that is not JSON does not come from our server, but for example from hotel Wi-Fi.
  const answer = (await response.json().catch(() => null)) as T | { error?: string } | null
  if (!response.ok) throw refusal(response.status, answer)
  if (answer === null) throw new ApiError(0)
  return answer as T
}

/** Sends a file as its text. Where the server refuses it in words of its own, those are the message. */
export async function apiSendFile<T>(path: string, text: string): Promise<T> {
  const response = await request(path, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'X-Today': today() },
    body: text,
  })
  const answer = (await response.json().catch(() => null)) as T | { error?: string; message?: unknown } | null
  if (!response.ok) {
    const error = refusal(response.status, answer)
    const said = (answer as { message?: unknown } | null)?.message
    if (typeof said === 'string') error.message = said
    throw error
  }
  if (answer === null) throw new ApiError(0)
  return answer as T
}

/** A file from our server, of this type and no other. */
export async function apiFile(path: string, type: string): Promise<Blob> {
  const response = await request(path, {})
  if (!response.ok) throw refusal(response.status, await response.json().catch(() => null))
  // Without what may follow the type, such as the character set.
  if (response.headers.get('Content-Type')?.split(';')[0] !== type) throw new ApiError(0)
  // The connection can also break half way through the file.
  return response.blob().catch(() => Promise.reject(new ApiError(0)))
}
