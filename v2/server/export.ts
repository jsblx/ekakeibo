import type { Hono } from 'hono'
import { exportFileName, XLSX_TYPE } from '../app/data/export-file.ts'
import { decimalsOf, negate, percentText } from '../app/data/money.ts'
import type { BudgetLine } from '../app/data/types.ts'
import type { PersonRoutes } from './api.ts'
import { readBudgetLines } from './books.ts'
import type { PersonScope } from './database.ts'
import { requireCurrency, requireDate } from './input.ts'
import { writeWorkbook, type Cell, type Sheet } from './xlsx.ts'

/**
 * The books as a file with the tabs and column names of the Google Sheet of V1, so that formulas
 * made for that sheet work on it. The formulas do not know about currencies, so a file has one.
 *
 * It holds the person's own books only. What others share with them stays in the app: a downloaded
 * file could not be taken back when the share ends.
 */

/**
 * A budget line as the sheet has it. For income, V1 reads what was received from "Remaining",
 * without its sign (v1/src/components/BudgetTable/BudgetRow.tsx), so it is written there, below zero.
 */
function budgetRow(code: string, line: BudgetLine): Cell[] {
  const remaining = line.kind === 'income' ? negate(line.used) : line.remaining
  const percent = percentText(line.used, line.budgetToDate)
  return [
    code,
    line.category,
    { money: line.budget },
    line.period === 'monthly' ? 'Monthly' : 'Yearly',
    { money: line.budgetToDate },
    { money: line.used },
    { money: remaining },
    percent === null ? null : { number: percent },
  ]
}

async function readSheets({ personId, query }: PersonScope, currency: string, today: string): Promise<Sheet[]> {
  const { rows: categories } = await query<{ id: string; code: string; item: string; category: string; kind: string }>(
    `select id, code, item, category, kind from ekakeibo.categories where owner_id = $1
     order by lower(category), lower(item), id`,
    [personId],
  )
  const codes = new Map(categories.map(({ id, code }) => [id, code]))
  const codeOf = (categoryId: string | null) => (categoryId ? (codes.get(categoryId) ?? '') : '')

  // Own accounts only, unlike the Budgets page: see above.
  const budgets = await readBudgetLines(query, personId, today, { ownOnly: true })

  // Oldest first, as rows are added to a sheet.
  const { rows: transactions } = await query<{
    date: string
    amount: string
    categoryId: string | null
    description: string
    account: string
  }>(
    // Without a code, formulas for spending and income do not count a transfer.
    `select t.date::text, t.amount::text, case when t.transfer_id is null then t.category_id end as "categoryId",
       t.description, a.name as account
     from ekakeibo.transactions t join ekakeibo.accounts a on a.id = t.account_id
     where t.account_id = any (array(
         select own.id from ekakeibo.accounts own where own.owner_id = $1 and own.currency = $2))
       and t.owner_id = $1
     order by t.date, t.seq`,
    [personId, currency],
  )
  const { rows: notes } = await query<{
    date: string
    description: string
    amount: string
    categoryId: string | null
  }>(
    // The placeholders that the bank's record has not replaced yet, which are in Itemization too, and
    // what is in no account.
    `select n.date::text, n.description, n.amount::text, n.category_id as "categoryId" from (
       select t.date, false as loose, t.seq, t.description, t.amount, t.category_id
       from ekakeibo.transactions t join ekakeibo.accounts a on a.id = t.account_id
       where t.owner_id = $1 and a.owner_id = $1 and a.currency = $2 and t.is_note
       union all
       select date, true, seq, description, amount, category_id from ekakeibo.loose_entries
       where owner_id = $1 and currency = $2
     ) n order by n.date, n.loose, n.seq`,
    [personId, currency],
  )

  return [
    {
      name: 'BudgetItemized',
      header: ['Code', 'Category', 'Budget', 'Type', 'Budget To Date', 'Used', 'Remaining', 'Usage %'],
      rows: budgets.filter((line) => line.currency === currency).map((line) => budgetRow(codeOf(line.categoryId), line)),
    },
    {
      name: 'Itemization',
      header: ['Date', 'Year-Month', 'Amount', 'Code', 'Description', 'Account'],
      rows: transactions.map((t) => [
        { date: t.date },
        t.date.slice(0, 7),
        { money: t.amount },
        codeOf(t.categoryId),
        t.description,
        t.account,
      ]),
    },
    {
      name: 'Categories',
      header: ['Code', 'Item', 'Category', 'Type'],
      rows: categories.map((c) => [c.code, c.item, c.category, c.kind === 'income' ? 'Inflow' : 'Outflow']),
    },
    {
      name: 'Notes',
      header: ['Date', 'Description', 'Amount', 'Category'],
      rows: notes.map((n) => [{ date: n.date }, n.description, { money: n.amount }, codeOf(n.categoryId)]),
    },
  ]
}

export function addExportRoutes(app: Hono, { asPerson }: PersonRoutes) {
  app.get('/api/export', async (c) => {
    const currency = requireCurrency(c.req.query('currency'))
    // The day where the person is: only their device knows it. The budget figures are of that day.
    const today = requireDate(c.req.query('today'))
    const sheets = await asPerson(c, (scope) => readSheets(scope, currency, today))
    // Outside the transaction, so that packing does not hold on to a database connection.
    const file = await writeWorkbook(sheets, { code: currency, decimals: decimalsOf(currency) })
    return c.body(new Uint8Array(file), 200, {
      'Content-Type': XLSX_TYPE,
      'Content-Disposition': `attachment; filename="${exportFileName(currency, today)}"`,
    })
  })
}
