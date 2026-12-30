import type { Context, Hono } from 'hono'
import { budgetFigures, budgetOfMonth, budgetPeriod } from '../app/data/budget-figures.ts'
import type { CategoryDetails } from '../app/data/books-types.ts'
import { isDate, monthEnd, monthsBetween } from '../app/data/dates.ts'
import { addAmounts, decimalsOf, negate, scaleAmount } from '../app/data/money.ts'
import { cursorAfterNote, firstPage } from '../app/data/note-places.ts'
import { budgetTotals, cashFlowTotals } from '../app/data/totals.ts'
import { MOST_NOTE, MOST_PART_NOTE } from '../app/data/types.ts'
import { counterpart, MOST_PARTS, type SplitPart } from '../app/data/transfer-types.ts'
import type {
  AccountSummary,
  BudgetLine,
  BudgetList,
  BudgetMonths,
  CashFlow,
  CashFlowLine,
  CashFlowMonth,
  Favourite,
  FavouriteList,
  Flow,
  Note,
  Page,
  SharedPayment,
  Transaction,
  TransactionPage,
} from '../app/data/types.ts'
import type { PersonRoutes } from './api.ts'
import { changed, combine, isSplit, pick, sameState, type State } from './combine.ts'
import type { Query } from './database.ts'
import {
  optionalUuid,
  readBody,
  readNote,
  readSearch,
  readVersion,
  requireAmount,
  requireCurrency,
  requireDate,
  requireId,
  requireMonth,
  requireName,
  requireOneOf,
  requireUuid,
} from './input.ts'
import { readSeen, readWanted, requireNote, stateOf } from './payment-state.ts'
import { addPayment, readParts, readPayment, requireOwnCategories, totalOf } from './payments.ts'
import { notFound, Refusal } from './request.ts'
import { isDone, KeySavedMeanwhile, lastArrived, once, readEarlier } from './saved-requests.ts'
import { joinParts, lockPayment, lockRows, readRows, saveParts, type PartRow } from './splits.ts'

export const PAGE_SIZE = 100
/** Categories are read all at once, to choose from. V1 read no more than 1000 rows of them. */
const MOST_CATEGORIES = 1000
const MOST_FAVOURITES = 200
/** Ten years of budgets at once. */
const MOST_MONTHS = 120

/** The ids of the accounts that the person $1 sees: their own and those shared with them. */
export const VISIBLE_ACCOUNTS = `
  select own.id from ekakeibo.accounts own where own.owner_id = $1
  union select s.account_id from ekakeibo.account_shares s where s.person_id = $1`

/** The owners whose categories the person $1 sees. */
const VISIBLE_OWNERS = `select $1::uuid union select s.owner_id from ekakeibo.account_shares s where s.person_id = $1`

/** What the filter for categories sends for records without one. */
const NO_CATEGORY = 'none'

interface Cursor {
  date: string | null
  seq: string | null
}

/**
 * Where the transaction `t` stands within its day: at its own number, or if it is a part of a split,
 * at that of the first part that was saved. So the parts stand together.
 */
const placeOf = (t: string) =>
  `case when ${t}.split_id is null then ${t}.seq else (select min(p.seq) from ekakeibo.transactions p
     where p.split_id = ${t}.split_id and p.account_id = ${t}.account_id) end`

/** Names the last record of the page before, so that a new or deleted one does not repeat or skip another. */
export function readCursor(c: Context): Cursor {
  const cursor = c.req.query('cursor')
  if (cursor === undefined) return { date: null, seq: null }
  const [, date = '', seq = ''] = /^(\d{4}-\d{2}-\d{2})\|(\d{1,18})$/.exec(cursor) ?? []
  if (!isDate(date)) throw new Refusal(400, 'invalid_cursor')
  return { date: requireDate(date), seq }
}

/**
 * As above, in the list of transactions, which has the old notes on accounts too. A page can end after
 * either of them, and the cursor says after which.
 */
function readListCursor(c: Context): Cursor & { afterNote: boolean } {
  const [, date, seq] = /^(\d{4}-\d{2}-\d{2})\|note\|(\d{1,18})$/.exec(c.req.query('cursor') ?? '') ?? []
  if (!date || !seq) return { ...readCursor(c), afterNote: false }
  if (!isDate(date)) throw new Refusal(400, 'invalid_cursor')
  return { date: requireDate(date), seq, afterNote: true }
}

/** Of one record more than a page, which only shows that there is a next page. */
export function toPage<T>(rows: (T & { seq: string; date: string })[], total: number): Page<T> {
  const items = rows.slice(0, PAGE_SIZE)
  const last = items.at(-1)
  return {
    // The place in the database stays out of the records; the cursor has what is needed of it.
    items: items.map((item) => ({ ...item, seq: undefined })),
    nextCursor: rows.length > PAGE_SIZE && last ? `${last.date}|${last.seq}` : null,
    total,
  }
}

function readIds(c: Context, name: string) {
  const ids = c.req.queries(name) ?? []
  return ids.slice(0, MOST_CATEGORIES)
}

export function readCategoryFilter(c: Context) {
  const ids = readIds(c, 'category')
  return { ids: ids.filter((id) => id !== NO_CATEGORY).map(requireUuid), none: ids.includes(NO_CATEGORY) }
}

async function requireOwnCategory(query: Query, me: string, category: string | null) {
  if (!category) return
  const { rowCount } = await query('select 1 from ekakeibo.categories where id = $2 and owner_id = $1', [me, category])
  if (!rowCount) throw notFound()
}

const toOtherSide = ({ amount, currency, ...side }: { date: string; accountName: string; amount: string; currency: string }) => ({
  ...side,
  money: { amount, currency },
})

/** The budgets of the person $1 with their figures as of `today`, sorted by category. */
export async function readBudgetLines(
  query: Query,
  personId: string,
  today: string,
  { search = '', categoryIds = [] }: { search?: string; categoryIds?: string[] } = {},
): Promise<BudgetLine[]> {
  const [month, year] = [budgetPeriod('monthly', today), budgetPeriod('yearly', today)]
  const { rows } = await query<Omit<BudgetLine, 'accrued' | 'budgetToDate' | 'remaining'>>(
    `select b.id, c.id as "categoryId", c.item, c.category, c.kind, b.period, b.currency,
       b.amount::text as budget,
       -- Also what is on accounts shared with the person, under a category of the account's owner with
       -- the same code as the budget's own.
       (select coalesce(sum(t.amount), 0) from ekakeibo.transactions t
          join ekakeibo.accounts a on a.id = t.account_id and a.currency = b.currency
          left join ekakeibo.categories tc on tc.id = t.category_id
        where t.transfer_id is null
          and ((t.owner_id = $1 and t.category_id = b.category_id)
            or (t.owner_id <> $1 and lower(tc.code) = lower(c.code)
              and t.account_id in (select s.account_id from ekakeibo.account_shares s where s.person_id = $1)))
          and t.date >= case b.period when 'monthly' then $4::date else $5::date end
          and t.date < $6::date)::text as used
     from ekakeibo.budgets b join ekakeibo.categories c on c.id = b.category_id
     where b.owner_id = $1
       and ($2 = '' or position(lower($2) in lower(c.item)) > 0)
       and (cardinality($3::uuid[]) = 0 or c.id = any ($3::uuid[]))
     order by lower(c.category), c.category, lower(c.item), b.currency, b.id`,
    [personId, search, categoryIds, month.from, year.from, month.to],
  )
  return rows.map((line): BudgetLine => ({
    ...line,
    ...budgetFigures(line, line.kind === 'spending' ? negate(line.used) : line.used, today),
  }))
}

