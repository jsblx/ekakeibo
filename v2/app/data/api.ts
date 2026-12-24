/** Requests to our own server. */

const MESSAGES: Record<string, string> = {
  signed_out: 'You are signed out.',
  not_found: 'This no longer exists, or you may not change it.',
  already_member: 'This person is already in the group.',
  invalid_name: 'Write a name of at most 80 characters.',
  invalid_email: 'Write an email address, like name@example.com.',
  invalid_currency: 'Choose a currency.',
  too_many_requests: 'Too many requests. Wait a minute and try again.',
  conflict: 'Somebody else changed this at the same time. Try again.',
}

export class ApiError extends Error {
  /** 0 without an answer from our server. */
  readonly status: number
  constructor(status: number, code = '') {
    super(MESSAGES[code] ?? 'That did not work. Check your connection and try again.')
    this.status = status
  }
}

export async function api<T = void>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: object) {
  let response: Response
  try {
    response = await fetch(`/api/${path}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
  } catch {
    throw new ApiError(0)
  }
  if (response.status === 204) return undefined as T
  // An answer that is not JSON does not come from our server, but for example from hotel Wi-Fi.
  const answer = (await response.json().catch(() => null)) as T | { error?: string } | null
  if (!response.ok) throw new ApiError(response.status, (answer as { error?: string } | null)?.error)
  if (answer === null) throw new ApiError(0)
  return answer as T
}
