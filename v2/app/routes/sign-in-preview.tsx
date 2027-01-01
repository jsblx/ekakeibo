import { useState, type MouseEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import notice from '../components/Notice.module.css'
import { SignIn } from '../components/SignIn.tsx'
import styles from './sign-in-preview.module.css'

/** Where the built server starts the sign-in with Google (GOOGLE_SIGN_IN_URL in server/google-sign-in.ts). */
const SIGN_IN_URL = '/api/sign-in/google'

/** The states the screen has. The address names the one that is shown. */
const STATES = [
  { key: 'ready', label: 'Ready', methods: [{ id: 'google', label: 'Google', url: SIGN_IN_URL }] },
  { key: 'not-set-up', label: 'Not set up', methods: [] },
]

/**
 * Only in the build with sample data ("--mode sample"): the screen of the built server for a visitor who is
 * not signed in, drawn by the same component. Nothing here signs anybody in.
 */
export default function SignInPreview() {
  const [params] = useSearchParams()
  const [tapped, setTapped] = useState(false)
  const shown = STATES.find(({ key }) => key === params.get('state')) ?? STATES[0]!

  // The preview has no Google client, so the button must not go anywhere.
  const stop = (event: MouseEvent) => {
    if (!(event.target as Element).closest(`a[href="${SIGN_IN_URL}"]`)) return
    event.preventDefault()
    setTapped(true)
  }

  return (
    <div onClickCapture={stop}>
      <SignIn methods={shown.methods}>
        <div className={notice.toasts}>
          {tapped && (
            <p className={notice.notice} role="status">
              This is a preview. Sign-in works only in production.
            </p>
          )}
        </div>
      </SignIn>
      <aside className={styles.bar} aria-label="Preview">
        <p>
          Preview of the sign-in page. An account that is not on the list, or an error at Google, comes back to
          this same screen without a message.
        </p>
        <nav className={styles.states} aria-label="States">
          {STATES.map(({ key, label }) => (
            <Link
              key={key}
              to={`?state=${key}`}
              replace
              className={styles.state}
              aria-current={key === shown.key ? 'page' : undefined}
              onClick={() => setTapped(false)}
            >
              {label}
            </Link>
          ))}
          <Link to="/more" className={styles.state}>
            Back to More
          </Link>
        </nav>
      </aside>
    </div>
  )
}