/**
 * What the person $1 spent in each month from `from` to `until`, both "YYYY-MM", against the budgets
 * as they were then. The spending is that on all accounts they see, as in Cash Flow; the budgets are their own.
 */
async function readBudgetMonths(query: Query, personId: string, from: string, until: string): Promise<BudgetMonths[]> {
  const { rows } = await query<{
    currency: string
    month: string
    spent: string
    isKept: boolean
    monthly: string
    yearly: string
  }>(
    `with months as (
       select generate_series($2::date, $3::date, interval '1 month')::date as month
     ), spent as (
       -- As in Cash Flow: without a category, what went out is spending. Transfers are not.
       select a.currency, date_trunc('month', t.date)::date as month, -sum(t.amount) as amount
       from ekakeibo.transactions t
       join ekakeibo.accounts a on a.id = t.account_id
       left join ekakeibo.categories c on c.id = t.category_id
       where t.account_id = any (array(${VISIBLE_ACCOUNTS})) and t.transfer_id is null
         and t.date >= $2::date and t.date < $3::date + interval '1 month'
         and (c.kind = 'spending' or (t.category_id is null and t.amount < 0))
       group by 1, 2
     ), kept as (
       select k.currency, k.amount, k.period, k.month as from_month,
         lead(k.month) over (partition by k.budget_id order by k.month) as next_month
       from ekakeibo.budget_months k where k.owner_id = $1 and k.kind = 'spending'
     ), planned as (
       select k.currency, m.month,
         coalesce(sum(k.amount) filter (where k.period = 'monthly'), 0) as monthly,
         coalesce(sum(k.amount) filter (where k.period = 'yearly'), 0) as yearly
       from months m join kept k on k.from_month <= m.month and (k.next_month is null or k.next_month > m.month)
       group by 1, 2
     )
     select c.currency, to_char(m.month, 'YYYY-MM') as month, coalesce(s.amount, 0)::text as spent,
       p.month is not null as "isKept", coalesce(p.monthly, 0)::text as monthly, coalesce(p.yearly, 0)::text as yearly
     from (select currency from spent union select currency from planned) c
     cross join months m
     left join spent s on s.currency = c.currency and s.month = m.month
     left join planned p on p.currency = c.currency and p.month = m.month
     order by c.currency, m.month`,
    [personId, `${from}-01`, `${until}-01`],
  )
  const byCurrency = new Map<string, BudgetMonths>()
  for (const { currency, month, spent, isKept, monthly, yearly } of rows) {
    const line: BudgetMonths = byCurrency.get(currency) ?? { currency, months: [] }
    line.months.push({
      month,
      spent: scaleAmount(spent, 1, 1, decimalsOf(currency)),
      budget: isKept ? budgetOfMonth({ monthly, yearly }, currency) : null,
    })
    byCurrency.set(currency, line)
  }
  return [...byCurrency.values()]
}

/**
 * What is on the accounts that the person sees, and what came in and went out in the year of
 * `month` up to it. With `account`, only that one is summed, and only if they see it.
 */
async function readAccountSummary(
  query: Query,
  personId: string,
  month: string,
  account: string | null,
): Promise<AccountSummary> {
  const { rows: accounts } = await query<{ accountId: string; currency: string; opening: string; balance: string }>(
    `select a.id as "accountId", a.currency, a.opening_balance::text as opening,
       (a.opening_balance + coalesce((select sum(t.amount) from ekakeibo.transactions t
          where t.account_id = a.id), 0))::text as balance
     from ekakeibo.accounts a where a.id = any (array(${VISIBLE_ACCOUNTS}))
     order by a.currency, a.id`,
    [personId],
  )
  const { rows: months } = await query<{
    currency: string
    month: number
    in: string
    out: string
    net: string
    change: string
  }>(
    // For "in", "out" and "net", one account counts everything that changed it, and several leave out
    // what only moved between them. "change" is everything, for what is on the accounts. Month 0 is all
    // that came before the year.
    `select a.currency, case when t.date < $2::date then 0 else extract(month from t.date)::int end as month,
       coalesce(sum(t.amount) filter (where t.amount > 0 and ($4::uuid is not null or t.transfer_id is null)), 0)::text
         as "in",
       coalesce(-sum(t.amount) filter (where t.amount < 0 and ($4::uuid is not null or t.transfer_id is null)), 0)::text
         as "out",
       coalesce(sum(t.amount) filter (where $4::uuid is not null or t.transfer_id is null), 0)::text as net,
       sum(t.amount)::text as change
     from ekakeibo.transactions t join ekakeibo.accounts a on a.id = t.account_id
     where t.account_id = any (array(${VISIBLE_ACCOUNTS}))
       and ($4::uuid is null or t.account_id = $4::uuid)
       and t.date < $3::date
     group by 1, 2`,
    [personId, `${month.slice(0, 4)}-01-01`, monthEnd(month), account],
  )
  const count = Number(month.slice(5))
  const chosen = accounts.filter((one) => account === null || one.accountId === account.toLowerCase())
  return {
    balances: accounts.map(({ accountId, balance }) => ({ accountId, balance })),
    currencies: [...new Set(chosen.map((one) => one.currency))].map((currency) => {
      const zero = scaleAmount('0', 1, 1, decimalsOf(currency))
      const own = months.filter((line) => line.currency === currency)
      const now = own.find((line) => line.month === count)
      const changeIn = (one: number) => own.find((line) => line.month === one)?.change ?? zero
      const before = addAmounts(
        zero,
        ...chosen.filter((one) => one.currency === currency).map((one) => one.opening),
        changeIn(0),
      )
      let running = before
      return {
        currency,
        balance: addAmounts(zero, ...chosen.filter((one) => one.currency === currency).map((one) => one.balance)),
        in: addAmounts(zero, now?.in ?? zero),
        out: addAmounts(zero, now?.out ?? zero),
        months: Array.from({ length: count }, (_, i) =>
          addAmounts(zero, own.find((line) => line.month === i + 1)?.net ?? zero),
        ),
        cash: { before, months: Array.from({ length: count }, (_, i) => (running = addAmounts(running, changeIn(i + 1)))) },
      }
    }),
  }
}

/**
 * What the lines of Cash Flow add up to, for each month from `from` to `until`: the same accounts,
 * the same transactions and the same split into income and spending.
 */
