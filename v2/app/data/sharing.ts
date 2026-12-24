import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useContext } from 'react'
import { api } from './api.ts'
import type { AccountDetails, Group, Invitation, Person, SessionInfo } from './sharing-types.ts'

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

const list = <T,>(path: string) =>
  ({ queryKey: ['data', path], queryFn: () => api<T>('GET', path), networkMode: 'always' }) as const

export const useAccountDetails = () => useQuery(list<AccountDetails[]>('accounts'))
export const useGroups = () => useQuery(list<Group[]>('groups'))
export const useInvitations = () => useQuery(list<Invitation[]>('invitations'))

interface Change {
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  path: string
  body?: object
}

/** Saves one change. A change in a group can also change what is shared, so everything is read again. */
export function useChange() {
  const client = useQueryClient()
  return useMutation({
    networkMode: 'always',
    mutationFn: ({ method, path, body }: Change) => api(method, path, body),
    // Also after a failure: somebody else may have changed it first.
    onSettled: () => client.invalidateQueries({ queryKey: ['data'] }),
  })
}

/** Ends this session, or all of them. The data is not read again: nobody is there to see it. */
export function useSignOut() {
  const { refresh } = usePerson()
  return useMutation({
    networkMode: 'always',
    mutationFn: (path: 'sign-out' | 'sign-out-everywhere') => api('POST', path),
    onSuccess: refresh,
  })
}
