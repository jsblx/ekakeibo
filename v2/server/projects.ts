import type { Context, Hono } from 'hono'
import { CURRENCIES, decimalsOf, signOf } from '../app/data/money.ts'
import type { Project, ProjectEntry } from '../app/data/project-types.ts'
import type { PersonRoutes } from './api.ts'
import { PAGE_SIZE, readCursor, toPage } from './books.ts'
import type { Query } from './database.ts'
import {
  readBody,
  requireAmount,
  requireCurrency,
  requireDate,
  requireDescription,
  requireId,
  requireName,
} from './input.ts'
import { notFound, Refusal } from './request.ts'

const MOST_PROJECTS = 200

/** The number of decimals of each currency, as $2 and $3. Converted amounts are rounded to them. */
const DECIMALS = [CURRENCIES, CURRENCIES.map(decimalsOf)]

/** The entries of all projects of the person $1, each also in the other currency at its own rate. */
const CONVERTED = `
  decimals as (select * from unnest($2::text[], $3::int[]) as d (currency, places)),
  converted as (
    select e.*,
      case when e.in_other then round(e.amount / e.rate, coalesce(main.places, 2)) else e.amount end as in_main_money,
      case when e.in_other then e.amount else round(e.amount * e.rate, coalesce(other.places, 2)) end as in_other_money
    from ekakeibo.project_entries e
    join ekakeibo.projects p on p.id = e.project_id
    left join decimals main on main.currency = p.currency
    left join decimals other on other.currency = p.other_currency
    where e.owner_id = $1
  )`

/** How much of the other currency one unit is: above zero, with at most eight decimals. */
function requireRate(value: unknown) {
  if (typeof value !== 'string' || !/^\d{1,9}(\.\d{1,8})?$/.test(value) || signOf(value) <= 0) {
    throw new Refusal(400, 'invalid_rate')
  }
  return value
}

