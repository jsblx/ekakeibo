/**
 * Made-up projects of the sample books. Their entries are transactions of those books, so that what
 * a project shows is also on the accounts. The rates are invented.
 */
import { addMonths } from '../dates.ts'
import { addAmounts, negate, scaleAmount } from '../money.ts'
import type { Project, ProjectEntry, ProjectEntryPage } from '../project-types.ts'
import type { Transaction } from '../types.ts'

const PAGE_SIZE = 100

interface Plan {
  id: string
  name: string
  currency: string
  otherCurrency: string
  budget: string | null
  /** How many units of the other currency one of the main one is, times 10 000, before it wanders. */
  rate: number
  /** How many months back its entries go, the current one included. */
  months: number
  /** Which transactions belong to it. */
  has: (transaction: Transaction) => boolean
}

const PLANS: Plan[] = [
  {
    id: 'coast-trip',
    name: 'Coast road trip',
    currency: 'CAD',
    otherCurrency: 'USD',
    budget: '2500.00',
    rate: 7_300,
    months: 4,
    has: ({ accountId, item }) => accountId === 'travel' ? item === 'Lodging' || item === 'Meals away' : item === 'Fuel',
  },
  {
    id: 'family-house',
    name: 'Family house upkeep',
    currency: 'CAD',
    otherCurrency: 'PHP',
    budget: '12000.00',
    rate: 410_000,
    months: 24,
    has: ({ description }) => ['Power bill', 'Water bill', 'Garden centre'].includes(description),
  },
  {
    id: 'studio-corner',
    name: 'Studio corner',
    currency: 'CAD',
    otherCurrency: 'USD',
    budget: null,
    rate: 7_300,
    months: 12,
    has: ({ accountId, description }) =>
      accountId === 'travel' ? description === 'Editing app' : description === 'Art supplies',
  },
]

export function sampleProjects(transactions: Transaction[], today: string) {
  const projects = PLANS.map((plan) => {
    const from = addMonths(today.slice(0, 7), 1 - plan.months)
    const entries = transactions
      .filter((t) => t.date >= from && [plan.currency, plan.otherCurrency].includes(t.money.currency) && plan.has(t))
      .map(({ id, date, description, money }): ProjectEntry => {
        // The rate of the day: up to 2% off, the same for the same day.
        const rate = Math.floor((plan.rate * (980 + ((Number(date.slice(5, 7)) * 31 + Number(date.slice(8))) % 41))) / 1000)
        const amount = negate(money.amount)
        const isOther = money.currency === plan.otherCurrency
        return {
          id,
          date,
          description,
          amount,
          isOther,
          rate: scaleAmount(String(rate), 1, 10_000, 4),
          rateDate: date,
          inMain: isOther ? scaleAmount(amount, 10_000, rate, 2) : amount,
          inOther: isOther ? amount : scaleAmount(amount, rate, 10_000, 2),
        }
      })
    const sum = (amounts: string[]) => addAmounts('0.00', ...amounts)
    const project: Project = {
      id: plan.id,
      name: plan.name,
      currency: plan.currency,
      otherCurrency: plan.otherCurrency,
      budget: plan.budget,
      entries: entries.length,
      paid: sum(entries.filter((entry) => !entry.isOther).map((entry) => entry.amount)),
      paidOther: sum(entries.filter((entry) => entry.isOther).map((entry) => entry.amount)),
      total: sum(entries.map((entry) => entry.inMain)),
      totalOther: sum(entries.map((entry) => entry.inOther)),
    }
    return { project, entries }
  })

  return {
    list: projects.map(({ project }) => project),
    /** The page after the entry with this id; the transactions, and so the entries, are newest first. */
    entries(id: string, cursor?: string): ProjectEntryPage {
      const all = projects.find(({ project }) => project.id === id)?.entries ?? []
      const start = cursor ? all.findIndex((entry) => entry.id === cursor) + 1 : 0
      const items = all.slice(start, start + PAGE_SIZE)
      return { items, total: all.length, nextCursor: start + PAGE_SIZE < all.length ? items.at(-1)!.id : null }
    },
  }
}
