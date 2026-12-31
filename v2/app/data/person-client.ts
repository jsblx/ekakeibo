import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query'
import { ApiError } from './api.ts'
import type { Person } from './sharing-types.ts'

const isRefusal = (error: Error) => error instanceof ApiError && error.status >= 400 && error.status < 500

/**
 * Holds what was loaded for one person, in memory only. `onSignedOut` runs when the session has ended.
 * Without a person there is nothing to load yet, so coming back to the window leaves the pages as
 * they are; the session itself is asked for again.
 */
export function createPersonClient(person: Person | null, onSignedOut: () => void): QueryClient {
  const onError = (error: Error) => {
    if (error instanceof ApiError && error.status === 401) onSignedOut()
  }
  return new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: {
        // Asking again does not change a refusal.
        retry: (count, error) => count < 2 && !isRefusal(error),
        refetchOnWindowFocus: person !== null,
        // A page is held back until its data is there (HeldBack in root.tsx), and a phone draws the
        // pages of the bar ahead: what was loaded a moment ago is not asked for again when they appear.
        staleTime: 2_000,
      },
    },
  })
}
