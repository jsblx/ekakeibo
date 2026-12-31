import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import type { BankRow } from './import-types.ts'
import { useSource } from './queries.ts'

/** The hooks for importing bank files. Changes are saved with useChange in sharing.ts. */

/** What the server knows about the rows of a file. `file` names the file, as it was read. */
export function useImportReview(accountId: string, file: string, rows: BankRow[]) {
  const source = useSource()
  return useQuery({
    // Not under 'data': a change elsewhere must not replace what somebody is looking through.
    queryKey: ['import-review', accountId, file],
    queryFn: () => source.reviewImport(accountId, rows),
    networkMode: 'always',
    staleTime: Infinity,
    // Asked again when the same file is opened again: something may have been saved since.
    gcTime: 0,
  })
}

export function useImports() {
  const source = useSource()
  return useInfiniteQuery({
    networkMode: 'always',
    queryKey: ['data', 'imports'],
    queryFn: ({ pageParam }) => source.listImports(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })
}

export function useCategoryRules() {
  const source = useSource()
  return useQuery({
    networkMode: 'always',
    queryKey: ['data', 'category-rules'],
    queryFn: () => source.listCategoryRules(),
  })
}

/** `enabled` false where there is no server to ask, as with the sample data. */
export function useRuleSuggestions({ enabled = true } = {}) {
  const source = useSource()
  return useQuery({
    networkMode: 'always',
    enabled,
    queryKey: ['data', 'rule-suggestions'],
    queryFn: () => source.listRuleSuggestions(),
  })
}
