import type { ReactNode } from 'react'
import controls from './Controls.module.css'
import styles from './SignIn.module.css'

export function SignIn({ url, children }: { url: string | null; children?: ReactNode }) {
  return (
    <main className={styles.page}>
      <title>Sign in · eKakeibo</title>
      {children}
      <img src="/icons/icon-192.png" alt="" width="96" height="96" />
      <h1 className={styles.title}>eKakeibo</h1>
      {url ? (
        // Not a link inside the app: the server answers this address.
        <a className={`${controls.button} ${styles.button}`} href={url}>
          Sign in
        </a>
      ) : (
        <p>Signing in is not set up on this server yet.</p>
      )}
    </main>
  )
}