async function readCashFlowMonths(
  query: Query,
  personId: string,
  from: string,
  until: string,
  categories: { ids: string[]; none: boolean },
): Promise<CashFlowMonth[]> {
  const { rows } = await query<{ month: string; currency: string; kind: 'income' | 'spending'; amount: string }>(
    `with visible as materialized (
       select a.id, a.currency from ekakeibo.accounts a where a.id in (${VISIBLE_ACCOUNTS})
     )
     select to_char(t.date, 'YYYY-MM') as month, v.currency,
       coalesce(c.kind, case when t.category_id is null and t.amount < 0 then 'spending' else 'income' end) as kind,
       sum(t.amount)::text as amount
     from ekakeibo.transactions t join visible v on v.id = t.account_id
     left join ekakeibo.categories c on c.id = t.category_id
     where t.date >= $2::date and t.date < $3::date + interval '1 month' and t.transfer_id is null
       and ((cardinality($4::uuid[]) = 0 and not $5::boolean)
         or t.category_id = any ($4::uuid[]) or ($5::boolean and t.category_id is null))
     group by 1, 2, 3
     order by 1, 2`,
    [personId, `${from}-01`, `${until}-01`, categories.ids, categories.none],
  )
  const months = new Map<string, CashFlowMonth>()
  for (const { month, currency, kind, amount } of rows) {
    const key = `${month} ${currency}`
    const sum = months.get(key) ?? { month, currency, income: '0.00', spending: '0.00', net: '0.00' }
    months.set(key, { ...sum, [kind]: addAmounts(sum[kind], amount), net: addAmounts(sum.net, amount) })
  }
  return [...months.values()]
}

