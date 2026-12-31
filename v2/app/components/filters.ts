import { useMemo } from 'react'
import { useCategories } from '../data/queries.ts'
import type { Choice } from './ChoiceField.tsx'

/** What the filters offer. */

export function useCategoryChoices({ withNone = false } = {}): Choice[] {
  const { data } = useCategories()
  return useMemo(
    () => [
      ...(withNone && data?.length ? [{ id: 'none', label: 'No category' }] : []),
      ...(data?.map(({ id, item, category }) => ({ id, label: `${category}: ${item}` })) ?? []),
    ],
    [data, withNone],
  )
}
