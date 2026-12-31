import type { Context, Hono } from 'hono'
import {
  cannotPlace,
  KINDS,
  labelOf,
  NOT_BLANK,
  parseWholeFile,
  summarise,
  WholeFileError,
  type Counts,
  type Kind,
  type WholeFigures,
  type WholeFile,
  type WholeFileSummary,
  type WholeImportCheck,
  type WholeImportRefusal,
  type WholeImportResult,
} from '../app/data/whole-file.ts'
import type { PersonRoutes } from './api.ts'
import type { PersonScope } from './database.ts'

/**
 * Loads the file with all books of one person (app/data/whole-file.ts) into a blank system.
 *
 * Blank: the signed-in person owns no accounts, transactions, categories, budgets or projects. Being
 * in a group, or seeing accounts of somebody else, does not count: so the second person can import
 * their own file after the first. Nothing is merged: books that are not empty are refused.
 *
 * Rows keep their ids. What the exporter owned becomes the signed-in person's, whatever address the
 * file was exported under. Everybody else is found by address, or gets a row now (migration 0496), so
 * that their shares are there when they first sign in. Who may sign in is not touched.
 */

/** Stops the load. The transaction is rolled back, and the person gets these words. */
class Stopped extends Error {
  readonly answer: WholeImportRefusal
  constructor(answer: WholeImportRefusal) {
    super(answer.message)
    this.answer = answer
  }
}

const refuse = (c: Context, answer: WholeImportRefusal, status: 400 | 409) => c.json(answer, status)

/** The file and what in it has no place, or a WholeFileError. */
function read(text: string): { file: WholeFile; summary: WholeFileSummary; unplaced: string[] } {
  const file = parseWholeFile(text)
  try {
    return { file, summary: summarise(file), unplaced: cannotPlace(file) }
  } catch {
    // The sections are there, but not what they should hold.
    throw new WholeFileError('This file is damaged: some of its rows cannot be read.')
  }
}

async function isBlank({ personId, query }: PersonScope) {
  const owned = ['accounts', 'transactions', 'categories', 'budgets', 'projects']
    .map((table) => `exists (select from ekakeibo.${table} where owner_id = $1)`)
    .join(' or ')
  const { rows } = await query<{ blank: boolean }>(`select not (${owned}) as blank`, [personId])
  return rows[0]!.blank
}

const field = (key: string, type = 'text') => `(r->>'${key}')::${type}`
const [ID, AT] = [field('id', 'uuid'), field('createdAt', 'timestamptz')]

/**
 * How each section is written, in the order of the foreign keys: the table, and for each column what
 * goes in. `r` is the row of the file, $1 the person, $3 the people of the file by address.
 */
