import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useContext, useRef } from 'react'
import { api, isUnanswered } from './api.ts'
import { removeKey } from './ask.ts'
import { useSource } from './queries.ts'
import { forgetTries, keepTry, nextTry, noRetries, type Retries } from './retries.ts'
import type { Person, SessionInfo } from './sharing-types.ts'
import type { Change, DataSource } from './types.ts'

/** The hooks for the session, groups and accounts. */

export const SESSION_KEY = ['session']

/** The person who is signed in, or null while the server cannot be asked. */
export const PersonContext = createContext<{ person: Person | null; refresh: () => Promise<void> }>({
  person: null,
  refresh: () => Promise.resolve(),
})
export const usePerson = () => useContext(PersonContext)

export function useSession() {
  return useQuery({
    queryKey: SESSION_KEY,
    queryFn: () => api<SessionInfo>('GET', 'session'),
    networkMode: 'always',
    // Without an answer, the app opens anyway and says so; it need not wait for more attempts.
    retry: false,
    refetchInterval: (query) => (query.state.status === 'error' ? 15_000 : false),
  })
}

function useList<T>(path: string, read: (source: DataSource) => Promise<T>) {
  const source = useSource()
  return useQuery({ queryKey: ['data', path], queryFn: () => read(source), networkMode: 'always' })
}

// Not under the key of useAccounts: the sample data answers the two differently, and with the pages
// of the bar drawn ahead (TabPreviews) both are asked for at the same time.
export const useAccountDetails = () => useList('account-details', (source) => source.listAccountDetails())
export const useGroups = () => useList('groups', (source) => source.listGroups())
export const useInvitations = () => useList('invitations', (source) => source.listInvitations())

/**
 * Saves one change. A change in a group can also change what is shared, so everything is read again,
 * but only once `onSaved` is through: it can leave a page whose record is gone. A change that is sent
 * again after no answer came has the same key; `retries` is for what outlives this hook.
 */
export function useChange(onSaved?: () => void | Promise<void>, retries?: Retries) {
  const source = useSource()
  const client = useQueryClient()
  const own = useRef(noRetries())
  return useMutation({
    networkMode: 'always',
    mutationFn: async (change: Change) => {
      const tries = retries ?? own.current
      const next = nextTry(tries, change)
      try {
        await source.change(next.sent as Change, { 'Idempotency-Key': next.key })
      } catch (error) {
        if (isUnanswered(error)) keepTry(tries, next)
        throw error
      }
      forgetTries(tries)
    },
    onSuccess: () => onSaved?.(),
    // Also after a failure: somebody else may have changed it first. But then without waiting for it,
    // which can take long without a connection: what went wrong is said at once.
    onSettled: (_data, error, { method, path }) => {
      const read = client.invalidateQueries({
        queryKey: ['data'],
        // Not what was just deleted: its page may still be there for a moment, and would get a 404.
        predicate: ({ queryKey }) => Boolean(error) || method !== 'DELETE' || queryKey.slice(1).join('/') !== path,
      })
      return error ? undefined : read
    },
  })
}

/**
 * Ends this session, or all of them. The data is not read again: nobody is there to see it. The
 * Anthropic key goes too: it is kept for the browser, and the next person here must not ask with it.
 */
export function useSignOut() {
  const source = useSource()
  const { refresh } = usePerson()
  return useMutation({
    networkMode: 'always',
    mutationFn: (path: 'sign-out' | 'sign-out-everywhere') => source.signOut(path),
    onSuccess: () => {
      removeKey()
      return refresh()
    },
  })
}
