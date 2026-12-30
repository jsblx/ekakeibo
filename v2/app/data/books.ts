import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { today } from './dates.ts'
import { useSource } from './queries.ts'
import type { ReportName } from './report-types.ts'

/**
 * The hooks for the pages behind More: details of categories, reports and projects. Changes are
 * saved with useChange in sharing.ts, after which everything is read again.
 */

const read = { networkMode: 'always', placeholderData: keepPreviousData } as const

export function useCategoryDetails() {
  const source = useSource()
  // The same answer as for useCategories, so also the same key.
  return useQuery({
    ...read,
    queryKey: ['data', 'categories'],
    queryFn: () => source.listCategoryDetails(),
  })
}

export function useReport<Name extends ReportName>(name: Name, currency: string | undefined, year: number) {
  const source = useSource()
  const day = today()
  return useQuery({
    networkMode: 'always',
    queryKey: ['data', 'reports', name, currency, year, day],
    queryFn: () => source.getReport(name, { currency: currency!, year, today: day }),
    enabled: currency !== undefined,
    // Only from the same report: each has other figures.
    placeholderData: (before, query) => (query?.queryKey[2] === name ? before : undefined),
  })
}

export function useProjects() {
  const source = useSource()
  return useQuery({ ...read, queryKey: ['data', 'projects'], queryFn: () => source.listProjects() })
}

export function useProjectEntries(project: string) {
  const source = useSource()
  return useInfiniteQuery({
    networkMode: 'always',
    queryKey: ['data', 'projects', project],
    queryFn: ({ pageParam }) => source.listProjectEntries(project, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })
}
