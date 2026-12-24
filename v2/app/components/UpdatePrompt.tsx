import { useEffect, useState } from 'react'
import { watchForUpdate } from '../service-worker.ts'
import styles from './Notice.module.css'

/** Offers a new version of the app. It is never applied without asking. */
export function UpdatePrompt() {
  const [applyUpdate, setApplyUpdate] = useState<(() => void) | null>(null)

  useEffect(() => {
    // Development has no service worker; Vite updates the page itself.
    if (!import.meta.env.PROD) return
    return watchForUpdate((apply) => setApplyUpdate(() => apply))
  }, [])

  if (!applyUpdate) return null
  return (
    <div className={styles.notice} role="status">
      <span>A new version is ready.</span>
      <button type="button" className={styles.button} onClick={applyUpdate}>
        Update
      </button>
      <button type="button" className={styles.quietButton} onClick={() => setApplyUpdate(null)}>
        Later
      </button>
    </div>
  )
}