export function addBookRoutes(app: Hono, { asPerson, changeOne }: PersonRoutes) {
  // --- Categories ---

  app.get('/api/categories', async (c) => {
    const categories = await asPerson(c, async ({ personId, query }) => {
      const { rows } = await query<CategoryDetails>(
        `select c.id, c.owner_id as "ownerId", c.owner_id = $1 as "isMine", c.code, c.item, c.category, c.kind,
           case when c.owner_id = $1
             then (select count(*) from ekakeibo.transactions t where t.category_id = c.id)::int end as uses
         from ekakeibo.categories c where c.owner_id in (${VISIBLE_OWNERS})
         order by c.owner_id <> $1, lower(c.category), lower(c.item), c.id`,
        [personId],
      )
      return rows
    })
    return c.json(categories)
  })

  async function readCategory(c: Context) {
    const body = await readBody(c)
    return [
      requireName(body.code),
      requireName(body.item),
      requireName(body.category),
      requireOneOf(body.kind, ['income', 'spending'], 'invalid_kind'),
    ]
  }

  async function refuseKnownCode(query: Query, me: string, code: string, except: string | null) {
    const { rowCount } = await query(
      `select 1 from ekakeibo.categories
       where owner_id = $1 and lower(code) = lower($2) and id is distinct from $3::uuid`,
      [me, code, except],
    )
    if (rowCount) throw new Refusal(409, 'code_taken')
  }

  app.post('/api/categories', async (c) => {
    const values = await readCategory(c)
    const id = await asPerson(c, async ({ personId, query }) => {
      const { rows: known } = await query<{ count: number }>(
        'select count(*)::int as count from ekakeibo.categories where owner_id = $1',
        [personId],
      )
      if (known[0]!.count >= MOST_CATEGORIES) throw new Refusal(409, 'too_many')
      await refuseKnownCode(query, personId, values[0]!, null)
      const { rows } = await query<{ id: string }>(
        `insert into ekakeibo.categories (owner_id, code, item, category, kind)
         values ($1, $2, $3, $4, $5) returning id`,
        [personId, ...values],
      )
      return rows[0]!.id
    })
    return c.json({ id }, 201)
  })

  app.patch('/api/categories/:category', async (c) => {
    const category = requireId(c, 'category')
    const values = await readCategory(c)
    await asPerson(c, async ({ personId, query }) => {
      await requireOwnCategory(query, personId, category)
      await refuseKnownCode(query, personId, values[0]!, category)
      await query(
        `update ekakeibo.categories set code = $3, item = $4, category = $5, kind = $6
         where id = $2 and owner_id = $1`,
        [personId, category, ...values],
      )
    })
    return c.body(null, 204)
  })

  // Its transactions and notes stay, without a category. Its budgets go.
  app.delete('/api/categories/:category', (c) => {
    const category = requireId(c, 'category')
    return changeOne(c, 'delete from ekakeibo.categories where id = $2 and owner_id = $1', (me) => [me, category])
  })

  // --- Transactions ---

  app.get('/api/account-summary', async (c) => {
    const month = requireMonth(c.req.query('month'))
    const account = c.req.query('account')
    const id = account === undefined ? null : requireUuid(account)
    return c.json(await asPerson(c, ({ personId, query }) => readAccountSummary(query, personId, month, id)))
  })

  app.get('/api/transactions', async (c) => {
    const search = readSearch(c)
    const accounts = readIds(c, 'account').map(requireUuid)
    const categories = readCategoryFilter(c)
    const asked = c.req.query('currency')
    const currency = asked === undefined ? null : requireCurrency(asked)
    const inMonth = c.req.query('month')
    const month = inMonth === undefined ? null : `${requireMonth(inMonth)}-01`
    const cursor = readListCursor(c)
    const page = await asPerson(c, async ({ personId, query }): Promise<TransactionPage> => {
      const matching = `
        from ekakeibo.transactions t join ekakeibo.accounts a on a.id = t.account_id
        where t.account_id = any (array(${VISIBLE_ACCOUNTS}))
          -- A line break is in none of them, so nothing is found across two.
          and ($2 = '' or position(lower($2) in lower(concat_ws(E'\\n', t.description, t.note, t.part_note))) > 0)
          and (cardinality($3::uuid[]) = 0 or t.account_id = any ($3::uuid[]))
          -- A transfer is under no category, as in the sums by category.
          and ((cardinality($4::uuid[]) = 0 and not $5::boolean)
            or (t.transfer_id is null
              and (t.category_id = any ($4::uuid[]) or ($5::boolean and t.category_id is null))))
          and ($6::text is null or a.currency = $6::text)
          and ($7::date is null or (t.date >= $7::date and t.date < $7::date + interval '1 month'))`
      const filter = [personId, search, accounts, categories.ids, categories.none, currency, month]
      const { rows: sums } = await query<
        Omit<Flow, 'moved'> & { count: number; payments: number; net: string; moved: string | null }
      >(
        // Money in and out without what was only moved from or to another account.
        `select a.currency, count(*)::int as count, count(distinct coalesce(t.split_id, t.id))::int as payments,
           sum(t.amount)::text as net,
           coalesce(sum(t.amount) filter (where t.amount > 0 and t.transfer_id is null), 0)::text as "in",
           coalesce(sum(t.amount) filter (where t.amount < 0 and t.transfer_id is null), 0)::text as "out",
           (sum(t.amount) filter (where t.transfer_id is not null))::text as moved
         ${matching} group by a.currency order by a.currency`,
        filter,
      )
      const { rows } = await query<
        Omit<
          Transaction,
          'money' | 'splitId' | 'allParts' | 'transfer' | 'note' | 'noteBy' | 'partNote' | 'partNoteBy' | 'addedBy'
        > & {
          seq: string
          place: string
          currency: string
          amount: string
          splitId: string | null
          splitAmount: string | null
          splitParts: number | null
          splitBalance: string | null
          allParts: (Omit<SplitPart, 'transfer'> & { other: Parameters<typeof counterpart>[0] | null })[] | null
          note: string | null
          noteBy: string | null
          partNote: string | null
          partNoteBy: string | null
          addedBy: string | null
          isTransfer: boolean
          other: { date: string; accountName: string; amount: string; currency: string } | null
        }
      >(
        // The balance is made from everything on the account, not only from what matches. The parts of
        // a split stand where the first of them was saved, so that nothing of that day comes between.
        `with page as materialized (
           select t.*, a.name as account_name, a.currency, ${placeOf('t')} as place ${matching}
             and ($8::date is null or (t.date, ${placeOf('t')}) < ($8::date, $9::bigint))
           -- So many more than a page that the split at its end is read whole.
           order by t.date desc, place desc, t.seq desc limit ${PAGE_SIZE + MOST_PARTS}
         ), balances as (
           select x.id, a.opening_balance
             + sum(x.amount) over (partition by x.account_id order by x.date, ${placeOf('x')}, x.seq) as balance
           from ekakeibo.transactions x join ekakeibo.accounts a on a.id = x.account_id
           where x.account_id = any (array(select page.account_id from page))
         )
         select page.id, page.seq::text, page.place::text, page.date::text, page.description,
           page.category_id as "categoryId", whole.amount as "splitAmount", whole.parts as "splitParts",
           whole.balance as "splitBalance", own.parts as "allParts",
           c.item, page.account_id as "accountId", page.account_name as "accountName",
           page.currency, page.amount::text, b.balance::text, page.owner_id = $1 as "isMine",
           page.split_id as "splitId", page.transfer_id is not null as "isTransfer", other.side as other,
           page.note, page.part_note as "partNote",
           -- Who added it, if not the owner of the account.
           case when page.author_id <> page.owner_id then added_by.display_name end as "addedBy",
           -- Who wrote it, if it was somebody else.
           case when page.note is not null and page.note_author_id is distinct from $1
             then coalesce(author.display_name, 'Somebody who left') end as "noteBy",
           case when page.part_note is not null and page.part_note_author_id is distinct from $1
             then coalesce(part_author.display_name, 'Somebody who left') end as "partNoteBy"
         from page join balances b on b.id = page.id
         left join ekakeibo.categories c on c.id = page.category_id
         left join ekakeibo.people author on author.id = page.note_author_id
         left join ekakeibo.people part_author on part_author.id = page.part_note_author_id
         left join ekakeibo.people added_by on added_by.id = page.author_id
         -- The other side of a transfer, only if this person sees its account too.
         left join lateral (
           select json_build_object('date', o.date, 'accountName', oa.name, 'amount', o.amount::text,
             'currency', oa.currency) as side
           from ekakeibo.transactions o join ekakeibo.accounts oa on oa.id = o.account_id
           where o.transfer_id = page.transfer_id and o.id <> page.id
             and o.account_id = any (array(${VISIBLE_ACCOUNTS}))
         ) other on true
         -- The split as a whole, with the parts that do not match too.
         left join lateral (
           select sum(x.amount)::text as amount, count(*)::int as parts,
             -- After the last of its parts.
             (array_agg(xb.balance order by x.seq desc))[1]::text as balance
           from ekakeibo.transactions x join balances xb on xb.id = x.id
           where x.split_id = page.split_id and x.account_id = page.account_id
         ) whole on page.split_id is not null
         -- For the owner, who can open it from any of its parts: all of them, as readRows() gives them.
         left join lateral (
           select json_agg(json_build_object('id', x.id, 'amount', x.amount::text, 'categoryId', x.category_id,
             'note', x.part_note, 'isTransfer', x.transfer_id is not null, 'other', o.side) order by x.seq) as parts
           from ekakeibo.transactions x
           left join lateral (
             select json_build_object('date', y.date, 'accountName', ya.name, 'amount', y.amount::text) as side
             from ekakeibo.transactions y join ekakeibo.accounts ya on ya.id = y.account_id
             where y.owner_id = $1 and y.transfer_id = x.transfer_id and y.id <> x.id
           ) o on true
           where x.split_id = page.split_id and x.owner_id = $1
         ) own on page.split_id is not null and page.owner_id = $1
         order by page.date desc, page.place desc, page.seq desc`,
        // The notes of a day stand after its transactions, so after a note only earlier days are left.
        [...filter, cursor.date, cursor.afterNote ? '0' : cursor.seq],
      )

      // The notes that were written for an account before notes were on payments. Whoever sees the
      // account sees them; its owner and who wrote one can delete it. They are in no sum here.
      const matchingNotes = `
        from ekakeibo.notes n join ekakeibo.accounts a on a.id = n.account_id
        where n.account_id = any (array(${VISIBLE_ACCOUNTS}))
          and ($2 = '' or position(lower($2) in lower(n.description)) > 0)
          and (cardinality($3::uuid[]) = 0 or n.account_id = any ($3::uuid[]))
          and ((cardinality($4::uuid[]) = 0 and not $5::boolean)
            or n.category_id = any ($4::uuid[]) or ($5::boolean and n.category_id is null))
          and ($6::text is null or n.currency = $6::text)
          and ($7::date is null or (n.date >= $7::date and n.date < $7::date + interval '1 month'))`
      const { rows: counted } = await query<{ count: number }>(`select count(*)::int as count ${matchingNotes}`, filter)
      const noteCount = counted[0]!.count
      type NoteRow = Omit<Note, 'money'> & { seq: string; amount: string; currency: string }
      // Most people have none.
      const { rows: noteRows } = noteCount === 0 ? { rows: [] } : await query<NoteRow>(
        `with page as materialized (
           select n.*, a.name as account_name ${matchingNotes}
             and ($8::date is null or n.date < $8::date
               or (n.date = $8::date and ($9::bigint is null or n.seq < $9::bigint)))
           order by n.date desc, n.seq desc limit ${PAGE_SIZE + 1}
         )
         select page.id, page.seq::text, page.date::text, page.description, c.item, page.amount::text,
           page.currency, page.account_id as "accountId", page.account_name as "accountName",
           case when page.author_id <> $1 then coalesce(p.display_name, 'Somebody who left') end as "authorName",
           $1 in (page.owner_id, page.author_id) as "canDelete"
         from page
         left join ekakeibo.categories c on c.id = page.category_id
         left join ekakeibo.people p on p.id = page.author_id
         order by page.date desc, page.seq desc`,
        // After a transaction, all notes of its day are still to come.
        [...filter, cursor.date, cursor.afterNote ? cursor.seq : null],
      )
      const { rows: shown, notes, last } = firstPage(rows, noteRows, PAGE_SIZE)
      const { rows: days } = await query<{ date: string; currency: string; amount: string }>(
        // One account counts everything that changed it. Several leave out what only moved between them.
        `select t.date::text, a.currency, sum(t.amount)::text as amount
         from ekakeibo.transactions t join ekakeibo.accounts a on a.id = t.account_id
         where t.account_id = any (array(${VISIBLE_ACCOUNTS}))
           and (cardinality($2::uuid[]) = 0 or t.account_id = any ($2::uuid[]))
           and ($3::text is null or a.currency = $3::text)
           and (cardinality($2::uuid[]) = 1 or t.transfer_id is null)
           and t.date = any ($4::date[])
         group by t.date, a.currency order by t.date desc, a.currency`,
        [personId, accounts, currency, [...new Set(shown.map((row) => row.date))]],
      )
      return {
        items: shown.map(
          ({
            currency: of,
            amount,
            splitId,
            splitAmount,
            splitParts,
            splitBalance,
            allParts,
            note,
            noteBy,
            partNote,
            partNoteBy,
            addedBy,
            isTransfer,
            other,
            ...row
          }) => ({
            ...row,
            // The places in the database stay out of the records; the cursor has what is needed of them.
            seq: undefined,
            place: undefined,
            money: { amount, currency: of },
            ...(splitId
              ? { splitId, split: { amount: splitAmount!, parts: splitParts!, balance: splitBalance! } }
              : {}),
            ...(allParts
              ? {
                  allParts: allParts.map(({ other: side, ...part }) => ({
                    ...part,
                    ...(side ? { transfer: counterpart(side) } : {}),
                  })),
                }
              : {}),
            ...(note === null ? {} : { note }),
            ...(noteBy === null ? {} : { noteBy }),
            ...(partNote === null ? {} : { partNote }),
            ...(partNoteBy === null ? {} : { partNoteBy }),
            ...(addedBy === null ? {} : { addedBy }),
            ...(isTransfer ? { transfer: { other: other && toOtherSide(other) } } : {}),
          }),
        ),
        notes: notes.map(({ amount, currency: of, ...note }) => ({
          ...note,
          seq: undefined,
          money: { amount, currency: of },
        })),
        noteCount,
        nextCursor:
          last && ('row' in last ? `${last.row.date}|${last.row.place}` : cursorAfterNote(last.note.date, last.note.seq)),
        total: sums.reduce((count, sum) => count + sum.count, 0),
        payments: sums.reduce((count, sum) => count + sum.payments, 0),
        days: [...new Set(days.map((day) => day.date))].map((date) => ({
          date,
          totals: days.filter((day) => day.date === date).map(({ amount, currency: of }) => ({ amount, currency: of })),
        })),
        totals: sums.map((sum) => ({ amount: sum.net, currency: sum.currency })),
        flows: sums.map((sum) => ({
          currency: sum.currency,
          in: sum.in,
          out: sum.out,
          ...(sum.moved === null ? {} : { moved: sum.moved }),
        })),
      }
    })
    return c.json(page)
  })

  // With "parts", it is saved already split.
  app.post('/api/transactions', async (c) => {
    const body = await readBody(c)
    const id = await asPerson(c, ({ personId, query }) => addPayment(query, personId, body))
    return c.json({ id }, 201)
  })

  // With "seen" and "wanted", as the drawer sends it, a payment that was changed elsewhere meanwhile gets
  // both changes, if they do not conflict. Without, it has to be as "version" names it; with "parts", it is
  // saved split like that, and with "parts": null, whole again.
  app.patch('/api/transactions/:transaction', async (c) => {
    const transaction = requireId(c, 'transaction')
    const body = await readBody(c)
    await asPerson(c, async ({ personId, query }) => {
      if (body.seen !== undefined) return saveSeen(c, query, personId, transaction, body)
      await once(c, query, personId, async () => {
        const known = await lockPayment(query, personId, transaction, body.version)
        // The parts of one transaction share its account, day and description, and its total. So one of
        // them is not changed without saying what becomes of all.
        if (known[0]!.splitId !== null && body.parts === undefined) throw new Refusal(409, 'is_split')
        await savePayment(query, personId, known, body)
      })
    })
    return c.body(null, 204)
  })

  /**
   * Saves the payment as the request has it, over the rows that are there. `added` has the ids that
   * new parts may have.
   */
  async function savePayment(
    query: Query,
    me: string,
    known: PartRow[],
    body: Record<string, unknown>,
    added: string[] = [],
  ) {
    const { account, currency, date, description, amount, note } = await readPayment(query, me, body)

    if (body.parts !== undefined && body.parts !== null) {
      const ids = [...known.map((part) => part.id), ...added]
      const wanted = readParts(body.parts, { total: amount, currency, known: ids })
      await requireOwnCategories(query, me, wanted.map((part) => part.categoryId))
      const saved = await saveParts(query, me, known, wanted, { account, date, description })
      if (note !== undefined) await setNote(query, saved, note, false)
      return
    }

    const category = optionalUuid(body.categoryId)
    await requireOwnCategories(query, me, [category])
    if (known[0]!.splitId !== null) {
      await joinParts(query, me, known, { account, date, description, amount, category }, note)
      return
    }
    const id = known[0]!.id
    const { rowCount } = await query(
      `update ekakeibo.transactions
       set account_id = $3, category_id = $4, date = $5, description = $6, amount = $7
       where id = $2 and owner_id = $1 and split_id is null`,
      [me, id, account, category, date, description, amount],
    )
    if (!rowCount) throw notFound()
    if (note !== undefined) await setNote(query, id, note, false)
  }

  /**
   * A save that says all that the person saw and all that they want instead. What they changed and what
   * was changed elsewhere meanwhile are combined. If they saved before without getting an answer, the last
   * such try that did arrive is what they have seen since.
   */
  async function saveSeen(c: Context, query: Query, me: string, transaction: string, body: Record<string, unknown>) {
    // First, as an account that was seen may be gone since it was saved.
    if (await isDone(c, query, me)) return
    const earlier = readEarlier(c, body.earlier)
    const { rows: accounts } = await query<{ id: string; currency: string }>(
      'select id, currency from ekakeibo.accounts where owner_id = $1',
      [me],
    )
    const currencies = new Map(accounts.map((account) => [account.id, account.currency]))
    const currencyOr = (refusal: () => Refusal) => (account: string) => {
      const currency = currencies.get(account)
      if (!currency) throw refusal()
      return currency
    }
    let seen: State
    try {
      // The account that was seen can only be gone after the payment was moved elsewhere.
      seen = readSeen(body.seen, currencyOr(changed))
    } catch (refusal) {
      // Whoever has no such payment is told only that.
      await readRows(query, me, transaction)
      throw refusal
    }
    const wanted = readWanted(body.wanted, seen, currencyOr(notFound))

    await once(
      c,
      query,
      me,
      async () => {
        const base = (await lastArrived<State>(query, me, earlier)) ?? seen
        // The key of another kind of change.
        if (!Array.isArray(base.rows)) throw changed()
        // The part that was opened may be gone while the payment is still there with others.
        const ids = [transaction, ...seen.rows.map((row) => row.id), ...base.rows.map((row) => row.id)]
        const { rows: found } = await query<{ id: string }>(
          `select id from ekakeibo.transactions where owner_id = $1 and id = any ($2::uuid[])
           order by array_position($2::uuid[], id) limit 1`,
          [me, ids],
        )
        if (!found[0]) throw notFound()
        const known = await lockRows(query, me, found[0].id)
        const result = combine(base, wanted, stateOf(known), (account) => currencies.get(account))
        await writeState(query, me, known, result)
        // So nothing can be dropped, and no transfer ended, without anybody being told.
        if (!sameState(stateOf(await readRows(query, me, result.rows[0]!.id)), result)) throw changed()
      },
      wanted,
    )
  }

  /** Makes the rows of a payment what `to` has. A note that stays is not written: it may be somebody else's. */
  async function writeState(query: Query, me: string, known: PartRow[], to: State) {
    const { accountId, date, description, rows } = to
    const amount = totalOf(rows)
    const notes = new Map(known.map((row) => [row.id, row.note]))
    const unlessSame = (note: string | null, saved: string | null) => (note === saved ? undefined : note)
    try {
      if (isSplit(to)) {
        await savePayment(
          query,
          me,
          known,
          {
            accountId,
            date,
            description,
            amount,
            note: unlessSame(to.note, known[0]!.paymentNote),
            parts: rows.map((row) => ({ ...row, note: unlessSame(row.note, notes.get(row.id) ?? null) })),
          },
          rows.map((row) => row.id).filter((id) => !notes.has(id)),
        )
        return
      }
      const { id, categoryId } = rows[0]!
      let from = known
      if (!notes.has(id)) {
        // Joined into a part that an earlier try took away: it comes back first, in place of the others.
        await saveParts(query, me, known, [{ id, amount, categoryId: null, note: null }], {
          account: accountId,
          date,
          description,
        })
        from = await readRows(query, me, id)
      }
      // Parts that are joined get exactly this note. The same text as theirs together stays with its writer.
      const note = from[0]!.splitId !== null ? to.note : unlessSame(to.note, from[0]!.paymentNote)
      await savePayment(query, me, from, { accountId, date, description, amount, categoryId, note })
    } catch (error) {
      // The id of a new part, or of one that comes back, is taken.
      if ((error as { code?: string }).code === '23505') throw changed()
      throw error
    }
  }

  // A part of a split transaction goes with all the other parts: together they are one.
  app.delete('/api/transactions/:transaction', async (c) => {
    const transaction = requireId(c, 'transaction')
    const version = await readVersion(c)
    await asPerson(c, ({ personId, query }) =>
      once(c, query, personId, async () => {
        const rows = await lockPayment(query, personId, transaction, version)
        await query('delete from ekakeibo.transactions where owner_id = $1 and id = any ($2::uuid[])', [
          personId,
          rows.map((row) => row.id),
        ])
      }),
    )
    return c.body(null, 204)
  })

  /** The function in the database knows who may, and gives all parts of a split the note of the payment. */
  async function setNote(query: Query, transaction: string, note: string | null, ofPart: boolean) {
    const { rows } = await query<{ done: boolean }>('select ekakeibo.set_transaction_note($1, $2, $3) as done', [
      transaction,
      note,
      ofPart,
    ])
    if (!rows[0]?.done) throw notFound()
  }

  // The notes and the category are also open to those the account is shared with. Of the notes, a member
  // can add one where there is none, and change or take away only their own.
  for (const [name, ofPart, most] of [
    ['note', false, MOST_NOTE],
    ['part-note', true, MOST_PART_NOTE],
  ] as const) {
    app.put(`/api/transactions/:transaction/${name}`, async (c) => {
      const transaction = requireId(c, 'transaction')
      const note = readNote((await readBody(c)).note, most)
      if (note === undefined) throw new Refusal(400, 'invalid_note')
      await asPerson(c, ({ query }) => setNote(query, transaction, note, ofPart))
      return c.body(null, 204)
    })
  }

  /** The function in the database knows who may, and that the category is one of the account's owner. */
  async function setCategory(query: Query, transaction: string, category: string | null) {
    const { rows } = await query<{ done: boolean }>('select ekakeibo.set_transaction_category($1, $2) as done', [
      transaction,
      category,
    ])
    if (!rows[0]?.done) throw notFound()
  }

  app.put('/api/transactions/:transaction/category', async (c) => {
    const transaction = requireId(c, 'transaction')
    const category = optionalUuid((await readBody(c)).categoryId)
    await asPerson(c, ({ query }) => setCategory(query, transaction, category))
    return c.body(null, 204)
  })

  /** One payment as whoever sees its account sees it in the list of transactions. */
  async function readSharedPayment(query: Query, me: string, transaction: string): Promise<SharedPayment> {
    const { rows } = await query<{
      id: string
      date: string
      description: string
      categoryId: string | null
      accountId: string
      accountName: string
      amount: string
      currency: string
      isMine: boolean
      splitId: string | null
      isTransfer: boolean
      note: string | null
      noteBy: string | null
      partNote: string | null
      partNoteBy: string | null
      addedBy: string | null
    }>(
      `select t.id, t.date::text, t.description, t.category_id as "categoryId", t.account_id as "accountId",
         a.name as "accountName", a.currency, t.amount::text, t.owner_id = $1 as "isMine",
         t.split_id as "splitId", t.transfer_id is not null as "isTransfer",
         t.note, t.part_note as "partNote",
         case when t.author_id <> t.owner_id then added_by.display_name end as "addedBy",
         case when t.note is not null and t.note_author_id is distinct from $1
           then coalesce(author.display_name, 'Somebody who left') end as "noteBy",
         case when t.part_note is not null and t.part_note_author_id is distinct from $1
           then coalesce(part_author.display_name, 'Somebody who left') end as "partNoteBy"
       from ekakeibo.transactions t join ekakeibo.accounts a on a.id = t.account_id
       left join ekakeibo.people author on author.id = t.note_author_id
       left join ekakeibo.people part_author on part_author.id = t.part_note_author_id
       left join ekakeibo.people added_by on added_by.id = t.author_id
       where t.id = $2 and t.account_id = any (array(${VISIBLE_ACCOUNTS}))`,
      [me, transaction],
    )
    if (!rows[0]) throw notFound()
    const { amount, currency, splitId, isTransfer, note, noteBy, partNote, partNoteBy, addedBy, ...row } = rows[0]
    return {
      ...row,
      money: { amount, currency },
      ...(splitId ? { splitId } : {}),
      ...(isTransfer ? { transfer: {} } : {}),
      ...(note === null ? {} : { note }),
      ...(noteBy === null ? {} : { noteBy }),
      ...(partNote === null ? {} : { partNote }),
      ...(partNoteBy === null ? {} : { partNoteBy }),
      ...(addedBy === null ? {} : { addedBy }),
    }
  }

  app.get('/api/transactions/:transaction', async (c) => {
    const transaction = requireId(c, 'transaction')
    return c.json(await asPerson(c, ({ personId, query }) => readSharedPayment(query, personId, transaction)))
  })

  interface Choices {
    categoryId: string | null
    note: string | null
    partNote: string | null
  }

  // The category and both notes in one, all or nothing, and only if all three are still as the person
  // saw them ("seen"). With "combine", one that was changed elsewhere stays, unless it is changed here
  // too, and to something else. What may be changed, the functions in the database decide, as for each alone.
  app.put('/api/transactions/:transaction/category-and-notes', async (c) => {
    const transaction = requireId(c, 'transaction')
    const body = await readBody(c)
    // Left out is not "none": that would take the category away.
    if (body.categoryId === undefined) throw new Refusal(400, 'invalid_body')
    const category = optionalUuid(body.categoryId)?.toLowerCase() ?? null
    const seen = (body.seen ?? {}) as Record<string, unknown>
    const combines = body.combine === true
    const named = [seen.categoryId, seen.note, seen.partNote, ...(combines ? [seen.splitId] : [])]
    if (!named.every((value) => value === null || typeof value === 'string')) {
      throw new Refusal(400, 'version_missing')
    }

    /** What is to be there after a save that is refused if anything was changed. */
    function strictly(saved: Choices): Choices {
      const before = seen as unknown as Choices
      if (
        before.categoryId !== saved.categoryId || before.note !== saved.note || before.partNote !== saved.partNote
      ) {
        throw changed()
      }
      // Left out, a note stays.
      const noteOf = (to: unknown, current: string | null, most: number) => {
        const note = readNote(to, most)
        return note === undefined ? current : note
      }
      return {
        categoryId: category,
        note: noteOf(body.note, saved.note, MOST_NOTE),
        partNote: noteOf(body.partNote, saved.partNote, MOST_PART_NOTE),
      }
    }

    const wanted = combines
      ? {
          categoryId: category,
          note: requireNote(body.note, MOST_NOTE),
          partNote: requireNote(body.partNote, MOST_PART_NOTE),
        }
      : null
    const earlier = combines ? readEarlier(c, body.earlier) : []

    // The rows that are written must be as they were compared. A member cannot lock them first, so the
    // database refuses the write if one was changed since this began.
    const save = () =>
      asPerson(
        c,
        ({ personId, query }) =>
          once(
            c,
            query,
            personId,
            async () => {
              const arrived = await lastArrived<Choices>(query, personId, earlier)
              const now = await readSharedPayment(query, personId, transaction)
              const saved: Choices = { categoryId: now.categoryId, note: now.note ?? null, partNote: now.partNote ?? null }
              let to: Choices
              if (wanted) {
                const base = arrived ?? {
                  categoryId: optionalUuid(seen.categoryId)?.toLowerCase() ?? null,
                  note: requireNote(seen.note, MOST_NOTE),
                  partNote: requireNote(seen.partNote, MOST_PART_NOTE),
                }
                // Split or joined since: what is chosen for a part never reaches the whole payment, nor the
                // other way round. The note is that of the whole payment also once it is split, but joining
                // puts the notes of the parts into it.
                const splitSeen = seen.splitId as string | null
                if (
                  splitSeen !== (now.splitId ?? null) &&
                  (wanted.categoryId !== base.categoryId ||
                    wanted.partNote !== base.partNote ||
                    (splitSeen !== null && wanted.note !== base.note))
                ) {
                  throw changed()
                }
                to = {
                  categoryId: pick(base.categoryId, wanted.categoryId, saved.categoryId),
                  note: pick(base.note, wanted.note, saved.note),
                  partNote: pick(base.partNote, wanted.partNote, saved.partNote),
                }
              } else {
                to = strictly(saved)
              }
              // A part note is only there while the payment is split.
              if (to.partNote !== null && !now.splitId) throw changed()
              // What stays as it is is not written: a note of somebody else may not be, not even with the same text.
              try {
                if (to.categoryId !== saved.categoryId) await setCategory(query, transaction, to.categoryId)
                if (to.note !== saved.note) await setNote(query, transaction, to.note, false)
                if (to.partNote !== saved.partNote) await setNote(query, transaction, to.partNote, true)
              } catch (error) {
                // Somebody saved at the same moment.
                if (['40001', '40P01'].includes((error as { code?: string }).code ?? '')) throw changed()
                throw error
              }
            },
            wanted,
          ),
        { repeatableRead: true },
      )
    try {
      await save()
    } catch (error) {
      if (!(error instanceof KeySavedMeanwhile)) throw error
      await save()
    }
    return c.body(null, 204)
  })

  // --- Budgets ---

  app.get('/api/budgets', async (c) => {
    const search = readSearch(c)
    const { ids } = readCategoryFilter(c)
    const today = requireDate(c.req.query('today'))
    const lines = await asPerson(c, ({ personId, query }) =>
      readBudgetLines(query, personId, today, { search, categoryIds: ids }),
    )
    return c.json({ lines, totals: budgetTotals(lines) } satisfies BudgetList)
  })

  app.get('/api/budgets/months', async (c) => {
    const [from, until] = [requireMonth(c.req.query('from')), requireMonth(c.req.query('until'))]
    const count = monthsBetween(from, until) + 1
    if (count < 1 || count > MOST_MONTHS) throw new Refusal(400, 'invalid_date')
    return c.json(await asPerson(c, ({ personId, query }) => readBudgetMonths(query, personId, from, until)))
  })

  const PERIODS = ['monthly', 'yearly'] as const

  app.post('/api/budgets', async (c) => {
    const body = await readBody(c)
    const category = requireUuid(body.categoryId)
    const currency = requireCurrency(body.currency)
    const amount = requireAmount(body.amount, currency, { negative: false })
    const period = requireOneOf(body.period, PERIODS, 'invalid_period')
    const id = await asPerson(c, async ({ personId, query }) => {
      await requireOwnCategory(query, personId, category)
      const { rows } = await query<{ id: string }>(
        `insert into ekakeibo.budgets (owner_id, category_id, currency, amount, period)
         values ($1, $2, $3, $4, $5) on conflict (category_id, currency) do nothing returning id`,
        [personId, category, currency, amount, period],
      )
      if (!rows[0]) throw new Refusal(409, 'budget_exists')
      return rows[0].id
    })
    return c.json({ id }, 201)
  })

  app.patch('/api/budgets/:budget', async (c) => {
    const budget = requireId(c, 'budget')
    const body = await readBody(c)
    await asPerson(c, async ({ personId, query }) => {
      const { rows } = await query<{ currency: string }>(
        'select currency from ekakeibo.budgets where id = $2 and owner_id = $1',
        [personId, budget],
      )
      if (!rows[0]) throw notFound()
      await query('update ekakeibo.budgets set amount = $3, period = $4 where id = $2 and owner_id = $1', [
        personId,
        budget,
        requireAmount(body.amount, rows[0].currency, { negative: false }),
        requireOneOf(body.period, PERIODS, 'invalid_period'),
      ])
    })
    return c.body(null, 204)
  })

  app.delete('/api/budgets/:budget', (c) => {
    const budget = requireId(c, 'budget')
    return changeOne(c, 'delete from ekakeibo.budgets where id = $2 and owner_id = $1', (me) => [me, budget])
  })

  // --- Cash flow ---

  app.get('/api/cash-flow/months', async (c) => {
    const from = requireMonth(c.req.query('from'))
    const until = requireMonth(c.req.query('until'))
    const span = monthsBetween(from, until)
    if (span < 0 || span >= MOST_MONTHS) throw new Refusal(400, 'invalid_month')
    const categories = readCategoryFilter(c)
    const months = await asPerson(c, ({ personId, query }) => readCashFlowMonths(query, personId, from, until, categories))
    return c.json(months)
  })

  app.get('/api/cash-flow', async (c) => {
    const month = requireMonth(c.req.query('month'))
    const search = readSearch(c)
    const categories = readCategoryFilter(c)
    const hideZero = c.req.query('hideZero') === 'true'
    const flow = await asPerson(c, async ({ personId, query }): Promise<CashFlow> => {
      const { rows } = await query<Omit<CashFlowLine, 'money'> & { amount: string; currency: string }>(
        `with visible as materialized (
           select a.id, a.currency from ekakeibo.accounts a where a.id in (${VISIBLE_ACCOUNTS})
         ), moved as (
           -- Without a category, the sign has to say whether it is income or spending.
           select t.category_id, t.category_id is null and t.amount < 0 as is_out, v.currency, sum(t.amount) as amount,
             -- The parts of a split are one payment, as in the list of transactions.
             count(distinct coalesce(t.split_id, t.id))::int as count
           from ekakeibo.transactions t join visible v on v.id = t.account_id
           where t.date >= $2::date and t.date < $3::date and t.transfer_id is null
           group by 1, 2, 3
         ), idle as (
           -- Categories in which nothing happened, in each currency that they are used or planned in.
           select t.category_id, v.currency from ekakeibo.transactions t join visible v on v.id = t.account_id
           where not $4 and t.category_id is not null and t.transfer_id is null
           union
           select b.category_id, b.currency from ekakeibo.budgets b where not $4 and b.owner_id = $1
           union
           -- Never used so far: in the currency of the oldest account.
           select c.id, a.currency from ekakeibo.categories c
           cross join lateral (
             select own.currency from ekakeibo.accounts own where own.owner_id = $1
             order by own.created_at, own.id limit 1
           ) a
           where not $4 and c.owner_id = $1
             and not exists (
               select from ekakeibo.transactions t where t.category_id = c.id and t.transfer_id is null)
             and not exists (select from ekakeibo.budgets b where b.category_id = c.id)
         ), lines as (
           select * from moved where not $4 or amount <> 0
           union all
           select i.category_id, false, i.currency, 0, 0 from idle i
           where not exists (select from moved m where m.category_id = i.category_id and m.currency = i.currency)
         )
         select coalesce(l.category_id::text, case when l.is_out then 'none-out' else 'none-in' end)
             || ' ' || l.currency as id,
           l.category_id as "categoryId", coalesce(c.item, 'No category') as item,
           coalesce(c.category, 'Uncategorized') as category,
           coalesce(c.kind, case when l.is_out then 'spending' else 'income' end) as kind,
           case when c.owner_id <> $1 then p.display_name end as "ownerName",
           l.currency, l.amount::text, l.count
         from lines l
         left join ekakeibo.categories c on c.id = l.category_id
         left join ekakeibo.people p on p.id = c.owner_id
         where ($5 = '' or position(lower($5) in lower(coalesce(c.item, 'No category'))) > 0)
           and ((cardinality($6::uuid[]) = 0 and not $7::boolean)
             or l.category_id = any ($6::uuid[]) or ($7::boolean and l.category_id is null))
         -- "kind" is the column selected above: income first, then spending.
         order by kind, lower(coalesce(c.category, 'Uncategorized')), coalesce(c.category, 'Uncategorized'),
           lower(c.item), c.owner_id <> $1, l.currency, 1`,
        [personId, `${month}-01`, monthEnd(month), hideZero, search, categories.ids, categories.none],
      )
      const { rows: first } = await query<{ month: string | null }>(
        `select to_char(min(date), 'YYYY-MM') as month from ekakeibo.transactions
         where account_id = any (array(${VISIBLE_ACCOUNTS}))`,
        [personId],
      )
      const lines = rows.map(({ amount, currency, ...line }) => ({ ...line, money: { amount, currency } }))
      return { lines, totals: cashFlowTotals(lines), firstMonth: first[0]?.month ?? month }
    })
    return c.json(flow)
  })

  // --- Old notes on an account ---

  // They are read with the transactions, and none can be added: a new note goes on a payment.
  app.delete('/api/notes/:note', (c) => {
    const note = requireId(c, 'note')
    return changeOne(
      c,
      `delete from ekakeibo.notes where id = $2
         and (owner_id = $1 or (author_id = $1 and account_id in (${VISIBLE_ACCOUNTS})))`,
      (me) => [me, note],
    )
  })

  // --- Favourites ---

  const LISTS: readonly FavouriteList[] = ['budgets', 'cash-flow']

  app.get('/api/favourites/:list', async (c) => {
    const list = requireOneOf(c.req.param('list'), LISTS, 'invalid_list')
    const favourites = await asPerson(c, async ({ personId, query }) => {
      const { rows } = await query<Favourite>(
        `select f.category_id as "categoryId", f.currency from ekakeibo.favourites f
         where f.person_id = $1 and f.list = $2
           -- One on a category that is no longer shared stays away until it is shared again.
           and f.category_id in (select c.id from ekakeibo.categories c where c.owner_id in (${VISIBLE_OWNERS}))
         order by f.position`,
        [personId, list],
      )
      return rows
    })
    return c.json(favourites)
  })

  // The whole list at once, so that adding, removing and moving are one kind of change.
  app.put('/api/favourites/:list', async (c) => {
    const list = requireOneOf(c.req.param('list'), LISTS, 'invalid_list')
    const { favourites } = await readBody(c)
    if (!Array.isArray(favourites) || favourites.length > MOST_FAVOURITES) throw new Refusal(400, 'invalid_body')
    const wanted = (favourites as unknown[]).map((favourite) => {
      const { categoryId, currency } = (favourite ?? {}) as Record<string, unknown>
      return { category: requireUuid(categoryId), currency: requireCurrency(currency) }
    })
    await asPerson(c, async ({ personId, query }) => {
      await query('delete from ekakeibo.favourites where person_id = $1 and list = $2', [personId, list])
      await query(
        `insert into ekakeibo.favourites (person_id, list, category_id, currency, position)
         select $1, $2, w.category_id, w.currency, min(w.position)::int
         from unnest($3::uuid[], $4::text[]) with ordinality as w (category_id, currency, position)
         join ekakeibo.categories c on c.id = w.category_id and c.owner_id in (${VISIBLE_OWNERS})
         group by w.category_id, w.currency`,
        [personId, list, wanted.map((one) => one.category), wanted.map((one) => one.currency)],
      )
    })
    return c.body(null, 204)
  })
}
