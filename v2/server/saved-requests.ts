import type { Context } from 'hono'
import type { Query } from './database.ts'
import { Refusal } from './request.ts'

/**
 * A device sends each change of a payment with a key of its own, and the same key when it sends that
 * change again because no answer came. The key is kept in the same transaction as the change, so it is
 * there exactly if the change was saved, or if a later try took its place before it arrived.
 */

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** A drawer gives up on what is older than MOST_DAYS in app/data/retries.ts, which has to be less. */
const KEPT_DAYS = 7
/** More tries than anybody makes in one drawer. */
const MOST_EARLIER = 1000

const isKey = (value: unknown): value is string => typeof value === 'string' && UUID.test(value)

/**
 * In a transaction that reads one moment only, a key was saved after that moment. The database says
 * so with the code 40001. The transaction can only be done anew, and then sees the key.
 */
export class KeySavedMeanwhile extends Error {
  readonly code = '40001'
}

async function insertKeys<Row extends { key: string }>(query: Query, text: string, values: unknown[]) {
  try {
    return await query<Row>(text, values)
  } catch (error) {
    if ((error as { code?: string }).code !== '40001') throw error
    throw new KeySavedMeanwhile('A request with the same key was saved at the same moment.', { cause: error })
  }
}

function keyOf(c: Context) {
  const key = c.req.header('Idempotency-Key')
  return isKey(key) ? key.toLowerCase() : null
}

/** Whether this very request was saved before. */
export async function isDone(c: Context, query: Query, me: string) {
  const key = keyOf(c)
  if (!key) return false
  const { rowCount } = await query('select 1 from ekakeibo.saved_requests where person_id = $1 and key = $2', [me, key])
  return Boolean(rowCount)
}

/**
 * Does the change, unless it was done before. Two of one key at the same moment wait for each other
 * here. A change that is refused takes its key away with it. `wanted` is the state that the change
 * asks for, for a later try that has to know what this one did.
 */
export async function once(
  c: Context,
  query: Query,
  me: string,
  change: () => Promise<void>,
  wanted: object | null = null,
) {
  const key = keyOf(c)
  if (key) {
    const { rowCount } = await insertKeys(
      query,
      `insert into ekakeibo.saved_requests (person_id, key, wanted) values ($1, $2, $3::jsonb)
       on conflict do nothing returning key`,
      [me, key, wanted && JSON.stringify(wanted)],
    )
    if (!rowCount) return
    await query(
      `delete from ekakeibo.saved_requests where person_id = $1 and saved_at < now() - make_interval(days => $2)`,
      [me, KEPT_DAYS],
    )
  }
  await change()
}

/** The keys of all tries before this one that got no answer, oldest first. */
export function readEarlier(c: Context, value: unknown): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MOST_EARLIER || !value.every(isKey)) {
    throw new Refusal(400, 'invalid_body')
  }
  const keys = value.map((key) => key.toLowerCase())
  const own = keyOf(c)
  if (own && keys.includes(own)) throw new Refusal(400, 'invalid_body')
  return keys
}

/**
 * What the last of the earlier tries that arrived asked for, or null if none did. Those that did not
 * arrive are cancelled: with their key taken, they write nothing any more. One that is being saved at
 * this moment is waited for. To be called before any row of a payment is locked, or two tries could
 * wait for each other.
 */
export async function lastArrived<Wanted>(query: Query, me: string, earlier: string[]): Promise<Wanted | null> {
  if (!earlier.length) return null
  await insertKeys(
    query,
    `insert into ekakeibo.saved_requests (person_id, key)
     select $1, e.key from unnest($2::uuid[]) with ordinality as e (key, n) order by e.n
     on conflict do nothing`,
    [me, earlier],
  )
  const { rows } = await query<{ wanted: Wanted }>(
    `select r.wanted from ekakeibo.saved_requests r
     where r.person_id = $1 and r.key = any ($2::uuid[]) and r.wanted is not null
     order by array_position($2::uuid[], r.key) desc limit 1`,
    [me, earlier],
  )
  return rows[0]?.wanted ?? null
}
