import type { Hono } from 'hono'
import {
  MOST_ROWS,
  type BankRow,
  type CategoryRule,
  type ExistingRow,
  type ReviewedRow,
  type RuleSuggestion,
  type SavedImport,
} from '../app/data/import-types.ts'
import { CLOSE_DAYS } from '../app/data/import-detect.ts'
import { decimalsOf, scaleAmount } from '../app/data/money.ts'
import type { PersonRoutes } from './api.ts'
import { PAGE_SIZE, readCursor, toPage } from './books.ts'
import type { Query } from './database.ts'
import { createRuleFinder, findDuplicates, suggestRules, wordsOf, type Correction } from './import-matching.ts'
import {
  optionalUuid,
  readBody,
  requireAmount,
  requireDate,
  requireDescription,
  requireId,
  requireName,
  requireUuid,
} from './input.ts'
import { currencyOfOwn, requireOwnCategories } from './payments.ts'
import { mergeIntoNote } from './note-merge.ts'
import { notFound, Refusal } from './request.ts'

const MOST_RULES = 500
/** How far back the corrections go that rules are suggested from. */
const MOST_CORRECTIONS = 5000
const MOST_SUGGESTIONS = 50

function readRows(value: unknown, currency: string) {
  if (!Array.isArray(value) || value.length === 0 || value.length > MOST_ROWS) throw new Refusal(400, 'invalid_rows')
  return (value as unknown[]).map((row): BankRow & { categoryId: string | null; corrected: boolean; mergeInto: string | null } => {
    const { date, description, amount, categoryId, corrected, mergeInto } = (row ?? {}) as Record<string, unknown>
    const category = optionalUuid(categoryId)
    return {
      date: requireDate(date),
      description: requireDescription(description),
      amount: requireAmount(amount, currency),
      categoryId: category,
      // The person chose another category than the one that was offered.
      corrected: corrected === true && category !== null,
      // The note placeholder that the row is merged into, in place of a new transaction.
      mergeInto: optionalUuid(mergeInto),
    }
  })
}

