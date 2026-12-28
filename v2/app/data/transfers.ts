import { useQuery } from '@tanstack/react-query'
import { api } from './api.ts'
import { withQuery } from './server-source.ts'
import type { Split, TransferSide, TransferSuggestion } from './transfer-types.ts'
import type { LooseEntry, SharedPayment } from './types.ts'

/** The hooks for transfers and splits. Changes are saved with useChange in sharing.ts. */

const read = { networkMode: 'always' } as const

/** `account` empty means any. */
export function useTransferCandidates(transaction: string, account: string) {
  return useQuery({
    ...read,
    queryKey: ['data', 'transfer-candidates', transaction, account],
    queryFn: () =>
      api<TransferSide[]>('GET', withQuery(`transactions/${transaction}/transfer-candidates`, { account })),
  })
}

/** `enabled` false where there is no server to ask, as with the sample data. */
export function useTransferSuggestions({ enabled = true } = {}) {
  return useQuery({
    ...read,
    enabled,
    queryKey: ['data', 'transfer-suggestions'],
    queryFn: () => api<TransferSuggestion[]>('GET', 'transfer-suggestions'),
  })
}

/**
 * A payment as it is saved now, to change it. Not under 'data': after a save the part that was opened
 * may be gone. Each opening of a drawer has its own `opening`, and nothing is kept once it closes, so
 * no older copy can ever be what a change starts from.
 */
const fresh = { ...read, staleTime: Infinity, gcTime: 0, retry: false } as const

/** One of one's own, with all of its parts and the version that a change has to name. */
export function useSplit(transaction: string, opening: number) {
  return useQuery({
    ...fresh,
    queryKey: ['split', transaction, opening],
    queryFn: ({ signal }) => api<Split>('GET', `transactions/${transaction}/split`, undefined, signal),
  })
}

/** An entry that is in no account. */
export function useLooseEntry(entry: string, opening: number) {
  return useQuery({
    ...fresh,
    queryKey: ['loose-entry', entry, opening],
    queryFn: ({ signal }) => api<LooseEntry>('GET', `loose-entries/${entry}`, undefined, signal),
  })
}

/** One on an account of somebody else, as far as it is shown there. */
export function useSharedPayment(transaction: string, opening: number) {
  return useQuery({
    ...fresh,
    queryKey: ['payment', transaction, opening],
    queryFn: ({ signal }) => api<SharedPayment>('GET', `transactions/${transaction}`, undefined, signal),
  })
}
