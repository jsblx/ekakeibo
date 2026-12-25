/** Requests to our own server. */

const MESSAGES: Record<string, string> = {
  signed_out: 'You are signed out.',
  not_found: 'This no longer exists, or you may not change it.',
  already_member: 'This person is already in the group.',
  invalid_name: 'Write a name of at most 80 characters.',
  invalid_email: 'Write an email address, like name@example.com.',
  invalid_currency: 'Choose a currency.',
  invalid_description: 'Write a description of at most 200 characters.',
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
  too_many: 'There are too many of these already. Delete one first.',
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
