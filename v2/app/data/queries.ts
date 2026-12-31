import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useContext } from 'react'
import { today } from './dates.ts'
import type { Currency } from './money.ts'
import type { DataSource, Favourite, HoldingInput, FavouriteList, LineFilter, LooseEntryFilter, MonthRange, TransactionFilter } from './types.ts'

/** The hooks that the pages use for every read and save. */

export const DataContext = createContext<DataSource | null>(null)

export function useSource(): DataSource {
  const source = useContext(DataContext)
  if (!source) throw new Error('There is no data source.')
  return source
}

// 'always': the source itself decides what works without a connection. The default would leave a
// page loading for ever when the browser is offline.
// The old result stays while a new search runs, so that the list does not flash at every key.
const read = { networkMode: 'always', placeholderData: keepPreviousData } as const

export const useSavesBooks = () => useSource().savesBooks
/** Whether "Add transaction" is offered. */
export function useAddsPayments() {
  const { savesBooks, addsPayments = false } = useSource()
  return savesBooks || addsPayments
}

export function useAccounts() {
  const source = useSource()
  return useQuery({ ...read, queryKey: ['data', 'accounts'], queryFn: () => source.listAccounts() })
}

export function useCategories() {
  const source = useSource()
  return useQuery({ ...read, queryKey: ['data', 'categories'], queryFn: () => source.listCategories() })
}

export function useBudgets(filter: LineFilter) {
  const source = useSource()
  return useQuery({ ...read, queryKey: ['data', 'budgets', filter], queryFn: () => source.listBudgets(filter) })
}

/** Spent and planned in each month, for each currency apart. */
export function useBudgetMonths(range: MonthRange) {
  const source = useSource()
  return useQuery({
    ...read,
    queryKey: ['data', 'budgets', 'months', range],
    queryFn: () => source.listBudgetMonths(range),
  })
}

export function useCashFlow(filter: LineFilter & { month: string; hideZero: boolean }) {
  const source = useSource()
  return useQuery({ ...read, queryKey: ['data', 'cash-flow', filter], queryFn: () => source.getCashFlow(filter) })
}

export function useCashFlowMonths(query: MonthRange & { categoryIds?: string[] }) {
  const source = useSource()
  return useQuery({ ...read, queryKey: ['data', 'cash-flow-months', query], queryFn: () => source.listCashFlowMonths(query) })
}

export function useFavourites(list: FavouriteList) {
  const source = useSource()
  return useQuery({ ...read, queryKey: ['data', 'favourites', list], queryFn: () => source.listFavourites(list) })
}

/** Shows the new order at once and goes back to what is saved if saving fails. */
export function useSaveFavourites(list: FavouriteList) {
  const source = useSource()
  const client = useQueryClient()
  const queryKey = ['data', 'favourites', list]
  const mutationKey = ['save-favourites', list]
  return useMutation({
    networkMode: 'always',
    mutationKey,
    // One after another, so that the last order is also the last one saved.
    scope: { id: mutationKey.join(' ') },
    mutationFn: (favourites: Favourite[]) => source.saveFavourites(list, favourites),
    onMutate: async (favourites) => {
      await client.cancelQueries({ queryKey })
      client.setQueryData(queryKey, favourites)
    },
    // Not while another order still waits to be saved: the old one would come back for a moment.
    onSettled: () => (client.isMutating({ mutationKey }) === 1 ? client.invalidateQueries({ queryKey }) : undefined),
  })
}

export function useTransactions(filter: TransactionFilter, { enabled = true } = {}) {
  const source = useSource()
  return useInfiniteQuery({
    ...read,
    enabled,
    queryKey: ['data', 'transactions', filter],
    queryFn: ({ pageParam }) => source.listTransactions({ ...filter, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })
}

export function useAccountSummary(query: { accountId?: string; month: string }) {
  const source = useSource()
  return useQuery({
    ...read,
    queryKey: ['data', 'account-summary', query],
    queryFn: () => source.getAccountSummary(query),
  })
}

/** Where this year is going in one currency. */
export function useForecast(currency: Currency | undefined) {
  const source = useSource()
  // The day is in the question, so that the answer of another day is not taken for that of this one.
  const day = today()
  return useQuery({
    networkMode: 'always',
    queryKey: ['data', 'forecast', currency, day],
    queryFn: () => source.getForecast(currency!),
    enabled: currency !== undefined,
  })
}

/** What is in no account. */
export function useLooseEntries(filter: LooseEntryFilter, { enabled = true } = {}) {
  const source = useSource()
  return useInfiniteQuery({
    ...read,
    enabled,
    queryKey: ['data', 'loose-entries', filter],
    queryFn: ({ pageParam }) => source.listLooseEntries({ ...filter, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })
}

export const useSavesHoldings = () => useSource().savesHoldings

/** What is owned and owed beside the accounts, and the sums for each currency. */
export function useNetWorth() {
  const source = useSource()
  return useQuery({ ...read, queryKey: ['data', 'net-worth'], queryFn: () => source.getNetWorth() })
}

export function useSaveHolding() {
  const source = useSource()
  const client = useQueryClient()
  return useMutation({
    networkMode: 'always',
    mutationFn: (input: HoldingInput) => source.saveHolding(input),
    onSettled: () => client.invalidateQueries({ queryKey: ['data', 'net-worth'] }),
  })
}

export function useDeleteHolding() {
  const source = useSource()
  const client = useQueryClient()
  return useMutation({
    networkMode: 'always',
    mutationFn: (id: string) => source.deleteHolding(id),
    onSettled: () => client.invalidateQueries({ queryKey: ['data', 'net-worth'] }),
  })
}
