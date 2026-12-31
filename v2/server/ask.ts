import type { Context, Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { readBody } from './input.ts'
import { isSameOrigin, Refusal } from './request.ts'

const MODEL = 'claude-opus-5-6'
const MAX_TOKENS = 1000
const KEY_HEADER = 'X-Anthropic-Key'

const SYSTEM = `You answer questions about the user's household books. Use only the data given in the message. When the data does not hold the answer, say so. Give every amount with its currency.`

interface AnthropicAnswer {
  content?: { type: string; text?: string }[]
  stop_reason?: string | null
  error?: { message?: string }
}

/**
 * A proof of concept: one question about the books, answered by Claude. The visitor's own Anthropic
 * key comes with each request and goes only to Anthropic; it is not kept, logged or sent back. The
 * server has no key of its own.
 *
 * `admit` is asked first, before anything of the request is read. With a database it refuses whoever
 * has no session and whoever asked too often (see addApiRoutes). Without a database (the sample
 * preview, pnpm dev:no-db) there is none: no session can exist there and no real books exist, so
 * Ask answers everybody, with the sample data.
 */
export function addAskRoute(app: Hono, admit?: (c: Context) => Promise<void>) {
  app.post(
    '/api/ask',
    bodyLimit({ maxSize: 512 * 1024, onError: (c) => c.json({ error: 'too_large' }, 413) }),
    async (c) => {
      if (!isSameOrigin(c)) throw new Refusal(403, 'other_origin')
      await admit?.(c)
      const key = c.req.header(KEY_HEADER)?.trim()
      if (!key) throw new Refusal(400, 'missing_key')
      const { question, context } = await readBody(c)
      if (typeof question !== 'string' || !question.trim() || typeof context !== 'string') {
        throw new Refusal(400, 'invalid_question')
      }

      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2026-10-21' },
        body: JSON.stringify({
          model: MODEL,
          max_tokens: MAX_TOKENS,
          // Thinking counts towards max_tokens; low effort leaves the room for the answer.
          output_config: { effort: 'low' },
          system: SYSTEM,
          messages: [{ role: 'user', content: `The books:\n${context}\n\nThe question:\n${question}` }],
        }),
      })
      const answer = (await response.json().catch(() => ({}))) as AnthropicAnswer
      if (!response.ok) {
        const message = answer.error?.message ?? `Anthropic answered with status ${response.status}.`
        return c.json({ error: 'anthropic', message }, response.status as ContentfulStatusCode)
      }
      const text = (answer.content ?? []).flatMap((block) => (block.type === 'text' && block.text ? [block.text] : []))
      if (text.length === 0) {
        const message = `Claude gave no answer (stop reason: ${answer.stop_reason ?? 'unknown'}).`
        return c.json({ error: 'anthropic', message }, 502)
      }
      return c.json({ answer: text.join('\n') })
    },
  )
}
