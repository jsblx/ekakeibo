import { useEffect, useState } from 'react'
import { leaves } from './leave.ts'
import styles from './Notice.module.css'

const fades = leaves(styles.leaving)

const SHOWN_MS = 6_000

/**
 * Says why a change on the page itself was not saved. It lies over the top of the page, moves nothing
 * and goes away by itself; the next failure shows it again.
 */
export function ProblemPopup({ error }: { error: Error | null }) {
  const [gone, setGone] = useState<Error | null>(null)
  useEffect(() => {
    if (!error) return
    const timer = setTimeout(() => setGone(error), SHOWN_MS)
    return () => clearTimeout(timer)
  }, [error])
  if (!error || error === gone) return null
  return (
    <div className={styles.toasts} data-popup>
      <p ref={fades} className={styles.notice} role="alert">
        {error.message}
      </p>
    </div>
  )
}
