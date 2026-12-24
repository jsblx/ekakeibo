import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useContext } from 'react'
import type { DataSource, NewNote, TransactionFilter } from './types.ts'

/** The hooks that the pages use for every read and save. */

export const DataContext = createContext<DataSource | null>(null)

function useSource(): DataSource {
  const source = useContext(DataContext)
  if (!source) throw new Error('There is no data source.')
  return source
}

// 'always': the source itself decides what works without a connection. The default would leave a
// page loading for ever when the browser is offline.
// The old result stays while a new search runs, so that the list does not flash at every key.
const read = { networkMode: 'always', placeholderData: keepPreviousData } as const

export const useSavesNotes = () => useSource().savesNotes

export function useAccounts() {
  const source = useSource()
  return useQuery({ ...read, queryKey: ['data', 'accounts'], queryFn: () => source.listAccounts() })
}

export function useItems() {
  const source = useSource()
  return useQuery({ ...read, queryKey: ['data', 'items'], queryFn: () => source.listItems() })
}

export function useBudgets(search: string) {
  const source = useSource()
  return useQuery({ ...read, queryKey: ['data', 'budgets', search], queryFn: () => source.listBudgets({ search }) })
}

export function useCashFlow(month: string, search: string) {
  const source = useSource()
  return useQuery({
    ...read,
    queryKey: ['data', 'cash-flow', month, search],
    queryFn: () => source.getCashFlow({ month, search }),
  })
}

export function useTransactions(filter: TransactionFilter) {
  const source = useSource()
  return useInfiniteQuery({
    ...read,
    queryKey: ['data', 'transactions', filter],
    queryFn: ({ pageParam }) => source.listTransactions({ ...filter, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })
}

export function useNotes(search: string) {
  const source = useSource()
  return useInfiniteQuery({
    ...read,
    queryKey: ['data', 'notes', search],
    queryFn: ({ pageParam }) => source.listNotes({ search, cursor: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })
}

export function useAddNote() {
  const source = useSource()
  const client = useQueryClient()
  return useMutation({
    networkMode: 'always',
    mutationFn: (note: NewNote) => source.addNote(note),
    onSuccess: () => client.invalidateQueries({ queryKey: ['data', 'notes'] }),
  })
}

export function useDeleteNote() {
  const source = useSource()
  const client = useQueryClient()
  return useMutation({
    networkMode: 'always',
    mutationFn: (id: string) => source.deleteNote(id),
    onSuccess: () => client.invalidateQueries({ queryKey: ['data', 'notes'] }),
  })
}