const person = (key: string) => `($3::jsonb->>(r->>'${key}'))::uuid`
const LOADS: [kind: Kind, table: string, columns: Record<string, string>][] = [
  [
    'accounts',
    'accounts',
    { id: ID, owner_id: '$1::uuid', name: field('name'), currency: field('currency'), opening_balance: field('openingBalance', 'numeric'), created_at: AT },
  ],
  [
    'categories',
    'categories',
    { id: ID, owner_id: '$1::uuid', code: field('code'), item: field('item'), category: field('category'), kind: field('kind'), created_at: AT },
  ],
  [
    'imports',
    'imports',
    { id: ID, owner_id: '$1::uuid', account_id: field('accountId', 'uuid'), file_name: field('fileName'), created_at: AT },
  ],
  [
    'transactions',
    'transactions',
    {
      id: ID,
      owner_id: '$1::uuid',
      account_id: field('accountId', 'uuid'),
      category_id: field('categoryId', 'uuid'),
      date: field('date', 'date'),
      description: field('description'),
      amount: field('amount', 'numeric'),
      author_id: person('author'),
      transfer_id: field('transferId', 'uuid'),
      split_id: field('splitId', 'uuid'),
      import_id: field('importId', 'uuid'),
      is_note: field('isNote', 'boolean'),
      splits_to_adjust: field('splitsToAdjust', 'boolean'),
      note: field('note'),
      note_author_id: person('noteAuthor'),
      part_note: field('partNote'),
      part_note_author_id: person('partNoteAuthor'),
      corrected_at: field('correctedAt', 'timestamptz'),
      created_at: AT,
    },
  ],
  [
    'looseEntries',
    'loose_entries',
    {
      id: ID,
      owner_id: '$1::uuid',
      category_id: field('categoryId', 'uuid'),
      date: field('date', 'date'),
      description: field('description'),
      amount: field('amount', 'numeric'),
      currency: field('currency'),
      note: field('note'),
      created_at: AT,
    },
  ],
  [
    'budgets',
    'budgets',
    {
      id: ID,
      owner_id: '$1::uuid',
      category_id: field('categoryId', 'uuid'),
      currency: field('currency'),
      amount: field('amount', 'numeric'),
      period: field('period'),
      created_at: AT,
    },
  ],
  [
    'projects',
    'projects',
    {
      id: ID,
      owner_id: '$1::uuid',
      name: field('name'),
      currency: field('currency'),
      other_currency: field('otherCurrency'),
      budget: field('budget', 'numeric'),
      created_at: AT,
    },
  ],
  [
    'projectEntries',
    'project_entries',
    {
      id: ID,
      project_id: field('projectId', 'uuid'),
      owner_id: '$1::uuid',
      date: field('date', 'date'),
      description: field('description'),
      amount: field('amount', 'numeric'),
      in_other: field('inOther', 'boolean'),
      rate: field('rate', 'numeric'),
      rate_date: field('rateDate', 'date'),
      created_at: AT,
    },
  ],
  [
    'favourites',
    'favourites',
    { person_id: '$1::uuid', list: field('list'), category_id: field('categoryId', 'uuid'), currency: field('currency'), position: field('position', 'integer') },
  ],
  [
    'categoryRules',
    'category_rules',
    { id: ID, owner_id: '$1::uuid', words: field('words'), category_id: field('categoryId', 'uuid'), created_at: AT },
  ],
  ['dismissedSuggestions', 'dismissed_suggestions', { owner_id: '$1::uuid', kind: field('kind'), key: field('key'), created_at: AT }],
  [
    'invitations',
    'invitations',
    {
      id: ID,
      group_id: field('groupId', 'uuid'),
      email: field('email'),
      invited_by: '$1::uuid',
      created_at: AT,
      expires_at: field('expiresAt', 'timestamptz'),
    },
  ],
  [
    'shares',
    'account_shares',
    {
      account_id: field('accountId', 'uuid'),
      owner_id: '$1::uuid',
      group_id: field('groupId', 'uuid'),
      person_id: person('email'),
      shared_at: field('sharedAt', 'timestamptz'),
    },
  ],
]

async function load({ personId, query }: PersonScope, file: WholeFile) {
  // The groups and their people first: everything else may name them.
  const people: Record<string, string> = { [file.exportedBy.email]: personId }
  for (const group of file.groups) {
    const me = group.members.find(({ email }) => email === file.exportedBy.email)!
    await query('select ekakeibo.import_group($1, $2, $3, $4, $5)', [group.id, group.name, group.createdAt, me.role, me.joinedAt])
    for (const member of group.members) {
      if (member === me) continue
      const { rows } = await query<{ id: string }>('select ekakeibo.import_group_member($1, $2, $3, $4, $5) as id', [
        group.id,
        member.email,
        member.name,
        member.role,
        member.joinedAt,
      ])
      people[member.email] = rows[0]!.id
    }
  }

  for (const [kind, table, columns] of LOADS) {
    // In the order of the file, which is the order that the rows get within a day.
    await query(
      `insert into ekakeibo.${table} (${Object.keys(columns).map((column) => `"${column}"`).join(', ')})
       select ${Object.values(columns).join(', ')}
       from jsonb_array_elements($2::jsonb) with ordinality as e (r, place)
       where $3::jsonb is not null
       order by place`,
      [personId, JSON.stringify(file[kind]), JSON.stringify(people)],
    )
    // Loading the budgets wrote this month for each. The file has all months as they were.
    if (kind === 'budgets') await query('select ekakeibo.import_budget_months($1)', [JSON.stringify(file.budgetMonths)])
  }
}

/**
 * The counts per kind and the total per account, as the database has them for this person. Of the
 * groups only those of the file: being in another one does not stand in the way of an import.
 */
