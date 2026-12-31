import type { Hono } from 'hono'
import {
  makeWholeFile,
  WHOLE_FILE_TYPE,
  wholeFileName,
  type FilePerson,
  type Kind,
  type WholeFile,
  type WholeFileSections,
} from '../app/data/whole-file.ts'
import type { PersonRoutes } from './api.ts'
import type { PersonScope } from './database.ts'
import { requireDate } from './input.ts'

/**
 * All books of the signed-in person as one file (app/data/whole-file.ts), to load into a blank system.
 *
 * Only what the person owns, plus their groups with every member and the shares of their own accounts.
 * What others share with them is in the file of its owner.
 */

/**
 * Every table of the schema that the file is written from, and where it goes. A test fails when a
 * table is neither here nor on its list of tables left out, so a new one cannot be forgotten.
 */
export const TABLES_IN_FILE: Record<string, Kind | 'people, by address'> = {
  people: 'people, by address',
  accounts: 'accounts',
  categories: 'categories',
  transactions: 'transactions',
  loose_entries: 'looseEntries',
  budgets: 'budgets',
  budget_months: 'budgetMonths',
  projects: 'projects',
  project_entries: 'projectEntries',
  favourites: 'favourites',
  imports: 'imports',
  category_rules: 'categoryRules',
  dismissed_suggestions: 'dismissedSuggestions',
  groups: 'groups',
  group_members: 'groups',
  invitations: 'invitations',
  account_shares: 'shares',
}

/** A moment as ISO 8601 in UTC, with the microseconds that PostgreSQL keeps. */
const at = (column: string) => `to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`

