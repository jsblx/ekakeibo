import { useQuery } from '@tanstack/react-query'
import { api } from './api.ts'
import { withQuery } from './server-source.ts'
import type { Split, TransferSide, TransferSuggestion } from './transfer-types.ts'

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
 * The parts to change. Not under 'data': after a save the part that was opened may be gone, and what
 * somebody is typing must not be replaced. So it is read once, anew each time it is opened.
 */
export function useSplit(transaction: string) {
  return useQuery({
    ...read,
    queryKey: ['split', transaction],
    queryFn: () => api<Split>('GET', `transactions/${transaction}/split`),
    staleTime: Infinity,
    gcTime: 0,
  })
}
