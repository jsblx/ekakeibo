import type { Context, Hono } from 'hono'
import { addMonths, isDate, monthEnd } from '../app/data/dates.ts'
import { decimalsOf, scaleAmount } from '../app/data/money.ts'
import { REPORTS, type ReportFrame, type ReportLine } from '../app/data/report-types.ts'
import {
  forecastReport,
  monthlyReport,
  ratiosReport,
  trendReport,
  yearsReport,
  type MonthSums,
} from '../app/data/reports.ts'
import type { PersonRoutes } from './api.ts'
import { VISIBLE_ACCOUNTS } from './books.ts'
import type { PersonScope } from './database.ts'
import { requireCurrency, requireDate, requireOneOf } from './input.ts'
import { Refusal } from './request.ts'

/** The accounts in the currency $2 that the person $1 sees. */
const COUNTED_ACCOUNTS = `any (array(
  select a.id from ekakeibo.accounts a where a.currency = $2 and a.id in (${VISIBLE_ACCOUNTS})))`

/** Transactions on those accounts. */
const COUNTED = `t.account_id = ${COUNTED_ACCOUNTS}`

/** What is spending or income: money that only moved between accounts is neither. */
const SPENT = 't.transfer_id is null'

/** One side of a transfer whose other side is not on those accounts too: it changes what is on them together. */
const CROSSING = `t.transfer_id is not null and not exists (
  select from ekakeibo.transactions o
  where o.transfer_id = t.transfer_id and o.id <> t.id and o.account_id = ${COUNTED_ACCOUNTS})`

/** Names each line of `s`, which has a category_id and is_out: without a category, the sign decides. */
const LINE = `
  coalesce(s.category_id::text, case when s.is_out then 'none-out' else 'none-in' end) as id,
  coalesce(c.item, 'No category') as item, coalesce(c.category, 'Uncategorized') as category,
  coalesce(c.kind, case when s.is_out then 'spending' else 'income' end) as kind,
  case when c.owner_id <> $1 then p.display_name end as "ownerName"`
const LINE_JOINS = `
  left join ekakeibo.categories c on c.id = s.category_id
  left join ekakeibo.people p on p.id = c.owner_id`

/** The reads that the reports are made of. `to` is the first day that no longer counts. */
function readsFor({ personId, query }: PersonScope, currency: string) {
  return {
    async monthSums(from: string, to: string) {
      const { rows } = await query<MonthSums>(
        `select ${LINE}, s.sums from (
           select m.category_id, m.is_out, json_object_agg(m.month, m.amount) as sums from (
             select t.category_id, t.category_id is null and t.amount < 0 as is_out,
               to_char(t.date, 'YYYY-MM') as month, sum(t.amount)::text as amount
             from ekakeibo.transactions t
             where ${COUNTED} and ${SPENT} and t.date >= $3::date and t.date < $4::date
             group by 1, 2, 3
           ) m group by 1, 2
         ) s ${LINE_JOINS}`,
        [personId, currency, from, to],
      )
      return rows
    },

    /**
     * What transfers brought to the accounts, less what they took, in each month that has one. `all`
     * has those between two of the accounts too: at the end of a month, one can be on its way.
     */
    async transferSums(which: 'all' | 'crossing', from: string, to: string) {
      const { rows } = await query<{ month: string; amount: string }>(
        `select to_char(t.date, 'YYYY-MM') as month, sum(t.amount)::text as amount
         from ekakeibo.transactions t
         where ${COUNTED} and ${which === 'all' ? 't.transfer_id is not null' : CROSSING}
           and t.date >= $3::date and t.date < $4::date
         group by 1`,
        [personId, currency, from, to],
      )
      return Object.fromEntries(rows.map(({ month, amount }) => [month, amount]))
    },

    /** All money on the accounts at the start of this day. */
    async cashAt(day: string) {
      const { rows } = await query<{ cash: string }>(
        `select (
             (select coalesce(sum(a.opening_balance), 0) from ekakeibo.accounts a
              where a.currency = $2 and a.id in (${VISIBLE_ACCOUNTS}))
             + (select coalesce(sum(t.amount), 0) from ekakeibo.transactions t where ${COUNTED} and t.date < $3::date)
           )::text as cash`,
        [personId, currency, day],
      )
      return rows[0]!.cash
    },

    async firstMonth() {
      const { rows } = await query<{ month: string | null }>(
        `select to_char(min(t.date), 'YYYY-MM') as month from ekakeibo.transactions t where ${COUNTED}`,
        [personId, currency],
      )
      return rows[0]!.month
    },

    /** One's own budgets, for a whole year. */
    async yearBudgets() {
      const { rows } = await query<ReportLine & { amount: string; period: string }>(
        `select c.id, c.item, c.category, c.kind, null as "ownerName", b.amount::text, b.period
         from ekakeibo.budgets b join ekakeibo.categories c on c.id = b.category_id
         where b.owner_id = $1 and b.currency = $2`,
        [personId, currency],
      )
      return rows
    },

    /** One sum for each of these stretches of time, both days included. */
    async sumsBetween<Name extends string>(stretches: Record<Name, [from: string, until: string]>) {
      const names = Object.keys(stretches) as Name[]
      const ranges = names.map((name) => stretches[name])
      const { rows } = await query<ReportLine & { amounts: string[] }>(
        `select ${LINE}, s.amounts from (
           select x.category_id, x.is_out, array_agg(x.amount::text order by x.position) as amounts from (
             select t.category_id, t.category_id is null and t.amount < 0 as is_out, r.position,
               coalesce(sum(t.amount) filter (where t.date between r.from_day and r.until_day), 0) as amount
             from ekakeibo.transactions t
             cross join unnest($3::date[], $4::date[]) with ordinality as r (from_day, until_day, position)
             where ${COUNTED} and ${SPENT} and t.date between $5::date and $6::date
             group by 1, 2, 3
           ) x group by 1, 2
         ) s ${LINE_JOINS}`,
        [
          personId,
          currency,
          ranges.map(([from]) => from),
          ranges.map(([, until]) => until),
          ranges.map(([from]) => from).sort()[0],
          ranges.map(([, until]) => until).sort().at(-1),
        ],
      )
      return rows.map(({ amounts, ...line }) => ({
        ...line,
        sums: Object.fromEntries(names.map((name, i) => [name, amounts[i]!])) as Record<Name, string>,
      }))
    },
  }
}

