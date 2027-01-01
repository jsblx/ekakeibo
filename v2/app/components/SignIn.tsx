import type { ReactNode } from 'react'
import type { SignInMethodInfo } from '../data/sharing-types.ts'
import controls from './Controls.module.css'
import styles from './SignIn.module.css'

export function SignIn({ methods, children }: { methods: SignInMethodInfo[]; children?: ReactNode }) {
  return (
    <main className={styles.page}>
      <title>Sign in · eKakeibo</title>
      {children}
      <img src="/icons/icon-192.png" alt="" width="96" height="96" />
      <h1 className={styles.title}>eKakeibo</h1>
      {methods.length ? (
        // Not links inside the app: the server answers these addresses. One way in needs no name.
        methods.map(({ id, label, url }) => (
          <a key={id} className={`${controls.button} ${styles.button}`} href={url}>
            {methods.length === 1 ? 'Sign in' : `Sign in with ${label}`}
          </a>
        ))
      ) : (
        <p>Signing in is not set up on this server yet.</p>
      )}
    </main>
  )
}
