import type { ReactNode } from 'react'
import controls from './Controls.module.css'
import styles from './Page.module.css'

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className={styles.header}>
      <title>{`${title} · eKakeibo`}</title>
      <h1 className={styles.title}>{title}</h1>
      {children}
    </div>
  )
}

/** What a page shows until it has its data. */
export function LoadState({ failed, onRetry }: { failed: boolean; onRetry: () => void }) {
  if (!failed) return <p className={styles.card}>Loading…</p>
  return (
    <div className={styles.card} role="alert">
      <p>Your data could not be loaded.</p>
      <button type="button" className={controls.button} onClick={onRetry}>
        Try again
      </button>
    </div>
  )
}

/** Says why a change on the page itself was not saved. */
export function Problem({ error }: { error: Error | null }) {
  if (!error) return null
  return (
    <p className={`${controls.error} ${styles.problem}`} role="alert">
      {error.message}
    </p>
  )
}

/** Cards with sums, one for each group and currency. */
export function Summary({ cards }: { cards: { key: string; figures: [label: string, value: string][] }[] }) {
  return (
    <div className={styles.summary}>
      {cards.map((card) => (
        <dl key={card.key} className={styles.figures}>
          {card.figures.map(([label, value]) => (
            <div key={label} className={styles.figure}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ))}
    </div>
  )
}
