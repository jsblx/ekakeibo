import { useEffect, useState } from 'react'
import { watchForUpdate } from '../service-worker.ts'
import controls from './Controls.module.css'
import { leaves } from './leave.ts'
import styles from './Notice.module.css'

const fades = leaves(styles.leaving)

// Longer than a plain notice: there is a choice to make.
const SHOWN_MS = 10_000

/**
 * Offers a new version of the app. It is never applied without asking. Unanswered, it goes away by
 * itself like "Later"; the waiting version is offered again the next time the app is opened.
 */
export function UpdatePrompt() {
  const [applyUpdate, setApplyUpdate] = useState<(() => void) | null>(null)

  useEffect(() => {
    // Development has no service worker; Vite updates the page itself.
    if (!import.meta.env.PROD) return
    return watchForUpdate((apply) => setApplyUpdate(() => apply))
  }, [])

  useEffect(() => {
    if (!applyUpdate) return
    const timer = setTimeout(() => setApplyUpdate(null), SHOWN_MS)
    return () => clearTimeout(timer)
  }, [applyUpdate])

  if (!applyUpdate) return null
  return (
    <div ref={fades} className={styles.notice} role="status">
      <span>A new version is ready.</span>
      <button type="button" className={controls.button} onClick={applyUpdate}>
        Update
      </button>
      <button type="button" className={controls.quietButton} onClick={() => setApplyUpdate(null)}>
        Later
      </button>
    </div>
  )
}