export function addProjectRoutes(app: Hono, { asPerson, changeOne }: PersonRoutes) {
  app.get('/api/projects', async (c) => {
    const projects = await asPerson(c, async ({ personId, query }) => {
      const { rows } = await query<Project>(
        `with ${CONVERTED}
         select p.id, p.name, p.currency, p.other_currency as "otherCurrency", p.budget::text, count(e.id)::int as entries,
           coalesce(sum(e.amount) filter (where not e.in_other), 0)::text as paid,
           coalesce(sum(e.amount) filter (where e.in_other), 0)::text as "paidOther",
           coalesce(sum(e.in_main_money), 0)::text as total, coalesce(sum(e.in_other_money), 0)::text as "totalOther"
         from ekakeibo.projects p left join converted e on e.project_id = p.id
         where p.owner_id = $1 group by p.id order by lower(p.name), p.id`,
        [personId, ...DECIMALS],
      )
      return rows
    })
    return c.json(projects)
  })

  const readBudget = (value: unknown, currency: string) =>
    value === null || value === undefined ? null : requireAmount(value, currency, { negative: false })

  app.post('/api/projects', async (c) => {
    const body = await readBody(c)
    const name = requireName(body.name)
    const currency = requireCurrency(body.currency)
    const other = requireCurrency(body.otherCurrency)
    if (currency === other) throw new Refusal(400, 'same_currency')
    const budget = readBudget(body.budget, currency)
    const id = await asPerson(c, async ({ personId, query }) => {
      const { rows: known } = await query<{ count: number }>(
        'select count(*)::int as count from ekakeibo.projects where owner_id = $1',
        [personId],
      )
      if (known[0]!.count >= MOST_PROJECTS) throw new Refusal(409, 'too_many')
      const { rows } = await query<{ id: string }>(
        `insert into ekakeibo.projects (owner_id, name, currency, other_currency, budget)
         values ($1, $2, $3, $4, $5) returning id`,
        [personId, name, currency, other, budget],
      )
      return rows[0]!.id
    })
    return c.json({ id }, 201)
  })

  async function currenciesOf(query: Query, me: string, project: string) {
    const { rows } = await query<{ currency: string; other: string }>(
      'select currency, other_currency as other from ekakeibo.projects where id = $2 and owner_id = $1',
      [me, project],
    )
    if (!rows[0]) throw notFound()
    return rows[0]
  }

  app.patch('/api/projects/:project', async (c) => {
    const project = requireId(c, 'project')
    const body = await readBody(c)
    const name = requireName(body.name)
    await asPerson(c, async ({ personId, query }) => {
      const { currency } = await currenciesOf(query, personId, project)
      await query('update ekakeibo.projects set name = $3, budget = $4 where id = $2 and owner_id = $1', [
        personId,
        project,
        name,
        readBudget(body.budget, currency),
      ])
    })
    return c.body(null, 204)
  })

  app.delete('/api/projects/:project', (c) => {
    const project = requireId(c, 'project')
    return changeOne(c, 'delete from ekakeibo.projects where id = $2 and owner_id = $1', (me) => [me, project])
  })

  app.get('/api/projects/:project/entries', async (c) => {
    const project = requireId(c, 'project')
    const cursor = readCursor(c)
    const page = await asPerson(c, async ({ personId, query }) => {
      await currenciesOf(query, personId, project)
      const { rows: count } = await query<{ total: number }>(
        'select count(*)::int as total from ekakeibo.project_entries where project_id = $2 and owner_id = $1',
        [personId, project],
      )
      const { rows } = await query<ProjectEntry & { seq: string }>(
        `with ${CONVERTED}
         select e.id, e.seq::text, e.date::text, e.description, e.amount::text, e.in_other as "isOther",
           trim_scale(e.rate)::text as rate, e.rate_date::text as "rateDate",
           e.in_main_money::text as "inMain", e.in_other_money::text as "inOther"
         from converted e
         where e.project_id = $4 and ($5::date is null or (e.date, e.seq) < ($5::date, $6::bigint))
         order by e.date desc, e.seq desc limit ${PAGE_SIZE + 1}`,
        [personId, ...DECIMALS, project, cursor.date, cursor.seq],
      )
      return toPage<ProjectEntry>(rows, count[0]!.total)
    })
    return c.json(page)
  })

  async function readEntry(c: Context) {
    const body = await readBody(c)
    const isOther = body.isOther === true
    return ({ currency, other }: { currency: string; other: string }) => [
      requireDate(body.date),
      requireDescription(body.description),
      requireAmount(body.amount, isOther ? other : currency),
      isOther,
      requireRate(body.rate),
      requireDate(body.rateDate),
    ]
  }

  app.post('/api/projects/:project/entries', async (c) => {
    const project = requireId(c, 'project')
    const valuesFor = await readEntry(c)
    const id = await asPerson(c, async ({ personId, query }) => {
      const values = valuesFor(await currenciesOf(query, personId, project))
      const { rows } = await query<{ id: string }>(
        `insert into ekakeibo.project_entries
           (owner_id, project_id, date, description, amount, in_other, rate, rate_date)
         values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
        [personId, project, ...values],
      )
      return rows[0]!.id
    })
    return c.json({ id }, 201)
  })

  app.patch('/api/projects/:project/entries/:entry', async (c) => {
    const project = requireId(c, 'project')
    const entry = requireId(c, 'entry')
    const valuesFor = await readEntry(c)
    await asPerson(c, async ({ personId, query }) => {
      const values = valuesFor(await currenciesOf(query, personId, project))
      const { rowCount } = await query(
        `update ekakeibo.project_entries
         set date = $4, description = $5, amount = $6, in_other = $7, rate = $8, rate_date = $9
         where id = $3 and project_id = $2 and owner_id = $1`,
        [personId, project, entry, ...values],
      )
      if (!rowCount) throw notFound()
    })
    return c.body(null, 204)
  })

  app.delete('/api/projects/:project/entries/:entry', (c) => {
    const project = requireId(c, 'project')
    const entry = requireId(c, 'entry')
    return changeOne(
      c,
      'delete from ekakeibo.project_entries where id = $3 and project_id = $2 and owner_id = $1',
      (me) => [me, project, entry],
    )
  })
}
