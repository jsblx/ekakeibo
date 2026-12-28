import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { api } from './api.ts'
import type { BankRow, CategoryRule, ReviewedRow, RuleSuggestion, SavedImport } from './import-types.ts'
import { withQuery } from './server-source.ts'
import type { Page } from './types.ts'

/** The hooks for importing bank files. Changes are saved with useChange in sharing.ts. */

/** What the server knows about the rows of a file. `file` names the file, as it was read. */
export function useImportReview(accountId: string, file: string, rows: BankRow[]) {
  return useQuery({
    // Not under 'data': a change elsewhere must not replace what somebody is looking through.
    queryKey: ['import-review', accountId, file],
    queryFn: () => api<ReviewedRow[]>('POST', 'imports/review', { accountId, rows }),
    networkMode: 'always',
    staleTime: Infinity,
    // Asked again when the same file is opened again: something may have been saved since.
    gcTime: 0,
  })
}

export function useImports() {
  return useInfiniteQuery({
    networkMode: 'always',
    queryKey: ['data', 'imports'],
    queryFn: ({ pageParam }) => api<Page<SavedImport>>('GET', withQuery('imports', { cursor: pageParam })),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })
}

export function useCategoryRules() {
  return useQuery({
    networkMode: 'always',
    queryKey: ['data', 'category-rules'],
    queryFn: () => api<CategoryRule[]>('GET', 'category-rules'),
  })
}

/** `enabled` false where there is no server to ask, as with the sample data. */
export function useRuleSuggestions({ enabled = true } = {}) {
  return useQuery({
    networkMode: 'always',
    enabled,
    queryKey: ['data', 'rule-suggestions'],
    queryFn: () => api<RuleSuggestion[]>('GET', 'rule-suggestions'),
  })
}
