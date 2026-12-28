import { ApiError } from './api.ts'

/**
 * The tries of a change that got no answer, so that sending it again is known to the server as the same
 * change. Kept for as long as what made the change is open, and in memory only.
 */

interface Change {
  method: string
  path: string
  body?: object
}

interface Try {
  /** What was asked for, to know it again. */
  asked: string
  change: Change
  /** What the server calls this try. */
  key: string
  sent: Change
  /** When it was sent for the first time. */
  at: number
}

export interface Retries {
  unanswered: Try[]
}

export const noRetries = (): Retries => ({ unanswered: [] })

/** The server forgets a key after 7 days (KEPT_DAYS in server/saved-requests.ts). */
const MOST_DAYS = 6

/**
 * The try for a change. The same one as the last that got no answer is sent exactly as before. Another
 * one, of a change that says what was seen, names all earlier tries, oldest first: the server finds out
 * which of them arrived, and lets none of the others arrive any more. Once the server may have forgotten
 * one of them, nobody can tell what was seen, so the payment counts as changed elsewhere.
 */
export function nextTry({ unanswered }: Retries, change: Change): Try {
  const asked = JSON.stringify([change.method, change.path, change.body])
  const combines = change.body !== undefined && 'seen' in change.body
  const earlier = unanswered.filter((one) => one.change.method === change.method && one.change.path === change.path)
  const now = Date.now()
  if (combines && earlier.some((one) => now - one.at > MOST_DAYS * 24 * 60 * 60 * 1000)) {
    throw new ApiError(409, 'changed')
  }
  const last = unanswered.at(-1)
  if (last?.asked === asked) return last
  const sent =
    combines && earlier.length
      ? { ...change, body: { ...change.body, earlier: earlier.map((one) => one.key) } }
      : change
  return { asked, change, key: crypto.randomUUID(), sent, at: now }
}

/** A try got no answer. */
export function keepTry(retries: Retries, next: Try) {
  if (!retries.unanswered.includes(next)) retries.unanswered = [...retries.unanswered, next]
}

/** A change was saved, so nothing is left to try again. */
export function forgetTries(retries: Retries) {
  retries.unanswered = []
}
