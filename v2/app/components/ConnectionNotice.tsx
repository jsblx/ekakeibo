import { useQuery } from '@tanstack/react-query'
import { fetchHealth } from '../data/health.ts'
import styles from './Notice.module.css'

const TEXT = {
  'database-unreachable': 'The database cannot be reached. Your data cannot be loaded right now.',
  'server-unreachable': 'You are offline or the server cannot be reached. Your data cannot be loaded right now.',
}

/** Says so when no data can be loaded, and goes away by itself when it works again. */
export function ConnectionNotice() {
  const { data } = useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) => fetchHealth(signal),
    networkMode: 'always',
    refetchInterval: (query) => (query.state.data === 'ok' ? false : 15_000),
  })
  if (!data || data === 'ok') return null
  return (
    <p className={styles.notice} role="status">
      {TEXT[data]}
    </p>
  )
}
