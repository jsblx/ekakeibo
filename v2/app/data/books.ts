import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { api } from './api.ts'
import type { CategoryDetails } from './books-types.ts'
import { today } from './dates.ts'
import type { Project, ProjectEntryPage } from './project-types.ts'
import type { ReportFrame, ReportName, Reports } from './report-types.ts'
import { withQuery } from './server-source.ts'

/**
 * The hooks for what only the server has: details of categories, reports and projects. Changes are
 * saved with useChange in sharing.ts, after which everything is read again.
 */

const read = { networkMode: 'always', placeholderData: keepPreviousData } as const

export function useCategoryDetails() {
  // The same answer as for useCategories, so also the same key.
  return useQuery({
    ...read,
    queryKey: ['data', 'categories'],
    queryFn: () => api<CategoryDetails[]>('GET', 'categories'),
  })
}

export function useReport<Name extends ReportName>(name: Name, currency: string | undefined, year: number) {
  const day = today()
  return useQuery({
    networkMode: 'always',
    queryKey: ['data', 'reports', name, currency, year, day],
    queryFn: () =>
      api<Reports[Name] & ReportFrame>(
        'GET',
        withQuery(`reports/${name}`, { currency, year: String(year), today: day }),
      ),
    enabled: currency !== undefined,
    // Only from the same report: each has other figures.
    placeholderData: (before, query) => (query?.queryKey[2] === name ? before : undefined),
  })
}

export function useProjects() {
  return useQuery({ ...read, queryKey: ['data', 'projects'], queryFn: () => api<Project[]>('GET', 'projects') })
}

export function useProjectEntries(project: string) {
  return useInfiniteQuery({
    networkMode: 'always',
    queryKey: ['data', 'projects', project],
    queryFn: ({ pageParam }) =>
      api<ProjectEntryPage>('GET', withQuery(`projects/${project}/entries`, { cursor: pageParam })),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })
}
