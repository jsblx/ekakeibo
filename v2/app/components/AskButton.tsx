import { Link, useLocation } from 'react-router'
import { useHasKey } from '../data/ask.ts'
import styles from './AskButton.module.css'

/** Opens Ask from every page. Only there once the person has saved a key, which is done on Ask, behind More. */
export function AskButton() {
  const hasKey = useHasKey()
  const { pathname } = useLocation()
  if (!hasKey || pathname === '/ask') return null
  return (
    <Link to="/ask" className={styles.button} aria-label="Ask" data-ask-button>
      <svg className={styles.icon} viewBox="0 0 24 24" aria-hidden="true">
        <path d="M21 12a8 8 0 0 1-11.8 7L4 20l1.1-4.6A8 8 0 1 1 21 12zM9.5 10a2.5 2.5 0 1 1 3.6 2.2c-.7.4-1.1.9-1.1 1.6M12 16.5h.01" />
      </svg>
    </Link>
  )
}