function requireYear(c: Context, today: string) {
  const year = c.req.query('year') ?? today.slice(0, 4)
  if (!/^(19|2[01])\d\d$/.test(year)) throw new Refusal(400, 'invalid_date')
  return Number(year)
}

/** The same day a year earlier. 29 February becomes the 28th. */
function yearBefore(day: string) {
  const before = `${Number(day.slice(0, 4)) - 1}${day.slice(4)}`
  return isDate(before) ? before : `${before.slice(0, 8)}28`
}

export function addReportRoutes(app: Hono, { asPerson }: PersonRoutes) {
  app.get('/api/reports/:report', async (c) => {
    const name = requireOneOf(c.req.param('report'), REPORTS, 'invalid_report')
    const currency = requireCurrency(c.req.query('currency'))
    // The day where the person is: only their device knows it.
    const today = requireDate(c.req.query('today'))
    const year = requireYear(c, today)
    const thisMonth = today.slice(0, 7)
    const decimals = decimalsOf(currency)
    // Of the year asked for, what has happened so far.
    const until = year === Number(today.slice(0, 4)) ? today : `${year}-12-31`

    const report = await asPerson(c, async (scope): Promise<ReportFrame> => {
      const reads = readsFor(scope, currency)
      const firstMonth = await reads.firstMonth()
      const frame = { currency, firstMonth }
      switch (name) {
        case 'monthly':
          return {
            ...frame,
            ...monthlyReport({
              year,
              thisMonth,
              firstMonth,
              decimals,
              lines: await reads.monthSums(`${year}-01-01`, `${year + 1}-01-01`),
              cashBefore: await reads.cashAt(`${year}-01-01`),
              transfers: await reads.transferSums('all', `${year}-01-01`, `${year + 1}-01-01`),
            }),
          }
        case 'forecast': {
          const lines = await reads.monthSums(`${addMonths(thisMonth, -12)}-01`, monthEnd(thisMonth))
          const budgets = await reads.yearBudgets()
          const known = new Set(lines.map((line) => line.id))
          return {
            ...frame,
            ...forecastReport({
              thisMonth,
              firstMonth,
              decimals,
              // What is planned belongs here too, also if nothing has happened yet.
              lines: [...lines, ...budgets.filter((line) => !known.has(line.id)).map((line) => ({ ...line, sums: {} }))],
              budgets: Object.fromEntries(
                budgets.map((line) => [
                  line.id,
                  line.period === 'monthly' ? scaleAmount(line.amount, 12, 1, decimals) : line.amount,
                ]),
              ),
              cashNow: await reads.cashAt(monthEnd(thisMonth)),
              transfers: await reads.transferSums('crossing', `${addMonths(thisMonth, -12)}-01`, monthEnd(thisMonth)),
            }),
          }
        }
        case 'years': {
          const untilBefore = yearBefore(until)
          const sums = await reads.sumsBetween({
            wholeBefore: [`${year - 1}-01-01`, `${year - 1}-12-31`],
            before: [`${year - 1}-01-01`, untilBefore],
            now: [`${year}-01-01`, until],
          })
          return {
            ...frame,
            ...yearsReport({ year, until, untilBefore, lines: sums.map(({ sums: of, ...line }) => ({ ...line, ...of })) }),
          }
        }
        case 'ratios': {
          const sums = await reads.sumsBetween({ amount: [`${year}-01-01`, until] })
          return {
            ...frame,
            ...ratiosReport({ year, until, lines: sums.map(({ sums: of, ...line }) => ({ ...line, ...of })) }),
          }
        }
        case 'trend':
          return {
            ...frame,
            ...trendReport({
              thisMonth,
              firstMonth,
              decimals,
              lines: await reads.monthSums(`${addMonths(thisMonth, -6)}-01`, `${thisMonth}-01`),
            }),
          }
      }
    })
    return c.json(report)
  })
}
