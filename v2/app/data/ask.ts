import { useMutation } from '@tanstack/react-query'
import { useSyncExternalStore } from 'react'
import { addMonths, today } from './dates.ts'
import { useSource } from './queries.ts'
import type { DataSource } from './types.ts'

/** A proof of concept: one question about the books, answered by Claude through our own server. */

const KEY = 'ekakeibo.anthropic-key'
/** How many months before this one the model gets figures for. */
const MONTHS_BACK = 3

/** The person's own Anthropic key. It is kept in this browser alone and goes out only with a question. */
export const readKey = () => localStorage.getItem(KEY) ?? ''
export const saveKey = (key: string) => {
  localStorage.setItem(KEY, key)
  for (const tell of watching) tell()
}
export const removeKey = () => {
  localStorage.removeItem(KEY)
  for (const tell of watching) tell()
}

const watching = new Set<() => void>()
const watch = (tell: () => void) => {
  watching.add(tell)
  return () => void watching.delete(tell)
}

/** Whether a key is saved, and again as soon as one is saved or removed. */
export const useHasKey = () => useSyncExternalStore(watch, () => readKey() !== '', () => false)

/** What the model gets to answer from, as compact JSON. The same for the sample data and a server. */
export async function buildContext(source: DataSource, day = today()): Promise<string> {
  const month = day.slice(0, 7)
  const range = { from: addMonths(month, -MONTHS_BACK), until: month }
  const months = Array.from({ length: MONTHS_BACK + 1 }, (_, back) => addMonths(month, -back))
  const [accounts, summary, categories, budgets, budgetMonths, cashFlowMonths, cashFlows, transactions] =
    await Promise.all([
      source.listAccounts(),
      source.getAccountSummary({ month }),
      source.listCategories(),
      source.listBudgets({}),
      source.listBudgetMonths(range),
      source.listCashFlowMonths(range),
      Promise.all(months.map((one) => source.getCashFlow({ month: one, hideZero: true }))),
      source.listTransactions({}),
    ])
  const categoryOf = new Map(categories.map(({ id, category }) => [id, category]))
  const balances = new Map(summary.balances.map(({ accountId, balance }) => [accountId, balance]))

  return JSON.stringify({
    today: day,
    note: 'Amounts are in the currency named with them. Below zero is money going out. Never add different currencies.',
    accounts: accounts.map(({ id, name, currency }) => ({ name, currency, balance: balances.get(id) })),
    categories: categories.map(({ category, item, kind }) => ({ category, item, kind })),
    budgetsThisMonth: budgets.lines.map(({ category, item, kind, period, currency, budget, budgetToDate, used, remaining }) => ({
      category,
      item,
      kind,
      period,
      currency,
      budget,
      budgetToDate,
      used,
      remaining,
    })),
    spentAgainstBudgetByMonth: budgetMonths,
    cashFlowByMonth: cashFlowMonths,
    cashFlowByCategory: months.map((one, at) => ({
      month: one,
      lines: cashFlows[at]!.lines.map(({ category, item, kind, money, count }) => ({
        category,
        item,
        kind,
        amount: money.amount,
        currency: money.currency,
        transactions: count,
      })),
    })),
    transactionsInAll: transactions.total,
    latestTransactions: transactions.items.map(({ date, accountName, description, item, categoryId, money, note, transfer }) => ({
      date,
      account: accountName,
      description,
      item: item ?? undefined,
      category: (categoryId && categoryOf.get(categoryId)) || undefined,
      amount: money.amount,
      currency: money.currency,
      note,
      transfer: transfer ? true : undefined,
    })),
  })
}

/** Sends the question with the books and the key, and gives the answer as plain text. */
export function useAsk() {
  const source = useSource()
  return useMutation({
    networkMode: 'always',
    mutationFn: async ({ question, key }: { question: string; key: string }) => {
      const context = await buildContext(source)
      const response = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Anthropic-Key': key },
        body: JSON.stringify({ question, context }),
      }).catch(() => null)
      if (!response) throw new Error('That did not work. Check your connection and try again.')
      const answer = (await response.json().catch(() => null)) as { answer?: string; message?: string; error?: unknown } | null
      if (!response.ok || !answer?.answer) {
        // Our own server refuses without a message (other origin, invalid question, too large): say which.
        const code = typeof answer?.error === 'string' ? answer.error : `status ${response.status}`
        throw new Error(answer?.message ?? `The server refused the question (${code}).`)
      }
      return answer.answer
    },
  })
}
