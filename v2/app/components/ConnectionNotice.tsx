import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { fetchHealth } from '../data/health.ts'
import { leaves } from './leave.ts'
import styles from './Notice.module.css'

const fades = leaves(styles.leaving)

const TEXT = {
  'database-unreachable': 'The database cannot be reached. Your data cannot be loaded right now.',
  'server-unreachable': 'You are offline or the server cannot be reached. Your data cannot be loaded right now.',
}

const SHOWN_MS = 6_000

/** Says so when no data can be loaded, once for each time it stops working, and goes away by itself. */
export function ConnectionNotice() {
  const { data } = useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) => fetchHealth(signal),
    networkMode: 'always',
    refetchInterval: (query) => (query.state.data === 'ok' ? false : 15_000),
  })
  if (!data || data === 'ok') return null
  // A new one for each time it stops working: asking again gives the same answer, and it stays away.
  return <Said key={data} text={TEXT[data]} />
}

function Said({ text }: { text: string }) {
  const [gone, setGone] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setGone(true), SHOWN_MS)
    return () => clearTimeout(timer)
  }, [])
  if (gone) return null
  return (
    <p ref={fades} className={styles.notice} role="status">
      {text}
    </p>
  )
}