export function addImportRoutes(app: Hono, { asPerson, changeOne }: PersonRoutes) {
  // --- Imports ---

  // Changes nothing. A POST, because the rows do not fit into an address, which would also be logged.
  app.post('/api/imports/review', async (c) => {
    // First, so that nobody without a session can make the server read a large body.
    await asPerson(c, () => Promise.resolve())
    const body = await readBody(c)
    const account = requireUuid(body.accountId)
    const reviewed = await asPerson(c, async ({ personId, query }): Promise<ReviewedRow[]> => {
      const currency = await currencyOfOwn(query, personId, account)
      const rows = readRows(body.rows, currency)
      const dates = rows.map((row) => row.date).sort()
      // All that a row can match closely, not only what has its day and amount.
      const { rows: existing } = await query<BankRow & { noteId: string | null }>(
        // A split transaction is on the statement as one, with all its parts together.
        `select t.date::text, min(t.description) as description, sum(t.amount)::text as amount,
           -- A note placeholder, by one of its parts: all of them are tagged.
           min(t.id::text) filter (where t.is_note) as "noteId"
         from ekakeibo.transactions t
         where t.account_id = $2 and t.owner_id = $1
           and t.date between $3::date - ${CLOSE_DAYS} and $4::date + ${CLOSE_DAYS}
         group by coalesce(t.split_id, t.id), t.date
         order by t.date, min(t.seq)`,
        // Dates as text sort by day.
        [personId, account, dates[0], dates.at(-1)],
      )
      const { rows: rules } = await query<{ words: string; categoryId: string }>(
        `select words, category_id as "categoryId" from ekakeibo.category_rules
         where owner_id = $1 order by created_at, id`,
        [personId],
      )
      const { rows: merchants } = await query<{ merchant: string; categoryId: string | null }>(
        `with named as materialized (
           select n, ekakeibo.merchant_key(description) as merchant
           from unnest($2::text[]) with ordinality as r (description, n)
         ), known as materialized (
           select m.merchant, last.category_id from (select distinct merchant from named where merchant <> '') m
           cross join lateral (
             select t.category_id from ekakeibo.transactions t
             where t.owner_id = $1 and t.merchant = m.merchant and t.category_id is not null
               and t.split_id is null and t.transfer_id is null
             order by t.date desc, t.seq desc limit 1
           ) last
         )
         select named.merchant, known.category_id as "categoryId"
         from named left join known using (merchant) order by n`,
        [personId, rows.map((row) => row.description)],
      )
      const duplicates = findDuplicates(
        rows,
        existing
          // An amount is kept as it was typed, "-4.2"; the answer has the decimals of the currency, as the bank's rows do.
          .map((row) => ({ ...row, amount: scaleAmount(row.amount, 1, 1, decimalsOf(currency)) }))
          .map(({ noteId, ...row }): ExistingRow => (noteId ? { ...row, note: { id: noteId } } : row)),
      )
      const byRule = createRuleFinder(rules)
      return rows.map(({ description }, i) => {
        const { merchant, categoryId: before } = merchants[i]!
        const ruled = byRule(description)
        return {
          duplicate: duplicates[i]!,
          categoryId: ruled ?? before,
          because: ruled ? 'rule' : before ? 'merchant' : null,
          merchant,
        }
      })
    })
    return c.json(reviewed)
  })

  app.post('/api/imports', async (c) => {
    await asPerson(c, () => Promise.resolve())
    const body = await readBody(c)
    const id = requireUuid(body.id)
    const account = requireUuid(body.accountId)
    const fileName = requireDescription(body.fileName)
    await asPerson(c, async ({ personId, query }) => {
      const all = readRows(body.rows, await currencyOfOwn(query, personId, account))
      // Those that are merged into a note placeholder add no transaction.
      const rows = all.filter((row) => !row.mergeInto)
      await requireOwnCategories(query, personId, rows.map((row) => row.categoryId))
      const { rowCount } = await query(
        `insert into ekakeibo.imports (id, owner_id, account_id, file_name) values ($2, $1, $3, $4)
         on conflict (id) do nothing`,
        [personId, id, account, fileName],
      )
      // For example when the answer to the first attempt was lost on the way.
      if (!rowCount) throw new Refusal(409, 'already_saved')
      await query(
        // In the order of the file, which becomes the order within a day.
        `insert into ekakeibo.transactions
           (owner_id, account_id, import_id, category_id, date, description, amount, corrected_at)
         select $1, $2, $3, r.category_id, r.date, r.description, r.amount, case when r.corrected then now() end
         from unnest($4::uuid[], $5::date[], $6::text[], $7::numeric[], $8::boolean[])
           with ordinality as r (category_id, date, description, amount, corrected, n)
         order by r.n`,
        [
          personId,
          account,
          id,
          rows.map((row) => row.categoryId),
          rows.map((row) => row.date),
          rows.map((row) => row.description),
          rows.map((row) => row.amount),
          rows.map((row) => row.corrected),
        ],
      )
      for (const { mergeInto, date, description, amount } of all) {
        if (mergeInto) await mergeIntoNote(query, personId, account, mergeInto, { date, description, amount })
      }
    })
    return c.json({ id }, 201)
  })

  app.get('/api/imports', async (c) => {
    const { seq } = readCursor(c)
    const page = await asPerson(c, async ({ personId, query }) => {
      const { rows: count } = await query<{ total: number }>(
        'select count(*)::int as total from ekakeibo.imports where owner_id = $1',
        [personId],
      )
      const { rows } = await query<SavedImport & { seq: string; date: string }>(
        `select i.id, i.seq::text, i.created_at::date::text as date, i.file_name as "fileName",
           a.name as "accountName", i.created_at as "savedAt",
           (select count(*) from ekakeibo.transactions t
            where t.import_id = i.id and t.owner_id = $1)::int as transactions
         from ekakeibo.imports i join ekakeibo.accounts a on a.id = i.account_id
         where i.owner_id = $1 and ($2::bigint is null or i.seq < $2::bigint)
         order by i.seq desc limit ${PAGE_SIZE + 1}`,
        [personId, seq],
      )
      return toPage<SavedImport>(rows, count[0]!.total)
    })
    return c.json(page)
  })

  // Undoes it: all of its transactions go, also those changed or moved since.
  app.delete('/api/imports/:import', async (c) => {
    const id = requireId(c, 'import')
    await asPerson(c, async ({ personId, query }) => {
      await query('delete from ekakeibo.transactions where import_id = $2 and owner_id = $1', [personId, id])
      const { rowCount } = await query('delete from ekakeibo.imports where id = $2 and owner_id = $1', [personId, id])
      if (!rowCount) throw notFound()
    })
    return c.body(null, 204)
  })

  // --- Category rules ---

  app.get('/api/category-rules', async (c) => {
    const rules = await asPerson(c, async ({ personId, query }) => {
      const { rows } = await query<CategoryRule>(
        `select r.id, r.words, r.category_id as "categoryId", c.item, c.category
         from ekakeibo.category_rules r join ekakeibo.categories c on c.id = r.category_id
         where r.owner_id = $1 order by lower(r.words), r.id`,
        [personId],
      )
      return rows
    })
    return c.json(rules)
  })

  /** The words with single spaces, so that the same words are not a second rule. */
  function requireWords(value: unknown) {
    const words = requireName(value).replace(/\s+/g, ' ')
    if (wordsOf(words).length === 0) throw new Refusal(400, 'invalid_words')
    return words
  }

  async function refuseKnownWords(query: Query, me: string, words: string, except: string | null) {
    const { rowCount } = await query(
      `select 1 from ekakeibo.category_rules
       where owner_id = $1 and lower(words) = lower($2) and id is distinct from $3::uuid`,
      [me, words, except],
    )
    if (rowCount) throw new Refusal(409, 'rule_exists')
  }

  app.post('/api/category-rules', async (c) => {
    const body = await readBody(c)
    const words = requireWords(body.words)
    const category = requireUuid(body.categoryId)
    const id = await asPerson(c, async ({ personId, query }) => {
      await requireOwnCategories(query, personId, [category])
      const { rows: known } = await query<{ count: number }>(
        'select count(*)::int as count from ekakeibo.category_rules where owner_id = $1',
        [personId],
      )
      if (known[0]!.count >= MOST_RULES) throw new Refusal(409, 'too_many')
      await refuseKnownWords(query, personId, words, null)
      const { rows } = await query<{ id: string }>(
        'insert into ekakeibo.category_rules (owner_id, words, category_id) values ($1, $2, $3) returning id',
        [personId, words, category],
      )
      return rows[0]!.id
    })
    return c.json({ id }, 201)
  })

  app.patch('/api/category-rules/:rule', async (c) => {
    const rule = requireId(c, 'rule')
    const body = await readBody(c)
    const words = requireWords(body.words)
    const category = requireUuid(body.categoryId)
    await asPerson(c, async ({ personId, query }) => {
      await requireOwnCategories(query, personId, [category])
      const mine = await query('select 1 from ekakeibo.category_rules where id = $2 and owner_id = $1', [personId, rule])
      if (!mine.rowCount) throw notFound()
      await refuseKnownWords(query, personId, words, rule)
      await query(
        'update ekakeibo.category_rules set words = $3, category_id = $4 where id = $2 and owner_id = $1',
        [personId, rule, words, category],
      )
    })
    return c.body(null, 204)
  })

  app.delete('/api/category-rules/:rule', (c) => {
    const rule = requireId(c, 'rule')
    return changeOne(c, 'delete from ekakeibo.category_rules where id = $2 and owner_id = $1', (me) => [me, rule])
  })
  // --- Suggested rules ---

  app.get('/api/rule-suggestions', async (c) => {
    const suggestions = await asPerson(c, async ({ personId, query }): Promise<RuleSuggestion[]> => {
      const { rows: corrections } = await query<Correction>(
        // The newest first. Parts and sides of a transfer say nothing about a merchant.
        `select t.merchant, t.category_id as "categoryId", t.description from ekakeibo.transactions t
         where t.owner_id = $1 and t.corrected_at is not null and t.category_id is not null
           and t.split_id is null and t.transfer_id is null and t.merchant <> ''
         order by t.corrected_at desc, t.seq desc limit ${MOST_CORRECTIONS}`,
        [personId],
      )
      const { rows: rules } = await query<{ id: string; words: string; categoryId: string }>(
        `select id, words, category_id as "categoryId" from ekakeibo.category_rules
         where owner_id = $1 order by created_at, id`,
        [personId],
      )
      const { rows: dismissed } = await query<{ key: string }>(
        `select key from ekakeibo.dismissed_suggestions where owner_id = $1 and kind = 'rule'`,
        [personId],
      )
      const { rows: categories } = await query<{ id: string; item: string; category: string }>(
        'select id, item, category from ekakeibo.categories where owner_id = $1',
        [personId],
      )
      const names = new Map(categories.map(({ id, item, category }) => [id, { item, category }]))
      return suggestRules(corrections, rules, new Set(dismissed.map((one) => one.key)))
        .slice(0, MOST_SUGGESTIONS)
        .map((suggestion) => ({ ...suggestion, ...names.get(suggestion.categoryId)! }))
    })
    return c.json(suggestions)
  })

  app.post('/api/rule-suggestions/dismiss', async (c) => {
    const body = await readBody(c)
    const words = requireWords(body.words)
    const category = requireUuid(body.categoryId).toLowerCase()
    await asPerson(c, async ({ personId, query }) => {
      await requireOwnCategories(query, personId, [category])
      await query(
        `insert into ekakeibo.dismissed_suggestions (owner_id, kind, key) values ($1, 'rule', $2)
         on conflict do nothing`,
        [personId, `${category} ${words.toLowerCase()}`],
      )
    })
    return c.body(null, 204)
  })
}
