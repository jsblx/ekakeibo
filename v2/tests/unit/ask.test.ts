import { afterEach, expect, test, vi } from 'vitest'
import { createApp } from '../../server/app.ts'

afterEach(() => vi.unstubAllGlobals())

// Without a database, as in the sample preview and pnpm dev:no-db: no session can exist there, so Ask
// is open. With a database it needs a session and has a limit; tests/db/access.test.ts shows that.

const ask = (key: string) =>
  createApp({ checkDatabase: () => Promise.resolve() }).request('/api/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'same-origin', 'X-Anthropic-Key': key },
    body: JSON.stringify({ question: 'What did groceries cost in May?', context: 'Groceries, May: 412.50 CAD' }),
  })

test('forwards the key and the question to Anthropic and returns the answer, without a database', async () => {
  const fetchStub = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() =>
    Promise.resolve(
      Response.json({
        content: [
          { type: 'thinking', thinking: '' },
          { type: 'text', text: 'Groceries cost 412.50 CAD in May.' },
        ],
      }),
    ),
  )
  vi.stubGlobal('fetch', fetchStub)

  const response = await ask('made-up-key')
  expect(response.status).toBe(200)
  const body = await response.text()
  expect(JSON.parse(body)).toEqual({ answer: 'Groceries cost 412.50 CAD in May.' })
  expect(body).not.toContain('made-up-key')

  const [url, init] = fetchStub.mock.calls[0]!
  expect(url).toBe('https://api.anthropic.com/v1/messages')
  expect(init.headers).toMatchObject({ 'x-api-key': 'made-up-key', 'anthropic-version': '2026-10-21' })
  const sent = JSON.parse(init.body as string) as { model: string; system: string; messages: { content: string }[] }
  expect(sent.model).toBe('claude-opus-5-6')
  expect(sent.system).toContain('household books')
  expect(sent.messages[0]!.content).toContain('What did groceries cost in May?')
  expect(sent.messages[0]!.content).toContain('Groceries, May: 412.50 CAD')
})

test("passes on Anthropic's status and message for a wrong key", async () => {
  vi.stubGlobal('fetch', () =>
    Promise.resolve(
      Response.json({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, { status: 401 }),
    ),
  )
  const response = await ask('wrong-key')
  expect(response.status).toBe(401)
  expect(await response.json()).toEqual({ error: 'anthropic', message: 'invalid x-api-key' })
})