async function readFigures({ personId, query }: PersonScope, groups: string[]): Promise<WholeFigures> {
  const mine = (table: string, column = 'owner_id') => `(select count(*) from ekakeibo.${table} where ${column} = $1)`
  const counted: Record<Kind, string> = {
    accounts: mine('accounts'),
    categories: mine('categories'),
    transactions: mine('transactions'),
    looseEntries: mine('loose_entries'),
    budgets: mine('budgets'),
    budgetMonths: mine('budget_months'),
    projects: mine('projects'),
    projectEntries: mine('project_entries'),
    // As the export: only on the person's own categories.
    favourites: `(select count(*) from ekakeibo.favourites
      where person_id = $1 and category_id in (select id from ekakeibo.categories where owner_id = $1))`,
    imports: mine('imports'),
    categoryRules: mine('category_rules'),
    dismissedSuggestions: mine('dismissed_suggestions'),
    groups: `(select count(*) from ekakeibo.group_members where person_id = $1 and group_id = any ($2::uuid[]))`,
    invitations: mine('invitations', 'invited_by'),
    shares: mine('account_shares'),
  }
  const { rows } = await query<Record<Kind, number>>(
    `select ${KINDS.map((kind) => `${counted[kind]}::int as "${kind}"`).join(', ')}`,
    [personId, groups],
  )
  const totals = await query<WholeFigures['accountTotals'][number]>(
    `select a.id as "accountId", a.name, a.currency, (a.opening_balance + coalesce(sum(t.amount), 0))::text as total
     from ekakeibo.accounts a left join ekakeibo.transactions t on t.account_id = a.id
     where a.owner_id = $1 group by a.id order by a.created_at, a.id`,
    [personId],
  )
  return { counts: rows[0] as Counts, accountTotals: totals.rows }
}

/** What differs between the file and what was loaded, in plain words. */
function differences(file: WholeFigures, database: WholeFigures): string[] {
  const differing = KINDS.filter((kind) => file.counts[kind] !== database.counts[kind]).map(
    (kind) => `${labelOf(kind, 2)} (${file.counts[kind]} in the file, ${database.counts[kind]} loaded)`,
  )
  const loaded = new Map(database.accountTotals.map(({ accountId, total }) => [accountId, total]))
  for (const { accountId, name, total } of file.accountTotals) {
    if (loaded.get(accountId) !== total) differing.push(`the total of the account "${name}"`)
  }
  return differing
}

export function addWholeImportRoutes(app: Hono, { asPerson }: PersonRoutes) {
  app.post('/api/whole-import/check', async (c) => {
    const text = await c.req.text()
    const check = await asPerson(c, async (scope): Promise<WholeImportCheck | WholeFileError> => {
      let parsed
      try {
        parsed = read(text)
      } catch (error) {
        if (error instanceof WholeFileError) return error
        throw error
      }
      const { summary, unplaced } = parsed
      const known = await scope.query<{ email: string }>('select ekakeibo.known_addresses($1) as email', [
        summary.people.map(({ email }) => email),
      ])
      const here = new Set(known.rows.map(({ email }) => email))
      return {
        summary: {
          ...summary,
          // The exporter becomes the signed-in person, whatever the address in the file.
          people: summary.people.map((named, index) => ({ ...named, exists: index === 0 || here.has(named.email) })),
        },
        blank: await isBlank(scope),
        cannotPlace: unplaced,
      }
    })
    if (check instanceof WholeFileError) return refuse(c, { error: 'whole_file', message: check.message }, 400)
    return c.json(check)
  })

  app.post('/api/whole-import', async (c) => {
    const text = await c.req.text()
    try {
      const result = await asPerson(c, async (scope): Promise<WholeImportResult> => {
        const { file, summary, unplaced } = read(text)
        if (!(await isBlank(scope))) throw new Stopped({ error: 'not_blank', message: NOT_BLANK })
        if (unplaced.length) {
          throw new Stopped({
            error: 'cannot_place',
            message: 'Some of this file cannot be placed, so nothing was imported.',
            cannotPlace: unplaced,
          })
        }
        await load(scope, file)
        const figures: WholeImportResult = {
          file: { counts: summary.counts, accountTotals: summary.accountTotals },
          database: await readFigures(scope, file.groups.map(({ id }) => id)),
        }
        const differing = differences(figures.file, figures.database)
        if (differing.length) {
          throw new Stopped({
            error: 'mismatch',
            message: `After loading, these did not match the file: ${differing.join(', ')}. Nothing was kept.`,
            ...figures,
          })
        }
        return figures
      })
      return c.json(result)
    } catch (error) {
      // In every case here the transaction was rolled back, so nothing of the file is left.
      if (error instanceof WholeFileError) return refuse(c, { error: 'whole_file', message: error.message }, 400)
      if (error instanceof Stopped) return refuse(c, error.answer, error.answer.error === 'not_blank' ? 409 : 400)
      // What the database refused: a row that breaks one of its rules.
      const { code, message, table } = error as { code?: unknown; message?: string; table?: string }
      if (typeof code === 'string' && /^(22|23|42501)/.test(code)) {
        console.error('POST /api/whole-import failed:', message)
        const where = table ? ` A row of "${table}" was refused.` : ''
        return refuse(c, { error: 'import_failed', message: `The import failed and nothing was kept.${where}` }, 400)
      }
      throw error
    }
  })
}