async function readWholeFile({ personId, query }: PersonScope, exportedAt: string): Promise<WholeFile> {
  const rows = async <Row extends object>(text: string) => (await query<Row>(text, [personId])).rows
  type Rows<K extends Kind> = WholeFileSections[K][number]

  const [exportedBy] = await rows<FilePerson>(
    'select email, display_name as name from ekakeibo.people where id = $1',
  )

  const sections: WholeFileSections = {
    accounts: await rows<Rows<'accounts'>>(
      `select id, name, currency, opening_balance::text as "openingBalance", ${at('created_at')} as "createdAt"
       from ekakeibo.accounts where owner_id = $1 order by created_at, id`,
    ),
    categories: await rows<Rows<'categories'>>(
      `select id, code, item, category, kind, ${at('created_at')} as "createdAt"
       from ekakeibo.categories where owner_id = $1 order by created_at, id`,
    ),
    // A member who is no longer in any group with the person cannot be seen, and so is not named.
    transactions: await rows<Rows<'transactions'>>(
      `select t.id, t.account_id as "accountId", t.category_id as "categoryId", t.date::text, t.description,
         t.amount::text, author.email as author, t.transfer_id as "transferId", t.split_id as "splitId",
         t.import_id as "importId", t.is_note as "isNote", t.splits_to_adjust as "splitsToAdjust",
         t.note, note_author.email as "noteAuthor", t.part_note as "partNote",
         part_note_author.email as "partNoteAuthor", ${at('t.corrected_at')} as "correctedAt",
         ${at('t.created_at')} as "createdAt"
       from ekakeibo.transactions t
       left join ekakeibo.people author on author.id = t.author_id
       left join ekakeibo.people note_author on note_author.id = t.note_author_id
       left join ekakeibo.people part_note_author on part_note_author.id = t.part_note_author_id
       where t.owner_id = $1 order by t.seq`,
    ),
    looseEntries: await rows<Rows<'looseEntries'>>(
      `select id, category_id as "categoryId", date::text, description, amount::text, currency, note,
         ${at('created_at')} as "createdAt"
       from ekakeibo.loose_entries where owner_id = $1 order by seq`,
    ),
    budgets: await rows<Rows<'budgets'>>(
      `select id, category_id as "categoryId", currency, amount::text, period, ${at('created_at')} as "createdAt"
       from ekakeibo.budgets where owner_id = $1 order by created_at, id`,
    ),
    budgetMonths: await rows<Rows<'budgetMonths'>>(
      `select budget_id as "budgetId", month::text, category_id as "categoryId", kind, currency, amount::text, period
       from ekakeibo.budget_months where owner_id = $1 order by budget_id, month`,
    ),
    projects: await rows<Rows<'projects'>>(
      `select id, name, currency, other_currency as "otherCurrency", budget::text, ${at('created_at')} as "createdAt"
       from ekakeibo.projects where owner_id = $1 order by created_at, id`,
    ),
    projectEntries: await rows<Rows<'projectEntries'>>(
      `select id, project_id as "projectId", date::text, description, amount::text, in_other as "inOther",
         rate::text, rate_date::text as "rateDate", ${at('created_at')} as "createdAt"
       from ekakeibo.project_entries where owner_id = $1 order by seq`,
    ),
    // Only on the person's own categories: one of somebody else's could not be placed in a new system.
    favourites: await rows<Rows<'favourites'>>(
      `select list, category_id as "categoryId", currency, "position"
       from ekakeibo.favourites
       where person_id = $1 and category_id in (select id from ekakeibo.categories where owner_id = $1)
       order by list, "position", category_id, currency`,
    ),
    imports: await rows<Rows<'imports'>>(
      `select id, account_id as "accountId", file_name as "fileName", ${at('created_at')} as "createdAt"
       from ekakeibo.imports where owner_id = $1 order by seq`,
    ),
    categoryRules: await rows<Rows<'categoryRules'>>(
      `select id, words, category_id as "categoryId", ${at('created_at')} as "createdAt"
       from ekakeibo.category_rules where owner_id = $1 order by created_at, id`,
    ),
    dismissedSuggestions: await rows<Rows<'dismissedSuggestions'>>(
      `select kind, key, ${at('created_at')} as "createdAt"
       from ekakeibo.dismissed_suggestions where owner_id = $1 order by created_at, kind, key`,
    ),
    groups: await rows<Rows<'groups'>>(
      `select g.id, g.name, ${at('g.created_at')} as "createdAt",
         (select json_agg(json_build_object('email', p.email, 'name', p.display_name, 'role', m.role,
              'joinedAt', ${at('m.joined_at')}) order by m.joined_at, p.email)
          from ekakeibo.group_members m join ekakeibo.people p on p.id = m.person_id
          where m.group_id = g.id) as members
       from ekakeibo.groups g
       where g.id in (select group_id from ekakeibo.group_members where person_id = $1)
       order by g.created_at, g.id`,
    ),
    invitations: await rows<Rows<'invitations'>>(
      `select id, group_id as "groupId", email, ${at('created_at')} as "createdAt", ${at('expires_at')} as "expiresAt"
       from ekakeibo.invitations where invited_by = $1 and expires_at > now() order by created_at, id`,
    ),
    shares: await rows<Rows<'shares'>>(
      `select s.account_id as "accountId", s.group_id as "groupId", p.email, ${at('s.shared_at')} as "sharedAt"
       from ekakeibo.account_shares s join ekakeibo.people p on p.id = s.person_id
       where s.owner_id = $1 order by s.shared_at, s.account_id, p.email`,
    ),
  }
  return makeWholeFile(sections, exportedBy!, exportedAt)
}

export function addWholeExportRoutes(app: Hono, { asPerson }: PersonRoutes) {
  app.get('/api/whole-export', async (c) => {
    // The day where the person is, for the name of the file: only their device knows it.
    const today = requireDate(c.req.query('today'))
    // One view of the books for all sections, so that the counts fit what is beside them.
    const file = await asPerson(c, (scope) => readWholeFile(scope, new Date().toISOString()), { repeatableRead: true })
    return c.body(JSON.stringify(file), 200, {
      'Content-Type': `${WHOLE_FILE_TYPE}; charset=utf-8`,
      'Content-Disposition': `attachment; filename="${wholeFileName(today)}"`,
    })
  })
}
